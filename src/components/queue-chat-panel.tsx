"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowUp,
  AudioLines,
  Disc3,
  ListMusic,
  ListPlus,
  MessageCircle,
  SendHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { usePlayer, type Track } from "@/components/player-provider";
import { AIDJModal, aiTrackToPlayerTrack, requestAIDJ } from "@/components/ai-dj-modal";
import { formatDuration } from "@/lib/format";

function getTrackThumb(track: Track): string {
  if (track.thumbnailUrl) return track.thumbnailUrl;
  const vid = track.youtubeVideoId || (track.id.startsWith("yt:") ? track.id.slice(3) : "");
  return vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : "";
}

function formatChatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function RightPanelToggle() {
  const pathname = usePathname();
  const { queue, partyChat } = usePlayer();
  if (pathname === "/login" || pathname === "/register") return null;

  return (
    <button
      type="button"
      className="icon-toggle-btn right-panel-mobile-trigger"
      onClick={() => window.dispatchEvent(new CustomEvent("soniccloud:toggle-right-panel"))}
      aria-label="Buka Antrean & Obrolan"
      title="Antrean & Obrolan"
    >
      <ListMusic size={16} />
      {(queue.length > 0 || partyChat.length > 0) && (
        <span className="right-panel-badge">{queue.length + partyChat.length}</span>
      )}
    </button>
  );
}

export function QueueChatPanel() {
  const pathname = usePathname();
  const router = useRouter();
  const {
    current,
    queue,
    queueIndex,
    playQueueIndex,
    addManyToQueue,
    removeFromQueue,
    moveQueueItem,
    voteQueueItem,
    clearQueue,
    party,
    partyMember,
    partyConnected,
    partyChat,
    sendPartyChat,
  } = usePlayer();

  const [tab, setTab] = useState<"queue" | "chat">("queue");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [aiChatBusy, setAiChatBusy] = useState(false);
  const [aiChatNotice, setAiChatNotice] = useState<{ intent: string; text: string } | null>(null);
  const [unreadChat, setUnreadChat] = useState(0);
  const prevChatLenRef = useRef(0);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onToggle = () => setDrawerOpen((prev) => !prev);
    window.addEventListener("soniccloud:toggle-right-panel", onToggle);
    return () => window.removeEventListener("soniccloud:toggle-right-panel", onToggle);
  }, []);

  useEffect(() => {
    if (partyChat.length > prevChatLenRef.current && tab !== "chat") {
      const diff = partyChat.length - prevChatLenRef.current;
      Promise.resolve().then(() => setUnreadChat((u) => u + diff));
    }
    prevChatLenRef.current = partyChat.length;
    if (tab === "chat") {
      Promise.resolve().then(() => setUnreadChat(0));
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [partyChat.length, tab]);

  if (pathname === "/login" || pathname === "/register") return null;

  const isHost = Boolean(partyMember?.isHost);
  const canControl = !party || isHost || !party.hostOnlyControl;
  const onlineCount = party ? party.members.filter((m) => m.connected).length : 0;

  function handleAddTrackAction() {
    setDrawerOpen(false);
    if (pathname.startsWith("/party")) {
      const input = document.getElementById("party-quick-search") as HTMLInputElement | null;
      if (input) {
        input.focus();
        input.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
    }
    router.push("/search");
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;

    const aiCmdMatch = trimmed.match(/^\/(?:ai|dj)(?:\s+([\s\S]*))?$/i);
    if (aiCmdMatch) {
      const aiPrompt = (aiCmdMatch[1] || "").trim();
      if (!aiPrompt) {
        setAiChatNotice({
          intent: "small_talk",
          text: "Ketik mood setelah /ai, contoh: /ai 5 lagu chill hujan malam",
        });
        return;
      }
      if (aiChatBusy) return;
      if (sendPartyChat(trimmed)) {
        setChatInput("");
      }
      setAiChatBusy(true);
      setAiChatNotice(null);
      try {
        const res = await requestAIDJ({ prompt: aiPrompt, count: 5, current, queue });
        if (res.intent === "recommend_music" && res.tracks.length > 0) {
          if (canControl) {
            const label = partyMember?.displayName ? `AI DJ · ${partyMember.displayName}` : "AI DJ";
            const mapped = res.tracks.map((t) => aiTrackToPlayerTrack(t, label));
            addManyToQueue(mapped, label);
            const previewNames = res.tracks
              .slice(0, 3)
              .map((t) => t.title)
              .join(", ");
            const suffix = res.tracks.length > 3 ? ` +${res.tracks.length - 3} lainnya` : "";
            sendPartyChat(`AI DJ: ${res.reply} (+${res.tracks.length} lagu: ${previewNames}${suffix})`);
          } else {
            setAiChatNotice({
              intent: "out_of_scope",
              text: "Mode Khusus Host aktif — hanya host yang dapat menambah lagu AI ke antrean.",
            });
          }
        } else {
          setAiChatNotice({ intent: res.intent, text: res.reply });
        }
      } catch (err) {
        setAiChatNotice({
          intent: "out_of_scope",
          text: err instanceof Error ? err.message : "Gagal menghubungi Sonic AI DJ.",
        });
      } finally {
        setAiChatBusy(false);
      }
      return;
    }

    if (sendPartyChat(trimmed)) {
      setChatInput("");
    }
  }

  return (
    <>
      {drawerOpen && (
        <div
          className="right-panel-backdrop"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside
        className={`right-panel ${drawerOpen ? "is-open" : ""}`}
        aria-label="Panel Antrean dan Obrolan"
      >
        <div className="right-panel-head">
          <div className={`right-panel-tabs ${tab === "chat" ? "is-chat" : ""}`} role="tablist">
            <span className="right-tab-indicator" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={tab === "queue"}
              className={`right-tab ${tab === "queue" ? "is-active" : ""}`}
              onClick={() => setTab("queue")}
            >
              <ListMusic size={13} strokeWidth={tab === "queue" ? 2.2 : 1.8} />
              <span>Antrean ({queue.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "chat"}
              className={`right-tab ${tab === "chat" ? "is-active" : ""}`}
              onClick={() => {
                setTab("chat");
                setUnreadChat(0);
              }}
            >
              <MessageCircle size={13} strokeWidth={tab === "chat" ? 2.2 : 1.8} />
              <span>Obrolan ({partyChat.length})</span>
              {unreadChat > 0 && <span className="right-tab-dot" />}
            </button>
          </div>
          <button
            type="button"
            className="small-action right-panel-close"
            onClick={() => setDrawerOpen(false)}
            aria-label="Tutup panel"
          >
            <X size={16} strokeWidth={1.9} />
          </button>
        </div>

        <div className="right-panel-viewport">
          <div className={`right-panel-slider ${tab === "chat" ? "is-chat" : ""}`}>
            {/* Pane 1: Antrean */}
            <div
              className={`right-panel-pane ${tab === "queue" ? "is-active" : ""}`}
              aria-hidden={tab !== "queue"}
            >
              <div className="right-panel-subhead">
                <span>BERIKUTNYA</span>
                {canControl && queue.length > 1 && (
                  <button
                    type="button"
                    onClick={clearQueue}
                    className="text-[11px] font-medium tracking-normal text-muted transition-colors hover:text-[var(--key-color)]"
                  >
                    Bersihkan
                  </button>
                )}
              </div>

              {party && (
                <div className="right-panel-vote-hint">
                  <ArrowUp size={11} strokeWidth={2.3} className="shrink-0" />
                  <span>Vote terbanyak naik otomatis</span>
                </div>
              )}

              <div className="right-panel-body">
                {queue.length > 0 ? (
                  <div className="space-y-2">
                    {queue.map((track, idx) => {
                      const isActive =
                        idx === queueIndex || (current?.id === track.id && queueIndex === idx);
                      const thumb = getTrackThumb(track);
                      return (
                        <div
                          key={`${track.id}-${idx}`}
                          className={`queue-item-card ${isActive ? "is-active" : ""}`}
                        >
                          <button
                            type="button"
                            className="queue-item-main"
                            disabled={!canControl}
                            onClick={() => playQueueIndex(idx)}
                            title={
                              canControl
                                ? `Putar ${track.title}`
                                : "Hanya host yang dapat mengganti lagu"
                            }
                          >
                            <div className="queue-item-cover">
                              {thumb ? (
                                <img
                                  src={thumb}
                                  alt={track.title}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <Disc3 size={15} strokeWidth={1.7} />
                              )}
                            </div>
                            <div className="min-w-0 flex-1 text-left">
                              <b
                                className={`block truncate text-[12.5px] ${
                                  isActive ? "text-[var(--key-color)]" : ""
                                }`}
                              >
                                {track.title}
                              </b>
                              <span className="block truncate text-[11px] text-muted">
                                {track.artist}
                                {track.addedBy ? ` · oleh ${track.addedBy}` : ""}
                              </span>
                            </div>
                          </button>
                          <div className="queue-item-actions">
                            {!(party && idx > queueIndex) && (
                              <span className="text-[11px] tabular-nums text-muted">
                                {formatDuration(track.durationSeconds)}
                              </span>
                            )}
                            {party && idx > queueIndex ? (
                              <button
                                type="button"
                                className={`queue-vote-btn ${
                                  partyMember && track.votedBy?.includes(partyMember.userId)
                                    ? "is-voted"
                                    : ""
                                }`}
                                title="Vote lagu agar naik antrean"
                                onClick={() => voteQueueItem(idx)}
                              >
                                <ArrowUp size={11} strokeWidth={2.2} className="shrink-0" />
                                <span>{track.votes || 0}</span>
                              </button>
                            ) : (
                              canControl &&
                              idx > 0 && (
                                <button
                                  type="button"
                                  className="queue-mini-btn"
                                  title="Naikkan urutan"
                                  onClick={() => moveQueueItem(idx, idx - 1)}
                                >
                                  <ArrowUp size={12} strokeWidth={2.1} />
                                </button>
                              )
                            )}
                            {canControl && !isActive && (
                              <button
                                type="button"
                                className="queue-mini-btn"
                                title="Hapus dari antrean"
                                onClick={() => removeFromQueue(idx)}
                              >
                                <Trash2 size={12} strokeWidth={1.9} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="right-panel-empty">
                    <ListMusic size={26} strokeWidth={1.6} className="text-muted opacity-70" />
                    <p className="font-semibold text-[13px]">Antrean masih kosong</p>
                    <p className="text-xs text-muted">
                      Putar atau tambahkan lagu dari Katalog YouTube Music untuk menyusun antrean.
                    </p>
                  </div>
                )}
              </div>

              <div className="right-panel-foot flex items-center gap-2">
                <button
                  type="button"
                  className="button button-primary flex-1 min-w-0 px-3"
                  onClick={handleAddTrackAction}
                >
                  <ListPlus size={14} strokeWidth={2} className="shrink-0" />
                  <span className="truncate">Tambah Lagu</span>
                </button>
                <button
                  type="button"
                  className="button button-outline shrink-0 px-3"
                  onClick={() => setAiModalOpen(true)}
                  title="Minta Sonic AI DJ meracik lagu berdasarkan mood"
                >
                  <Sparkles size={14} strokeWidth={2} />
                  <span>AI DJ</span>
                </button>
              </div>
            </div>

            {/* Pane 2: Obrolan */}
            <div
              className={`right-panel-pane ${tab === "chat" ? "is-active" : ""}`}
              aria-hidden={tab !== "chat"}
            >
              <div className="right-panel-subhead">
                <span>{party ? `OBROLAN PARTY ${party.code}` : "RUANG OBROLAN"}</span>
                {party && (
                  <span className="flex items-center gap-1.5 text-[11px] font-medium tracking-normal text-muted">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        partyConnected ? "bg-[var(--key-color)]" : "bg-[var(--text-tertiary)]"
                      }`}
                    />
                    {onlineCount} online
                  </span>
                )}
              </div>

              <div className="right-panel-body">
                {party ? (
                  partyChat.length > 0 ? (
                    <div className="space-y-2.5">
                      {partyChat.map((msg) => {
                        const mine = msg.memberId === partyMember?.memberId;
                        return (
                          <div
                            key={msg.id}
                            className={`chat-bubble-row ${mine ? "is-mine" : ""}`}
                          >
                            <div className="chat-bubble-meta">
                              <span className="font-semibold truncate max-w-[140px]">
                                {mine ? "Kamu" : msg.displayName}
                              </span>
                              <span className="text-[10px] text-muted tabular-nums">
                                {formatChatTime(msg.sentAtMs)}
                              </span>
                            </div>
                            <div className="chat-bubble-body">{msg.message}</div>
                          </div>
                        );
                      })}
                      <div ref={chatEndRef} />
                    </div>
                  ) : (
                    <div className="right-panel-empty">
                      <MessageCircle size={26} strokeWidth={1.6} className="text-muted opacity-70" />
                      <p className="font-semibold text-[13px]">Belum ada pesan</p>
                      <p className="text-xs text-muted">
                        Kirim pesan atau sapa teman yang sedang mendengarkan bersama di ruang ini.
                      </p>
                    </div>
                  )
                ) : (
                  <div className="right-panel-empty">
                    <AudioLines
                      size={26}
                      strokeWidth={1.7}
                      className="text-[var(--key-color)] opacity-85"
                    />
                    <p className="font-semibold text-[13px]">Obrolan Listen Together</p>
                    <p className="text-xs text-muted">
                      Buat atau gabung ke ruang Party untuk mengobrol langsung sambil memutar musik
                      serempak.
                    </p>
                  </div>
                )}
              </div>

              <div className="right-panel-foot space-y-2">
                {aiChatBusy && (
                  <div className="ai-chat-banner">
                    <Sparkles size={12} className="shrink-0 animate-pulse" />
                    <span>Sonic AI DJ sedang meracik lagu...</span>
                  </div>
                )}
                {!aiChatBusy && aiChatNotice && (
                  <div className="ai-chat-banner">
                    <Sparkles size={12} className="shrink-0 mt-0.5" />
                    <span className="flex-1 min-w-0 leading-snug">{aiChatNotice.text}</span>
                    <button
                      type="button"
                      onClick={() => setAiChatNotice(null)}
                      className="shrink-0 text-muted hover:text-[var(--text-primary)]"
                      aria-label="Tutup pesan AI"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
                {party ? (
                  <form className="flex items-center gap-2" onSubmit={handleSendChat}>
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Pesan atau /ai <mood>..."
                      maxLength={500}
                      className="flex-1 min-w-0 rounded-full border border-[var(--divider)] bg-[var(--neu-surface-inset)] px-3.5 py-2 text-xs outline-none"
                    />
                    <button
                      type="submit"
                      className="button button-primary button-small"
                      disabled={!partyConnected || !chatInput.trim() || aiChatBusy}
                      aria-label="Kirim pesan"
                    >
                      <SendHorizontal size={14} strokeWidth={2.1} />
                    </button>
                  </form>
                ) : (
                  <Link
                    href="/party"
                    className="button button-primary w-full"
                    onClick={() => setDrawerOpen(false)}
                  >
                    <AudioLines size={15} strokeWidth={2} />
                    <span>Buka Ruang Dengar Bareng</span>
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      </aside>
      <AIDJModal open={aiModalOpen} onClose={() => setAiModalOpen(false)} />
    </>
  );
}

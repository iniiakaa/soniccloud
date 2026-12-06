"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowUp,
  AudioLines,
  Check,
  Disc3,
  ListMusic,
  ListPlus,
  MessageCircle,
  Play,
  Plus,
  SendHorizontal,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { usePlayer, type Track } from "@/components/player-provider";
import {
  aiTrackToPlayerTrack,
  requestAIDJ,
  type AIQueueResponse,
  type AISuggestedTrack,
} from "@/components/ai-dj-modal";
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

const AI_QUICK_CHIPS = ["Chill malam", "Upbeat", "Indie Indo", "Fokus belajar"];

export function RightPanelToggle() {
  const pathname = usePathname();
  const { queue, partyChat } = usePlayer();
  if (pathname === "/login" || pathname === "/register") return null;

  return (
    <button
      type="button"
      className="icon-toggle-btn right-panel-mobile-trigger"
      onClick={() => window.dispatchEvent(new CustomEvent("soniccloud:toggle-right-panel"))}
      aria-label="Buka Antrean, Obrolan & AI"
      title="Antrean, Obrolan & AI"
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
    play,
    playQueueIndex,
    addToQueue,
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

  const [tab, setTab] = useState<"queue" | "chat" | "ai">("queue");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [aiChatBusy, setAiChatBusy] = useState(false);
  const [aiChatNotice, setAiChatNotice] = useState<string | null>(null);
  const [unreadChat, setUnreadChat] = useState(0);

  // Integrated AI tab state
  const [aiInput, setAiInput] = useState("");
  const [aiCount, setAiCount] = useState(5);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiResult, setAiResult] = useState<AIQueueResponse | null>(null);
  const [aiAddedIds, setAiAddedIds] = useState<Record<string, boolean>>({});
  const [aiAddedAll, setAiAddedAll] = useState(false);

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
  const tabIndex = tab === "queue" ? 0 : tab === "chat" ? 1 : 2;
  const aiAddedByLabel = partyMember?.displayName ? `AI · ${partyMember.displayName}` : "AI";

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

  async function runAIRequest(rawPrompt: string) {
    const trimmed = rawPrompt.trim();
    if (!trimmed || aiBusy) return;
    setAiInput(trimmed);
    setAiBusy(true);
    setAiError("");
    setAiAddedIds({});
    setAiAddedAll(false);
    try {
      const res = await requestAIDJ({ prompt: trimmed, count: aiCount, current, queue });
      setAiResult(res);
      setAiInput("");
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Gagal menghubungi AI.");
    } finally {
      setAiBusy(false);
    }
  }

  function handleSubmitAI(e: FormEvent) {
    e.preventDefault();
    void runAIRequest(aiInput);
  }

  function handleAIAddSingle(item: AISuggestedTrack) {
    if (!canControl) return;
    addToQueue(aiTrackToPlayerTrack(item, aiAddedByLabel));
    setAiAddedIds((prev) => ({ ...prev, [item.videoId]: true }));
  }

  function handleAIAddAll() {
    if (!canControl || !aiResult?.tracks.length) return;
    const mapped = aiResult.tracks.map((item) => aiTrackToPlayerTrack(item, aiAddedByLabel));
    addManyToQueue(mapped, aiAddedByLabel);
    const nextMap: Record<string, boolean> = {};
    for (const item of aiResult.tracks) nextMap[item.videoId] = true;
    setAiAddedIds(nextMap);
    setAiAddedAll(true);
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;

    const aiCmdMatch = trimmed.match(/^\/(?:ai|dj)(?:\s+([\s\S]*))?$/i);
    if (aiCmdMatch) {
      const aiPrompt = (aiCmdMatch[1] || "").trim();
      if (!aiPrompt) {
        setAiChatNotice("Contoh: /ai 5 lagu chill malam");
        return;
      }
      if (aiChatBusy) return;
      if (sendPartyChat(trimmed)) {
        setChatInput("");
      }
      setAiChatBusy(true);
      setAiChatNotice(null);
      try {
        const res = await requestAIDJ({ prompt: aiPrompt, count: aiCount, current, queue });
        if (res.intent === "recommend_music" && res.tracks.length > 0) {
          if (canControl) {
            const mapped = res.tracks.map((t) => aiTrackToPlayerTrack(t, aiAddedByLabel));
            addManyToQueue(mapped, aiAddedByLabel);
            sendPartyChat(`AI: +${res.tracks.length} lagu ditambahkan ke antrean.`);
          } else {
            setAiChatNotice("Hanya host yang bisa menambah antrean.");
          }
        } else {
          setAiChatNotice(res.reply);
        }
      } catch (err) {
        setAiChatNotice(err instanceof Error ? err.message : "AI sedang sibuk.");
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
        aria-label="Panel Antrean, Obrolan, dan AI"
      >
        <div className="right-panel-head">
          <div
            className="right-panel-tabs"
            role="tablist"
            style={{ "--tab-index": tabIndex } as CSSProperties}
          >
            <span className="right-tab-indicator" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={tab === "queue"}
              className={`right-tab ${tab === "queue" ? "is-active" : ""}`}
              onClick={() => setTab("queue")}
            >
              <ListMusic size={13} strokeWidth={tab === "queue" ? 2.2 : 1.8} />
              <span>Antrean</span>
              {queue.length > 0 && <span className="right-tab-count">{queue.length}</span>}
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
              <span>Obrolan</span>
              {unreadChat > 0 && <span className="right-tab-dot" />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "ai"}
              className={`right-tab ${tab === "ai" ? "is-active" : ""}`}
              onClick={() => setTab("ai")}
            >
              <Sparkles size={13} strokeWidth={tab === "ai" ? 2.2 : 1.8} />
              <span>AI</span>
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
          <div
            className="right-panel-slider"
            style={{ "--tab-index": tabIndex } as CSSProperties}
          >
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
                    <p className="font-semibold text-[13px]">Antrean kosong</p>
                    <p className="text-xs text-muted">
                      Putar lagu atau pilih tab AI untuk menambah lagu sesuai mood.
                    </p>
                  </div>
                )}
              </div>

              <div className="right-panel-foot">
                <button
                  type="button"
                  className="button button-primary w-full"
                  onClick={handleAddTrackAction}
                >
                  <ListPlus size={15} strokeWidth={2} />
                  <span>Tambah Lagu ke Antrean</span>
                </button>
              </div>
            </div>

            {/* Pane 2: Obrolan */}
            <div
              className={`right-panel-pane ${tab === "chat" ? "is-active" : ""}`}
              aria-hidden={tab !== "chat"}
            >
              <div className="right-panel-subhead">
                <span>{party ? `PARTY ${party.code}` : "OBROLAN"}</span>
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
                        Tulis pesan atau ketik /ai diikuti mood lagu.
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
                    <p className="font-semibold text-[13px]">Obrolan Party</p>
                    <p className="text-xs text-muted">
                      Buat atau gabung Party untuk mengobrol bareng.
                    </p>
                  </div>
                )}
              </div>

              <div className="right-panel-foot space-y-2">
                {aiChatBusy && (
                  <div className="ai-chat-banner">
                    <Sparkles size={12} className="shrink-0 animate-pulse" />
                    <span>Mencari lagu...</span>
                  </div>
                )}
                {!aiChatBusy && aiChatNotice && (
                  <div className="ai-chat-banner">
                    <Sparkles size={12} className="shrink-0 mt-0.5" />
                    <span className="flex-1 min-w-0 leading-snug">{aiChatNotice}</span>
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
                    <span>Buka Party</span>
                  </Link>
                )}
              </div>
            </div>

            {/* Pane 3: AI */}
            <div
              className={`right-panel-pane ${tab === "ai" ? "is-active" : ""}`}
              aria-hidden={tab !== "ai"}
            >
              <div className="right-panel-subhead">
                <span>AI MUSIK</span>
                <div className="flex items-center gap-1 tracking-normal">
                  {[3, 5, 8].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setAiCount(n)}
                      className={`ai-count-chip ${aiCount === n ? "is-active" : ""}`}
                      title={`Minta ${n} lagu`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="right-panel-body space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {current && (
                    <button
                      type="button"
                      disabled={aiBusy}
                      onClick={() =>
                        void runAIRequest(`Lagu mirip ${current.title} - ${current.artist}`)
                      }
                      className="ai-mood-chip"
                    >
                      <Sparkles size={10} />
                      <span>Mirip lagu ini</span>
                    </button>
                  )}
                  {AI_QUICK_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={aiBusy}
                      onClick={() => void runAIRequest(chip)}
                      className="ai-mood-chip"
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                {!canControl && (
                  <p className="text-[11px] text-muted px-1">
                    Mode Khusus Host aktif — hanya host yang bisa menambah antrean.
                  </p>
                )}

                {aiError && <p className="form-error px-1">{aiError}</p>}

                {aiBusy && (
                  <div className="space-y-2 pt-1">
                    <div className="search-skeleton-row" />
                    <div className="search-skeleton-row" />
                    <div className="search-skeleton-row" />
                  </div>
                )}

                {!aiBusy && aiResult && (
                  <div className="space-y-2">
                    <div
                      className={`ai-reply-box ${aiResult.intent === "out_of_scope" ? "is-guard" : ""}`}
                    >
                      <p className="text-[12px] leading-snug text-[var(--text-primary)]">
                        {aiResult.reply}
                      </p>
                      {aiResult.intent === "recommend_music" &&
                        aiResult.tracks.length > 0 &&
                        canControl && (
                          <button
                            type="button"
                            className="button button-primary button-small w-full mt-2"
                            disabled={aiAddedAll}
                            onClick={handleAIAddAll}
                          >
                            {aiAddedAll ? <Check size={13} /> : <ListPlus size={13} />}
                            <span>
                              {aiAddedAll
                                ? "Masuk Antrean"
                                : `Tambah Semua (${aiResult.tracks.length})`}
                            </span>
                          </button>
                        )}
                    </div>

                    {aiResult.intent === "recommend_music" && aiResult.tracks.length > 0 && (
                      <div className="space-y-1.5">
                        {aiResult.tracks.map((item) => {
                          const isAdded = Boolean(aiAddedIds[item.videoId]);
                          const track = aiTrackToPlayerTrack(item, aiAddedByLabel);
                          return (
                            <div key={item.videoId} className="queue-item-card">
                              <button
                                type="button"
                                className="queue-item-main"
                                disabled={!canControl}
                                onClick={() => play(track)}
                                title={canControl ? `Putar ${item.title}` : item.title}
                              >
                                <div className="queue-item-cover">
                                  {item.thumbnailUrl ? (
                                    <img
                                      src={item.thumbnailUrl}
                                      alt={item.title}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <Disc3 size={15} strokeWidth={1.7} />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1 text-left">
                                  <b className="block truncate text-[12px]">{item.title}</b>
                                  <span className="block truncate text-[10.5px] text-muted">
                                    {item.artist}
                                  </span>
                                </div>
                              </button>
                              <div className="queue-item-actions">
                                <button
                                  type="button"
                                  className="queue-mini-btn"
                                  disabled={!canControl}
                                  title="Putar"
                                  onClick={() => play(track)}
                                >
                                  <Play size={11} fill="currentColor" strokeWidth={0} />
                                </button>
                                <button
                                  type="button"
                                  className="queue-mini-btn"
                                  disabled={!canControl || isAdded}
                                  title={isAdded ? "Ditambahkan" : "Tambah ke antrean"}
                                  onClick={() => handleAIAddSingle(item)}
                                >
                                  {isAdded ? <Check size={12} /> : <Plus size={12} />}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {!aiBusy && !aiResult && !aiError && (
                  <div className="right-panel-empty">
                    <Sparkles size={24} strokeWidth={1.6} className="text-muted opacity-70" />
                    <p className="font-semibold text-[13px]">AI Musik</p>
                    <p className="text-xs text-muted">
                      Tulis mood atau genre untuk menambah lagu ke antrean.
                    </p>
                  </div>
                )}
              </div>

              <div className="right-panel-foot">
                <form className="flex items-center gap-2" onSubmit={handleSubmitAI}>
                  <input
                    value={aiInput}
                    onChange={(e) => setAiInput(e.target.value)}
                    placeholder="Tulis mood lagu..."
                    maxLength={220}
                    className="flex-1 min-w-0 rounded-full border border-[var(--divider)] bg-[var(--neu-surface-inset)] px-3.5 py-2 text-xs outline-none"
                  />
                  <button
                    type="submit"
                    className="button button-primary button-small"
                    disabled={aiBusy || !aiInput.trim()}
                    aria-label="Kirim ke AI"
                  >
                    <Sparkles size={13} strokeWidth={2} />
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

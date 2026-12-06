"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Check, Disc3, ListPlus, Play, Plus, Sparkles, X } from "lucide-react";
import { usePlayer, type Track } from "@/components/player-provider";
import { formatDuration } from "@/lib/format";

export type AIIntent = "recommend_music" | "small_talk" | "out_of_scope";

export type AISuggestedTrack = {
  id: string;
  videoId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  thumbnailUrl: string;
  sourceType: string;
  reason?: string;
};

export type AIQueueResponse = {
  intent: AIIntent;
  reply: string;
  tracks: AISuggestedTrack[];
};

export function aiTrackToPlayerTrack(item: AISuggestedTrack, addedBy = "AI DJ"): Track {
  return {
    id: item.id || `yt:${item.videoId}`,
    title: item.title,
    artist: item.artist,
    durationSeconds: item.durationSeconds,
    sourceType: "YOUTUBE",
    youtubeVideoId: item.videoId,
    thumbnailUrl: item.thumbnailUrl,
    genre: "YouTube Music",
    addedBy,
  };
}

export async function requestAIDJ({
  prompt,
  count,
  current,
  queue,
}: {
  prompt: string;
  count?: number;
  current: Track | null;
  queue: Track[];
}): Promise<AIQueueResponse> {
  const exclude = queue.slice(-20).map((t) => `${t.artist} - ${t.title}`);
  const excludeVideoIds = queue
    .map((t) => t.youtubeVideoId || (t.id.startsWith("yt:") ? t.id.slice(3) : ""))
    .filter(Boolean);

  const res = await fetch("/api/ai/queue-suggest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt: prompt.trim(),
      ...(count && count > 0 ? { count } : {}),
      currentTrack: current ? { title: current.title, artist: current.artist } : undefined,
      exclude,
      excludeVideoIds,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<AIQueueResponse> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || "Gagal menghubungi Sonic AI DJ.");
  }

  return {
    intent: (data.intent as AIIntent) || "out_of_scope",
    reply: data.reply || "",
    tracks: Array.isArray(data.tracks) ? data.tracks : [],
  };
}

const QUICK_MOOD_PROMPTS = [
  "Chill malam hujan santai",
  "Upbeat buat nongkrong party",
  "Indie Indonesia galau adem",
  "Lofi fokus belajar & kerja",
  "R&B malam yang hangat",
];

export function AIDJModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { current, queue, party, partyMember, play, addToQueue, addManyToQueue } = usePlayer();
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AIQueueResponse | null>(null);
  const [addedIds, setAddedIds] = useState<Record<string, boolean>>({});
  const [addedAll, setAddedAll] = useState(false);

  const isHost = Boolean(partyMember?.isHost);
  const canControl = !party || isHost || !party.hostOnlyControl;
  const aiAddedByLabel = partyMember?.displayName ? `AI DJ · ${partyMember.displayName}` : "AI DJ";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function runPrompt(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setPrompt(trimmed);
    setBusy(true);
    setError("");
    setAddedIds({});
    setAddedAll(false);
    try {
      const res = await requestAIDJ({ prompt: trimmed, count, current, queue });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghubungi Sonic AI DJ.");
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void runPrompt(prompt);
  }

  function handleAddSingle(item: AISuggestedTrack) {
    if (!canControl) return;
    addToQueue(aiTrackToPlayerTrack(item, aiAddedByLabel));
    setAddedIds((prev) => ({ ...prev, [item.videoId]: true }));
  }

  function handleAddAll() {
    if (!canControl || !result?.tracks.length) return;
    const mapped = result.tracks.map((item) => aiTrackToPlayerTrack(item, aiAddedByLabel));
    addManyToQueue(mapped, aiAddedByLabel);
    const nextMap: Record<string, boolean> = {};
    for (const item of result.tracks) nextMap[item.videoId] = true;
    setAddedIds(nextMap);
    setAddedAll(true);
  }

  return (
    <div className="ai-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Sonic AI DJ">
      <div className="ai-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="ai-modal-badge">
              <Sparkles size={16} strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <h2 className="text-[16px] font-bold leading-tight">Sonic AI DJ</h2>
              <p className="text-xs text-muted mt-0.5">
                Racik antrean lagu sesuai mood atau obrolan musik ringan
              </p>
            </div>
          </div>
          <button type="button" className="small-action" onClick={onClose} aria-label="Tutup AI DJ">
            <X size={15} />
          </button>
        </div>

        {/* Quick Mood Chips */}
        <div className="flex flex-wrap gap-1.5 mb-3">
          {current && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void runPrompt(`Lanjutkan vibe lagu ${current.title} oleh ${current.artist}`)
              }
              className="ai-mood-chip"
            >
              <Sparkles size={11} />
              <span>Sesuai lagu sekarang</span>
            </button>
          )}
          {QUICK_MOOD_PROMPTS.map((chip) => (
            <button
              key={chip}
              type="button"
              disabled={busy}
              onClick={() => void runPrompt(chip)}
              className="ai-mood-chip"
            >
              {chip}
            </button>
          ))}
        </div>

        {/* Prompt Input Form */}
        <form onSubmit={handleSubmit} className="space-y-2.5">
          <div className="ai-prompt-box">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={220}
              placeholder="Contoh: 5 lagu chill hujan malam mirip Frank Ocean..."
              className="flex-1 min-w-0 bg-transparent text-xs outline-none"
              autoFocus
            />
            <span className="text-[10px] tabular-nums text-muted shrink-0">
              {prompt.length}/220
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs text-muted">
              <span>Jumlah lagu:</span>
              {[3, 5, 8].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={`ai-count-chip ${count === n ? "is-active" : ""}`}
                >
                  {n}
                </button>
              ))}
            </div>
            <button
              type="submit"
              className="button button-primary button-small"
              disabled={busy || !prompt.trim()}
            >
              <Sparkles size={13} />
              <span>{busy ? "Meracik..." : "Minta AI DJ"}</span>
            </button>
          </div>
        </form>

        {!canControl && (
          <p className="notice mt-3 text-[11.5px]">
            Mode Khusus Host aktif — kamu tetap bisa ngobrol/preview rekomendasi, tapi hanya host yang bisa menambah lagu ke antrean Party.
          </p>
        )}

        {error && <p className="form-error mt-3">{error}</p>}

        {busy && (
          <div className="mt-4 space-y-2">
            <div className="search-skeleton-row" />
            <div className="search-skeleton-row" />
            <div className="search-skeleton-row" />
          </div>
        )}

        {!busy && result && (
          <div className="mt-4 space-y-3">
            <div className={`ai-reply-box ${result.intent === "out_of_scope" ? "is-guard" : ""}`}>
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--key-color)]">
                  {result.intent === "recommend_music"
                    ? "Rekomendasi Sonic AI DJ"
                    : result.intent === "small_talk"
                      ? "Sonic AI DJ"
                      : "Di Luar Topik Musik"}
                </span>
                {result.intent === "recommend_music" && result.tracks.length > 0 && canControl && (
                  <button
                    type="button"
                    className="button button-primary button-small"
                    disabled={addedAll}
                    onClick={handleAddAll}
                  >
                    {addedAll ? <Check size={13} /> : <ListPlus size={13} />}
                    <span>{addedAll ? "Masuk Antrean" : `Tambah Semua (${result.tracks.length})`}</span>
                  </button>
                )}
              </div>
              <p className="text-xs leading-relaxed text-[var(--text-primary)]">{result.reply}</p>
            </div>

            {result.intent === "recommend_music" && result.tracks.length > 0 && (
              <div className="ai-track-list">
                {result.tracks.map((item) => {
                  const isAdded = Boolean(addedIds[item.videoId]);
                  const track = aiTrackToPlayerTrack(item, aiAddedByLabel);
                  return (
                    <div key={item.videoId} className="ai-track-row">
                      <div className="h-10 w-10 rounded-lg overflow-hidden bg-[var(--neu-surface-inset)] shrink-0 grid place-items-center text-muted">
                        {item.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.thumbnailUrl}
                            alt={item.title}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Disc3 size={16} strokeWidth={1.6} />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <b className="block truncate text-[12.5px]">{item.title}</b>
                        <span className="block truncate text-[11px] text-muted">
                          {item.artist}
                          {item.durationSeconds > 0 ? ` · ${formatDuration(item.durationSeconds)}` : ""}
                        </span>
                        {item.reason && (
                          <span className="block truncate text-[10.5px] text-[var(--text-tertiary)] mt-0.5">
                            {item.reason}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          className="small-action"
                          disabled={!canControl}
                          title="Putar sekarang"
                          onClick={() => play(track)}
                        >
                          <Play size={13} fill="currentColor" strokeWidth={0} />
                        </button>
                        <button
                          type="button"
                          className="small-action"
                          disabled={!canControl || isAdded}
                          title={isAdded ? "Sudah ditambahkan" : "Tambah ke antrean"}
                          onClick={() => handleAddSingle(item)}
                        >
                          {isAdded ? <Check size={13} /> : <Plus size={14} />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

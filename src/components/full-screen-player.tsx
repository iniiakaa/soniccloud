"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ListMusic,
  Maximize,
  Minimize,
  Mic2,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from "lucide-react";
import { usePlayer } from "@/components/player-provider";
import { formatDuration } from "@/lib/format";

type LyricLine = {
  timeMs: number;
  text: string;
};

type LyricsResponse = {
  found: boolean;
  trackName?: string;
  artistName?: string;
  synced: LyricLine[];
  plain: string;
};

export function FullScreenPlayer() {
  const {
    current,
    queue,
    queueIndex,
    isPlaying,
    currentTime,
    duration,
    volume,
    setVolume,
    shuffle,
    repeatMode,
    radioAutoplay,
    radioLoading,
    toggleShuffle,
    cycleRepeat,
    toggleRadioAutoplay,
    fullScreenOpen,
    setFullScreenOpen,
    toggle,
    next,
    previous,
    seek,
    playQueueIndex,
    party,
  } = usePlayer();

  const [panel, setPanel] = useState<"lyrics" | "queue" | null>("lyrics");
  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [coverFailedFor, setCoverFailedFor] = useState("");
  const [isBrowserFs, setIsBrowserFs] = useState(false);

  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);

  const currentSongId = current?.id ?? "";
  const currentTitle = current?.title ?? "";
  const currentArtist = current?.artist ?? "";
  const currentDurSec = current?.durationSeconds ?? 0;

  useEffect(() => {
    if (!fullScreenOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullScreenOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullScreenOpen, setFullScreenOpen]);

  useEffect(() => {
    const onFsChange = () => setIsBrowserFs(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!fullScreenOpen || !currentSongId || !currentTitle) return;
    let cancelled = false;
    const params = new URLSearchParams({ title: currentTitle, artist: currentArtist });
    if (currentDurSec > 0) params.set("duration", String(currentDurSec));

    Promise.resolve().then(() => {
      if (!cancelled) setLyricsLoading(true);
    });

    fetch(`/api/lyrics?${params.toString()}`)
      .then((res) => (res.ok ? (res.json() as Promise<LyricsResponse>) : null))
      .then((data) => {
        if (!cancelled) {
          setLyrics(data ?? { found: false, synced: [], plain: "" });
        }
      })
      .catch(() => {
        if (!cancelled) setLyrics({ found: false, synced: [], plain: "" });
      })
      .finally(() => {
        if (!cancelled) setLyricsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fullScreenOpen, currentSongId, currentTitle, currentArtist, currentDurSec]);

  const activeIndex = useMemo(() => {
    const lines = lyrics?.synced ?? [];
    if (!lines.length) return -1;
    const nowMs = currentTime * 1000 + 180;
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].timeMs <= nowMs) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, currentTime]);

  useEffect(() => {
    if (panel !== "lyrics" || !fullScreenOpen || activeIndex < 0) return;
    const container = lyricsScrollRef.current;
    const el = activeLineRef.current;
    if (!container || !el) return;

    const startTop = container.scrollTop;
    const targetTop = Math.max(0, el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2);
    const distance = targetTop - startTop;
    if (Math.abs(distance) < 1) return;

    const durationMs = 520;
    const startTime = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      container.scrollTop = startTop + distance * eased;
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [activeIndex, panel, fullScreenOpen]);

  if (!current) return null;

  const rawCoverSrc =
    current.thumbnailUrl || (!current.id.startsWith("yt:") ? `/api/songs/${current.id}/cover` : "");
  const coverSrc = coverFailedFor === current.id ? "" : rawCoverSrc;
  const totalSec = duration || current.durationSeconds || 0;
  const remainingSec = Math.max(0, totalSec - currentTime);

  function toggleBrowserFs() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  }

  function togglePanel(target: "lyrics" | "queue") {
    setPanel((prev) => (prev === target ? null : target));
  }

  return (
    <div
      className={`fs-overlay ${fullScreenOpen ? "is-open" : ""}`}
      role="dialog"
      aria-modal={fullScreenOpen}
      aria-hidden={!fullScreenOpen}
      aria-label="Full Screen Player"
    >
      {/* Dynamic artwork radiosity mesh backdrop */}
      <div className="fs-backdrop" aria-hidden="true">
        {coverSrc && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={coverSrc}
            alt=""
            className="h-full w-full scale-125 object-cover opacity-45 blur-[80px] saturate-200"
          />
        )}
        <div className="fs-backdrop-scrim" />
      </div>

      <button
        className="fs-corner-btn top-4 left-5"
        aria-label="Tutup Full Screen Player"
        onClick={() => setFullScreenOpen(false)}
      >
        <X size={20} />
      </button>

      {typeof document !== "undefined" && document.fullscreenEnabled && (
        <button
          className="fs-corner-btn top-4 right-5"
          aria-label={isBrowserFs ? "Keluar layar penuh" : "Layar penuh"}
          onClick={toggleBrowserFs}
        >
          {isBrowserFs ? <Minimize size={18} /> : <Maximize size={18} />}
        </button>
      )}

      <div className={`fs-grid ${panel ? "has-panel" : ""}`}>
        {/* Left column: Cover Artwork + Info + Scrubber + Transport */}
        <section className="fs-left" aria-label="Pemutar">
          <div className={`fs-artwork-wrap ${isPlaying ? "is-playing" : "is-paused"}`}>
            {coverSrc ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={coverSrc}
                  alt=""
                  className="fs-artwork-glow"
                  aria-hidden="true"
                />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={coverSrc}
                  alt={current.title}
                  className="fs-artwork-img"
                  onError={() => setCoverFailedFor(current.id)}
                />
              </>
            ) : (
              <div className="fs-artwork-fallback">♫</div>
            )}
          </div>

          <div className="mt-6 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-[18px] font-bold leading-snug text-white">
                {current.title}
              </h2>
              <p className="truncate text-[14px] text-white/65">{current.artist}</p>
            </div>
            {party && (
              <span className="status-pill">
                <Radio size={12} className="mr-1" />
                Party {party.code}
              </span>
            )}
          </div>

          <div className="mt-4">
            <input
              aria-label="Posisi lagu"
              type="range"
              min={0}
              max={Math.max(totalSec, 1)}
              value={Math.min(currentTime, totalSec || 0)}
              onChange={(e) => seek(Number(e.target.value))}
              className="fs-range"
            />
            <div className="mt-1 flex justify-between text-[11px] font-medium tabular-nums text-white/50">
              <span>{formatDuration(currentTime)}</span>
              <span>-{formatDuration(remainingSec)}</span>
            </div>
          </div>

          <div className="mx-auto mt-3 flex w-[min(100%,320px)] items-center justify-between">
            <button
              className={`fs-transport-btn ${shuffle ? "is-active" : ""}`}
              onClick={toggleShuffle}
              aria-label={shuffle ? "Shuffle aktif" : "Shuffle mati"}
              aria-pressed={shuffle}
              title={shuffle ? "Shuffle: Aktif" : "Shuffle: Mati"}
            >
              <Shuffle size={18} />
            </button>
            <button className="fs-transport-btn" onClick={previous} aria-label="Sebelumnya">
              <SkipBack size={26} fill="currentColor" />
            </button>
            <button
              className="fs-play-btn"
              onClick={toggle}
              aria-label={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? (
                <Pause size={28} fill="currentColor" />
              ) : (
                <Play size={28} fill="currentColor" />
              )}
            </button>
            <button className="fs-transport-btn" onClick={next} aria-label="Berikutnya">
              <SkipForward size={26} fill="currentColor" />
            </button>
            <button
              className={`fs-transport-btn ${repeatMode !== "off" ? "is-active" : ""}`}
              onClick={cycleRepeat}
              aria-label={`Repeat: ${repeatMode}`}
              aria-pressed={repeatMode !== "off"}
              title={
                repeatMode === "one"
                  ? "Repeat: Satu Lagu"
                  : repeatMode === "all"
                    ? "Repeat: Semua"
                    : "Repeat: Mati"
              }
            >
              {repeatMode === "one" ? <Repeat1 size={18} /> : <Repeat size={18} />}
            </button>
          </div>
        </section>

        {/* Right column: Synced Lyrics or Up Next Queue (always mounted for smooth open/close) */}
        <section
          className={`fs-right ${panel ? "is-open" : ""}`}
          aria-hidden={!panel}
          aria-label={panel === "queue" ? "Antrean Berikutnya" : "Lirik"}
        >
          {panel === "lyrics" && (
            <div key="lyrics" className="fs-lyrics-scroll fs-panel-swap" ref={lyricsScrollRef}>
              {lyricsLoading ? (
                <p className="text-[18px] font-semibold text-white/50">Memuat lirik...</p>
              ) : lyrics?.synced?.length ? (
                <div className="space-y-6 py-[32vh]">
                  {lyrics.synced.map((line, idx) => {
                    const isActive = idx === activeIndex;
                    const isNear = activeIndex >= 0 && Math.abs(idx - activeIndex) === 1;
                    const stateClass = isActive
                      ? "is-active"
                      : isNear
                        ? "is-near"
                        : activeIndex >= 0 && idx < activeIndex
                          ? "is-past"
                          : "is-upcoming";
                    return (
                      <button
                        key={`${line.timeMs}-${idx}`}
                        ref={isActive ? activeLineRef : null}
                        onClick={() => seek(line.timeMs / 1000)}
                        className={`fs-lyric-line ${stateClass}`}
                      >
                        {line.text}
                      </button>
                    );
                  })}
                </div>
              ) : lyrics?.plain ? (
                <div className="space-y-4 py-10 text-[18px] font-semibold leading-relaxed text-white/80 whitespace-pre-line">
                  {lyrics.plain}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-center text-white/50">
                  <div>
                    <Mic2 size={32} className="mx-auto mb-3 opacity-50" />
                    <p className="text-[15px] font-semibold text-white/75">
                      Lirik belum tersedia untuk lagu ini
                    </p>
                    <p className="mt-1 text-xs text-white/45">
                      {current.title} — {current.artist}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}

          {panel === "queue" && (
            <div key="queue" className="fs-lyrics-scroll fs-panel-swap">
              <h3 className="mb-4 text-[17px] font-bold text-white">
                Antrean Lagu ({queue.length})
              </h3>
              {radioAutoplay && (
                <div className="mb-3 flex items-center gap-2 rounded-lg border border-[#fa586a]/30 bg-[#fa586a]/10 px-3 py-2 text-xs text-white/85">
                  <Radio size={14} className={`text-[#fa586a] ${radioLoading ? "animate-pulse" : ""}`} />
                  <span>
                    {radioLoading
                      ? "Mengambil lagu berikutnya dari YouTube Music..."
                      : "Radio Autoplay YouTube Music aktif — lagu baru otomatis ditambahkan saat antrean habis."}
                  </span>
                </div>
              )}
              {queue.length ? (
                <div className="space-y-1">
                  {queue.map((item, idx) => {
                    const active = idx === queueIndex;
                    return (
                      <button
                        key={`${item.id}-${idx}`}
                        onClick={() => playQueueIndex(idx)}
                        className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                          active ? "bg-white/15" : "hover:bg-white/8"
                        }`}
                      >
                        <span className="w-5 text-xs font-bold text-white/50">
                          {active ? "▶" : idx + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className={`truncate text-sm font-semibold ${active ? "text-[#fa586a]" : "text-white"}`}>
                            {item.title}
                          </div>
                          <div className="truncate text-xs text-white/55">{item.artist}</div>
                        </div>
                        <span className="text-xs text-white/45">
                          {item.durationSeconds > 0 ? formatDuration(item.durationSeconds) : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-white/50">Antrean kosong.</p>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Bottom controls bar (BitChord layout) */}
      <div className="player-controls-bottom">
        <div className="player-controls-bottom-left">
          <button
            className={`fs-bottom-btn ${panel === "lyrics" ? "is-active" : ""}`}
            aria-label="Lirik"
            aria-pressed={panel === "lyrics"}
            onClick={() => togglePanel("lyrics")}
          >
            <Mic2 size={18} />
            <span>Lirik</span>
          </button>
          <button
            className={`fs-bottom-btn ${panel === "queue" ? "is-active" : ""}`}
            aria-label="Antrean"
            aria-pressed={panel === "queue"}
            onClick={() => togglePanel("queue")}
          >
            <ListMusic size={18} />
            <span>Antrean</span>
          </button>
          <button
            className={`fs-bottom-btn ${radioAutoplay ? "is-active" : ""}`}
            aria-label="Radio Autoplay YouTube Music"
            aria-pressed={radioAutoplay}
            onClick={toggleRadioAutoplay}
            title="Otomatis tambah & putar lagu terkait dari YouTube Music saat lagu habis"
          >
            <Radio size={18} className={radioLoading ? "animate-pulse" : undefined} />
            <span>Autoplay</span>
          </button>
        </div>

        <div className="player-controls-bottom-right">
          <Volume2 size={16} className="text-white/70" />
          <input
            aria-label="Volume"
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            className="w-24 accent-white cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
}

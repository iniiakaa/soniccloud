"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import Link from "next/link";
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
import { DynamicCover } from "@/components/dynamic-cover";
import { getDocumentZoom } from "@/lib/player-morph";
import { formatDuration, getArtistHref } from "@/lib/format";

type LyricLine = {
  timeMs: number;
  text: string;
};

type LyricWordTiming = {
  word: string;
  start: number;
  end: number;
};

type LyricsResponse = {
  found: boolean;
  trackName?: string;
  artistName?: string;
  synced: LyricLine[];
  plain: string;
};

function splitLineIntoWordTimings(text: string): LyricWordTiming[] {
  const rawWords = text.trim().split(/\s+/).filter(Boolean);
  if (!rawWords.length) return [];

  const weights = rawWords.map((w) => {
    const cleanLen = w.replace(/[^\p{L}\p{N}]/gu, "").length;
    const punctPause = /[,;:—–-]$/.test(w) ? 1.4 : /[.!?]$/.test(w) ? 2.0 : 0;
    return Math.max(1.6, cleanLen + 1.2 + punctPause);
  });
  const total = weights.reduce((acc, n) => acc + n, 0);

  let cursor = 0;
  return rawWords.map((word, i) => {
    const share = weights[i] / total;
    const start = cursor;
    cursor += share;
    const end = i === rawWords.length - 1 ? 1 : cursor;
    return { word, start, end };
  });
}

function getLineDurationMs(lines: LyricLine[], idx: number, trackDurationSec: number): number {
  const line = lines[idx];
  const nextLine = lines[idx + 1];
  const rawGap = nextLine
    ? Math.max(400, nextLine.timeMs - line.timeMs)
    : trackDurationSec > 0
      ? Math.max(1500, Math.min(6000, trackDurationSec * 1000 - line.timeMs))
      : 4000;

  const trimmed = line.text.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 1;
  const maxNaturalSungMs = Math.max(1800, trimmed.length * 115 + wordCount * 150);
  return Math.max(350, Math.min(rawGap * 0.94, maxNaturalSungMs));
}

type FullScreenPlayerProps = {
  miniBarRef: RefObject<HTMLDivElement | null>;
  miniCoverRef: RefObject<HTMLDivElement | null>;
};

export function FullScreenPlayer({ miniBarRef, miniCoverRef }: FullScreenPlayerProps) {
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
    heroCardRef,
    heroCoverRef,
    party,
  } = usePlayer();

  const [panel, setPanel] = useState<"lyrics" | "queue" | null>("lyrics");
  const [lyrics, setLyrics] = useState<LyricsResponse | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [isBrowserFs, setIsBrowserFs] = useState(false);

  const fsOverlayRef = useRef<HTMLDivElement | null>(null);
  const fsCoverRef = useRef<HTMLDivElement | null>(null);
  const prevOpenRef = useRef(false);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const smoothClockRef = useRef({ baseMs: 0, atPerfMs: 0, songId: "" });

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

  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = fullScreenOpen;
    if (wasOpen === fullScreenOpen) return;

    const overlay = fsOverlayRef.current;
    const fsCover = fsCoverRef.current;
    const miniBar = miniBarRef.current ?? heroCardRef.current;
    const miniCover = miniCoverRef.current ?? heroCoverRef.current;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let timerId = 0;

    const clearInlineStyles = () => {
      if (overlay) {
        overlay.classList.remove("is-closing");
        overlay.style.transition = "";
        overlay.style.clipPath = "";
        overlay.style.opacity = "";
      }
      if (fsCover) {
        fsCover.style.transition = "";
        fsCover.style.transform = "";
        fsCover.style.transformOrigin = "";
        fsCover.style.borderRadius = "";
      }
    };

    if (fullScreenOpen) {
      if (reducedMotion || !overlay || !fsCover || !miniBar || !miniCover) {
        clearInlineStyles();
        return;
      }

      const miniBarRect = miniBar.getBoundingClientRect();
      const miniCoverRect = miniCover.getBoundingClientRect();
      const fsCoverRect = fsCover.getBoundingClientRect();

      if (miniBarRect.width <= 0 || fsCoverRect.width <= 0 || miniCoverRect.width <= 0) {
        clearInlineStyles();
        return;
      }

      const z = getDocumentZoom();
      const top = Math.max(0, miniBarRect.top / z);
      const right = Math.max(0, (window.innerWidth - miniBarRect.right) / z);
      const bottom = Math.max(0, (window.innerHeight - miniBarRect.bottom) / z);
      const left = Math.max(0, miniBarRect.left / z);
      const pillRadius =
        miniBarRect.height / z > 90 ? 22 : Math.round(miniBarRect.height / (2 * z));
      const smallCoverRadius = miniCoverRect.width / z > 90 ? "18px" : "6px";

      const dx = (miniCoverRect.left - fsCoverRect.left) / z;
      const dy = (miniCoverRect.top - fsCoverRect.top) / z;
      const sx = miniCoverRect.width / fsCoverRect.width;
      const sy = miniCoverRect.height / fsCoverRect.height;

      overlay.classList.remove("is-closing");
      overlay.style.transition = "none";
      overlay.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px round ${pillRadius}px)`;
      overlay.style.opacity = "0.94";

      fsCover.style.transition = "none";
      fsCover.style.transformOrigin = "top left";
      fsCover.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
      fsCover.style.borderRadius = smallCoverRadius;

      void overlay.offsetHeight;

      rafId = requestAnimationFrame(() => {
        overlay.style.transition =
          "clip-path 540ms cubic-bezier(0.22, 1.12, 0.36, 1), opacity 240ms ease";
        overlay.style.clipPath = "inset(0px 0px 0px 0px round 0px)";
        overlay.style.opacity = "1";

        fsCover.style.transition =
          "transform 560ms cubic-bezier(0.24, 1.24, 0.36, 1), border-radius 520ms cubic-bezier(0.22, 1.12, 0.36, 1)";
        fsCover.style.transform = "translate3d(0px, 0px, 0) scale(1, 1)";
        fsCover.style.borderRadius = "12px";
      });

      timerId = window.setTimeout(clearInlineStyles, 580);
      return () => {
        cancelAnimationFrame(rafId);
        window.clearTimeout(timerId);
        clearInlineStyles();
      };
    } else {
      if (reducedMotion || !overlay || !fsCover || !miniBar || !miniCover) {
        clearInlineStyles();
        return;
      }

      const miniBarRect = miniBar.getBoundingClientRect();
      const miniCoverRect = miniCover.getBoundingClientRect();
      const fsCoverRect = fsCover.getBoundingClientRect();

      if (miniBarRect.width <= 0 || fsCoverRect.width <= 0 || miniCoverRect.width <= 0) {
        clearInlineStyles();
        return;
      }

      const z = getDocumentZoom();
      const top = Math.max(0, miniBarRect.top / z);
      const right = Math.max(0, (window.innerWidth - miniBarRect.right) / z);
      const bottom = Math.max(0, (window.innerHeight - miniBarRect.bottom) / z);
      const left = Math.max(0, miniBarRect.left / z);
      const pillRadius =
        miniBarRect.height / z > 90 ? 22 : Math.round(miniBarRect.height / (2 * z));
      const smallCoverRadius = miniCoverRect.width / z > 90 ? "18px" : "6px";

      const dx = (miniCoverRect.left - fsCoverRect.left) / z;
      const dy = (miniCoverRect.top - fsCoverRect.top) / z;
      const sx = miniCoverRect.width / fsCoverRect.width;
      const sy = miniCoverRect.height / fsCoverRect.height;

      overlay.classList.add("is-closing");
      overlay.style.transition = "none";
      overlay.style.clipPath = "inset(0px 0px 0px 0px round 0px)";
      overlay.style.opacity = "1";

      fsCover.style.transition = "none";
      fsCover.style.transformOrigin = "top left";
      fsCover.style.transform = "translate3d(0px, 0px, 0) scale(1, 1)";
      fsCover.style.borderRadius = "12px";

      void overlay.offsetHeight;

      rafId = requestAnimationFrame(() => {
        overlay.style.transition =
          "clip-path 460ms cubic-bezier(0.32, 0.96, 0.28, 1.04), opacity 180ms ease 260ms";
        overlay.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px round ${pillRadius}px)`;
        overlay.style.opacity = "0";

        fsCover.style.transition =
          "transform 460ms cubic-bezier(0.32, 0.96, 0.28, 1.06), border-radius 460ms cubic-bezier(0.32, 0.96, 0.28, 1.04)";
        fsCover.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
        fsCover.style.borderRadius = smallCoverRadius;
      });

      timerId = window.setTimeout(clearInlineStyles, 480);

      return () => {
        cancelAnimationFrame(rafId);
        window.clearTimeout(timerId);
        clearInlineStyles();
      };
    }
  }, [fullScreenOpen, miniBarRef, miniCoverRef, heroCardRef, heroCoverRef]);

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

  const syncedWordTimings = useMemo(() => {
    const lines = lyrics?.synced ?? [];
    return lines.map((line) => splitLineIntoWordTimings(line.text));
  }, [lyrics]);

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

  // Keep a smooth 60 FPS playback clock synced to currentTime without choppy 300ms jumps
  useEffect(() => {
    const nowPerf = performance.now();
    const incomingMs = currentTime * 1000;
    const prev = smoothClockRef.current;

    if (prev.songId !== currentSongId || !isPlaying) {
      smoothClockRef.current = { baseMs: incomingMs, atPerfMs: nowPerf, songId: currentSongId };
      return;
    }

    const predictedMs = prev.baseMs + (nowPerf - prev.atPerfMs);
    if (Math.abs(incomingMs - predictedMs) > 450) {
      smoothClockRef.current = { baseMs: incomingMs, atPerfMs: nowPerf, songId: currentSongId };
    } else {
      smoothClockRef.current = {
        baseMs: predictedMs * 0.65 + incomingMs * 0.35,
        atPerfMs: nowPerf,
        songId: currentSongId,
      };
    }
  }, [currentTime, isPlaying, currentSongId]);

  // 60 FPS progressive word-by-word fill animation on the active lyric line (zero React re-renders)
  useEffect(() => {
    if (!fullScreenOpen || panel !== "lyrics" || activeIndex < 0) return;
    const lines = lyrics?.synced ?? [];
    const activeLine = lines[activeIndex];
    const lineEl = activeLineRef.current;
    if (!activeLine || !lineEl) return;

    const wordEls = Array.from(lineEl.querySelectorAll<HTMLSpanElement>(".fs-lyric-word"));
    if (!wordEls.length) return;

    const timings = syncedWordTimings[activeIndex] ?? [];
    const lineStartMs = activeLine.timeMs;
    const lineDurMs = getLineDurationMs(lines, activeIndex, duration || currentDurSec);
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const paintFrame = (nowPerf: number) => {
      if (reducedMotion) {
        for (let i = 0; i < wordEls.length; i++) {
          wordEls[i].style.setProperty("--p", "112%");
          wordEls[i].style.setProperty("--lift", "0");
        }
        return;
      }

      const clk = smoothClockRef.current;
      const playheadMs = isPlaying ? clk.baseMs + (nowPerf - clk.atPerfMs) : clk.baseMs;
      const rawProgress = (playheadMs + 140 - lineStartMs) / lineDurMs;
      const progress = Math.max(0, Math.min(1, rawProgress));

      for (let i = 0; i < wordEls.length; i++) {
        const t = timings[i];
        if (!t) continue;
        const span = Math.max(0.001, t.end - t.start);
        const wProg = Math.max(0, Math.min(1, (progress - t.start) / span));
        const easedLift = 1 - Math.pow(1 - wProg, 2);
        const sweepPct = -12 + wProg * 124;
        wordEls[i].style.setProperty("--p", `${sweepPct.toFixed(1)}%`);
        wordEls[i].style.setProperty("--lift", easedLift.toFixed(3));
      }
    };

    paintFrame(performance.now());
    if (!isPlaying || reducedMotion) return;

    let rafId = 0;
    const tick = (nowPerf: number) => {
      paintFrame(nowPerf);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(rafId);
  }, [
    activeIndex,
    currentDurSec,
    duration,
    fullScreenOpen,
    isPlaying,
    lyrics,
    panel,
    syncedWordTimings,
  ]);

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

  const currentVideoId =
    current.youtubeVideoId || (current.id.startsWith("yt:") ? current.id.slice(3) : "");
  const coverSrc =
    current.thumbnailUrl ||
    (currentVideoId ? `https://i.ytimg.com/vi/${currentVideoId}/hqdefault.jpg` : "");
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
      ref={fsOverlayRef}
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
            className={`fs-backdrop-img h-full w-full scale-125 object-cover opacity-45 blur-[80px] saturate-200 ${
              isPlaying ? "is-playing" : ""
            }`}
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
          <DynamicCover
            ref={fsCoverRef}
            track={current}
            isPlaying={isPlaying}
            mode="fullscreen"
          />

          <div className="fs-ui-fade mt-6 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-[18px] font-bold leading-snug text-white">
                {current.title}
              </h2>
              {(() => {
                const href = getArtistHref(current.artist);
                return href ? (
                  <Link
                    href={href}
                    onClick={() => setFullScreenOpen(false)}
                    className="block truncate text-[14px] text-white/70 hover:text-white hover:underline"
                    title={`Lihat profil & rilisan ${current.artist}`}
                  >
                    {current.artist}
                  </Link>
                ) : (
                  <p className="truncate text-[14px] text-white/65">{current.artist}</p>
                );
              })()}
            </div>
            {party && (
              <span className="status-pill">
                <Radio size={12} className="mr-1" />
                Party {party.code}
              </span>
            )}
          </div>

          <div className="fs-ui-fade mt-4">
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

          <div className="fs-ui-fade mx-auto mt-3 flex w-[min(100%,320px)] items-center justify-between">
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
                    const words = syncedWordTimings[idx] ?? [];
                    return (
                      <button
                        key={`${line.timeMs}-${idx}`}
                        ref={isActive ? activeLineRef : null}
                        onClick={() => {
                          smoothClockRef.current = {
                            baseMs: line.timeMs,
                            atPerfMs: performance.now(),
                            songId: currentSongId,
                          };
                          seek(line.timeMs / 1000);
                        }}
                        className={`fs-lyric-line ${stateClass}`}
                      >
                        {isActive && words.length > 0
                          ? words.map((w, wIdx) => (
                              <span key={wIdx} className="fs-lyric-word-wrap">
                                <span className="fs-lyric-word">{w.word}</span>
                                {wIdx < words.length - 1 ? " " : ""}
                              </span>
                            ))
                          : line.text}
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
            <div key="queue" className="fs-queue-panel fs-panel-swap">
              <div className="fs-queue-header">
                <h3 className="text-[17px] font-bold tracking-tight text-white">
                  Antrean Lagu ({queue.length})
                </h3>
                {radioAutoplay && (
                  <span className="fs-autoplay-pill">
                    <Radio
                      size={13}
                      className={`shrink-0 text-[#d99352] ${radioLoading ? "animate-pulse" : ""}`}
                    />
                    <span>{radioLoading ? "Memuat..." : "Autoplay aktif"}</span>
                  </span>
                )}
              </div>
              {queue.length ? (
                <div className="fs-queue-scroll">
                  <div className="space-y-1 pb-6">
                    {queue.map((item, idx) => {
                      const active = idx === queueIndex;
                      return (
                        <button
                          key={`${item.id}-${idx}`}
                          onClick={() => playQueueIndex(idx)}
                          className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                            active ? "bg-white/14" : "hover:bg-white/8"
                          }`}
                        >
                          <span className="flex w-5 shrink-0 items-center justify-center text-xs font-bold text-white/50">
                            {active ? (
                              <Play size={11} fill="currentColor" strokeWidth={0} className="text-[#e39b57]" />
                            ) : (
                              idx + 1
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate text-sm font-semibold ${active ? "text-[#e39b57]" : "text-white"}`}
                            >
                              {item.title}
                            </div>
                            <div className="truncate text-xs text-white/55">{item.artist}</div>
                          </div>
                          <span className="shrink-0 text-xs tabular-nums text-white/45">
                            {item.durationSeconds > 0 ? formatDuration(item.durationSeconds) : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="px-1 text-sm text-white/50">Antrean kosong.</p>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Bottom controls bar (BitChord layout) */}
      <div className="player-controls-bottom fs-ui-fade">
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

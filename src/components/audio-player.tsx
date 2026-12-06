"use client";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { CSSProperties } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Maximize2,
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
} from "lucide-react";
import { usePlayer } from "@/components/player-provider";
import { DynamicCover } from "@/components/dynamic-cover";
import { FullScreenPlayer } from "@/components/full-screen-player";
import { animatePlayerSurfaceMorph, getDocumentZoom } from "@/lib/player-morph";
import { formatDuration, getArtistHref } from "@/lib/format";

export function AudioPlayer() {
  const {
    current,
    isPlaying,
    toggle,
    next,
    previous,
    currentTime,
    duration,
    seek,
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
    captureMorphSurface,
    consumeMorphSource,
    party,
    partyConnected,
  } = usePlayer();

  const pathname = usePathname();
  const miniBarRef = useRef<HTMLDivElement | null>(null);
  const miniCoverRef = useRef<HTMLDivElement | null>(null);
  const hideBottomDock = pathname.startsWith("/party") && Boolean(party);
  const hasSessionPlayer = Boolean(current || party);
  const prevHiddenRef = useRef(hideBottomDock);

  useLayoutEffect(() => {
    const wasHidden = prevHiddenRef.current;
    prevHiddenRef.current = hideBottomDock;

    const barEl = miniBarRef.current;
    const coverEl = miniCoverRef.current;
    if (!hasSessionPlayer || hideBottomDock || !barEl) return;

    let cancelMorph: (() => void) | undefined;
    const src = wasHidden ? consumeMorphSource("mini") : null;
    const syncRect = () => captureMorphSurface("mini", barEl, coverEl);
    // Capture untransformed resting rect before FLIP mutates style.transform
    syncRect();
    if (src) {
      const z = getDocumentZoom();
      const radius = Math.round(barEl.getBoundingClientRect().height / (2 * z)) || 31;
      cancelMorph = animatePlayerSurfaceMorph(src, barEl, radius);
    }

    const timer = window.setTimeout(syncRect, 580);
    return () => {
      window.clearTimeout(timer);
      cancelMorph?.();
    };
  }, [hasSessionPlayer, hideBottomDock, pathname, current?.id, captureMorphSurface, consumeMorphSource]);

  useEffect(() => {
    if (!hasSessionPlayer || hideBottomDock) return;
    const sync = () => captureMorphSurface("mini", miniBarRef.current, miniCoverRef.current);
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [hasSessionPlayer, hideBottomDock, captureMorphSurface]);

  if (!hasSessionPlayer) return null;

  return (
    <>
      {!hideBottomDock && (
        <div className="player-dock">
        <div
          ref={miniBarRef}
          className={`player-bar ${fullScreenOpen ? "is-morphed" : ""}`}
          role="region"
          aria-label="Pemutar Musik"
        >
          <DynamicCover track={current} isPlaying={isPlaying} mode="ambient" />
          <div className="player-transport">
            <button
              className={`transport-btn hidden sm:grid ${shuffle ? "is-active" : ""}`}
              onClick={toggleShuffle}
              disabled={!current}
              aria-label={shuffle ? "Shuffle aktif" : "Shuffle mati"}
              aria-pressed={shuffle}
              title={shuffle ? "Shuffle: Aktif" : "Shuffle: Mati"}
            >
              <Shuffle size={15} />
            </button>
            <button
              className="transport-btn"
              onClick={previous}
              disabled={!current}
              aria-label="Sebelumnya"
            >
              <SkipBack size={18} fill="currentColor" />
            </button>
            <button
              className="play-button"
              onClick={toggle}
              disabled={!current}
              aria-label={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? (
                <Pause size={16} fill="currentColor" />
              ) : (
                <Play size={16} fill="currentColor" />
              )}
            </button>
            <button
              className="transport-btn"
              onClick={next}
              disabled={!current}
              aria-label="Berikutnya"
            >
              <SkipForward size={18} fill="currentColor" />
            </button>
            <button
              className={`transport-btn hidden sm:grid ${repeatMode !== "off" ? "is-active" : ""}`}
              onClick={cycleRepeat}
              disabled={!current}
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
              {repeatMode === "one" ? <Repeat1 size={15} /> : <Repeat size={15} />}
            </button>
          </div>

          <div className="player-lcd">
            <button
              type="button"
              className="lcd-art lcd-art-btn"
              disabled={!current}
              onClick={() => current && setFullScreenOpen(true)}
              aria-label="Perbesar player & lihat lirik"
              title="Perbesar player & lihat lirik"
            >
              <DynamicCover
                ref={miniCoverRef}
                track={current}
                isPlaying={isPlaying}
                mode="mini"
                showExpandBadge={Boolean(current)}
              />
            </button>
            <div className="lcd-meta">
              <button
                type="button"
                disabled={!current}
                onClick={() => current && setFullScreenOpen(true)}
                className="truncate text-left lcd-title hover:underline"
              >
                {current ? current.title : `Party ${party?.code}`}
              </button>
              <div className="truncate lcd-artist">
                {current ? (
                  (() => {
                    const href = getArtistHref(current.artist);
                    return href ? (
                      <Link href={href} className="hover:underline" title={`Lihat profil ${current.artist}`}>
                        {current.artist}
                      </Link>
                    ) : (
                      current.artist
                    );
                  })()
                ) : (
                  "Belum ada lagu diputar"
                )}
              </div>
            </div>
            <div className="lcd-scrubber">
              <span className="lcd-time">{formatDuration(currentTime)}</span>
              {(() => {
                const maxDur = Math.max(duration || current?.durationSeconds || 1, 1);
                const val = Math.min(currentTime, duration || current?.durationSeconds || 0);
                const pct = Math.max(0, Math.min(100, (val / maxDur) * 100));
                return (
                  <input
                    aria-label="Posisi lagu"
                    type="range"
                    min={0}
                    max={maxDur}
                    step={0.1}
                    value={val}
                    onChange={(e) => seek(Number(e.target.value))}
                    disabled={!current}
                    style={{ "--scrubber-pct": `${pct}%` } as CSSProperties}
                  />
                );
              })()}
              <span className="lcd-time lcd-time-end">
                {formatDuration(duration || current?.durationSeconds || 0)}
              </span>
            </div>
          </div>

          <div className="player-volume">
            {party && (
              <Link href="/party" className="status-pill" title="Buka ruang Listen Together">
                <Radio size={12} className="mr-1" />
                {partyConnected ? `Party ${party.code}` : `Sync ${party.code}`}
              </Link>
            )}
            <button
              className={`transport-btn ${radioAutoplay ? "is-active" : ""}`}
              disabled={!current}
              onClick={toggleRadioAutoplay}
              aria-label={radioAutoplay ? "Radio Autoplay aktif" : "Radio Autoplay mati"}
              aria-pressed={radioAutoplay}
              title={
                radioLoading
                  ? "Memuat lagu radio berikutnya..."
                  : radioAutoplay
                    ? "Radio Autoplay YT Music: Aktif"
                    : "Radio Autoplay YT Music: Mati"
              }
            >
              <Radio size={15} className={radioLoading ? "animate-pulse" : undefined} />
            </button>
            <button
              className="transport-btn"
              disabled={!current}
              onClick={() => setFullScreenOpen(true)}
              aria-label="Lirik & Layar Penuh"
              title="Buka player & lirik"
            >
              <Mic2 size={16} />
            </button>
            <button
              className="transport-btn"
              disabled={!current}
              onClick={() => setFullScreenOpen(true)}
              aria-label="Perbesar player"
              title="Perbesar player"
            >
              <Maximize2 size={15} />
            </button>
            <div className="hidden md:flex items-center gap-1.5 pl-1">
              <Volume2 size={15} />
              <input
                aria-label="Volume"
                type="range"
                min={0}
                max={1}
                step={0.02}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="lcd-volume-range"
                style={{ "--scrubber-pct": `${Math.round(volume * 100)}%` } as CSSProperties}
              />
            </div>
          </div>
        </div>
        </div>
      )}
      <FullScreenPlayer miniBarRef={miniBarRef} miniCoverRef={miniCoverRef} />
    </>
  );
}

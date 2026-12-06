"use client";

import { forwardRef, useState } from "react";
import { Disc3, Maximize2 } from "lucide-react";
import type { Track } from "@/components/player-provider";

type DynamicCoverProps = {
  track: Track | null;
  isPlaying: boolean;
  mode: "mini" | "fullscreen" | "ambient";
  className?: string;
  showExpandBadge?: boolean;
};

export const DynamicCover = forwardRef<HTMLDivElement, DynamicCoverProps>(
  function DynamicCover({ track, isPlaying, mode, className = "", showExpandBadge = false }, ref) {
    const [failedForId, setFailedForId] = useState("");

    const trackId = track?.id ?? "";
    const videoId = track?.youtubeVideoId || (trackId.startsWith("yt:") ? trackId.slice(3) : "");
    const rawCoverSrc = track
      ? track.thumbnailUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "")
      : "";
    const coverSrc = trackId && failedForId === trackId ? "" : rawCoverSrc;

    if (mode === "ambient") {
      if (!coverSrc) return null;
      return (
        <div ref={ref} className={`player-bar-ambient ${className}`} aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={`ambient-${coverSrc}`}
            src={coverSrc}
            alt=""
            onError={() => {
              if (trackId) setFailedForId(trackId);
            }}
          />
        </div>
      );
    }

    return (
      <div
        ref={ref}
        className={`dynamic-cover ${mode === "fullscreen" ? "is-fullscreen" : "is-mini"} ${
          isPlaying ? "is-playing" : "is-paused"
        } ${className}`}
      >
        <div className="dynamic-cover-inner">
          {coverSrc ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={`glow-${coverSrc}`}
                src={coverSrc}
                alt=""
                aria-hidden="true"
                className="dynamic-cover-glow"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                key={`img-${coverSrc}`}
                src={coverSrc}
                alt={mode === "fullscreen" ? track?.title || "" : ""}
                className="dynamic-cover-img"
                onError={() => {
                  if (trackId) setFailedForId(trackId);
                }}
              />
            </>
          ) : (
            <div className="dynamic-cover-fallback" aria-hidden="true">
              <Disc3 size={mode === "fullscreen" ? 64 : 16} strokeWidth={1.5} />
            </div>
          )}

          {showExpandBadge && (
            <span className="lcd-expand-badge" aria-hidden="true">
              <Maximize2 size={13} />
            </span>
          )}
        </div>
      </div>
    );
  },
);

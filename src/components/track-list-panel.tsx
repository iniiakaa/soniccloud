"use client";

import Link from "next/link";
import { Disc3, Music2, Play } from "lucide-react";
import { usePlayer, type Track } from "@/components/player-provider";
import { formatDuration, getArtistHref } from "@/lib/format";

export function TrackListPanel({
  tracks,
  empty,
}: {
  tracks: Track[];
  empty: string;
}) {
  const { playQueue } = usePlayer();

  if (!tracks.length) {
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <Music2 size={28} strokeWidth={1.6} />
        </div>
        <h3>Belum ada lagu</h3>
        <p>{empty}</p>
      </div>
    );
  }

  return (
    <div className="panel">
      {tracks.map((track, idx) => {
        const videoId = track.youtubeVideoId || (track.id.startsWith("yt:") ? track.id.slice(3) : "");
        const thumb =
          track.thumbnailUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "");
        const genreLabel = typeof track.genre === "string" ? track.genre : track.genre?.name;

        return (
          <div className="data-row" key={`${track.id}-${idx}`}>
            <div className="song-row-main">
              {thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumb} alt="" className="mini-cover object-cover" />
              ) : (
                <div className="mini-cover">
                  <Disc3 size={16} strokeWidth={1.6} />
                </div>
              )}
              <div className="min-w-0">
                <b className="block truncate">{track.title}</b>
                <span className="text-xs text-muted block truncate">
                  {(() => {
                    const href = getArtistHref(track.artist);
                    return href ? (
                      <Link href={href} className="hover:text-[var(--key-color)] hover:underline">
                        {track.artist}
                      </Link>
                    ) : (
                      track.artist
                    );
                  })()}
                  {genreLabel ? ` · ${genreLabel}` : ""}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {track.durationSeconds > 0 && (
                <span className="text-xs font-medium tabular-nums text-muted">
                  {formatDuration(track.durationSeconds)}
                </span>
              )}
              <button
                type="button"
                className="small-action text-[var(--key-color)]"
                aria-label={`Putar ${track.title}`}
                onClick={() => playQueue(tracks, idx)}
              >
                <Play size={13} fill="currentColor" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

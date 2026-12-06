import type { CSSProperties } from "react";
import { Music2 } from "lucide-react";
import { SongCard, type CardSong } from "@/components/song-card";

export function SongGrid({
  songs,
  empty = "Belum ada lagu yang tersedia.",
}: {
  songs: CardSong[];
  empty?: string;
}) {
  if (!songs.length) {
    return (
      <div className="empty-state">
        <div className="empty-icon">
          <Music2 size={28} strokeWidth={1.6} />
        </div>
        <h3>Belum ada musik</h3>
        <p>{empty}</p>
      </div>
    );
  }
  return (
    <div className="song-grid">
      {songs.map((song, idx) => (
        <div
          key={song.id}
          className="search-result-row"
          style={{ "--row-index": Math.min(idx, 12) } as CSSProperties}
        >
          <SongCard song={song} />
        </div>
      ))}
    </div>
  );
}

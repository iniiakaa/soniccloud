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
        <div className="empty-icon">♫</div>
        <h3>Belum ada musik</h3>
        <p>{empty}</p>
      </div>
    );
  }
  return (
    <div className="song-grid">
      {songs.map((song) => (
        <SongCard key={song.id} song={song} />
      ))}
    </div>
  );
}

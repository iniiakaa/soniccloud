import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { TrackListPanel } from "@/components/track-list-panel";
import { SongGrid } from "@/components/song-grid";

type HistoryRow = {
  id: string;
  song: {
    id: string;
    title: string;
    artist: string;
    durationSeconds: number;
    status: string;
    sourceType?: string;
    youtubeVideoId?: string | null;
    thumbnailUrl?: string | null;
    genre: string;
  };
};

type LikedSongItem = {
  id: string;
  title: string;
  artist: string;
  album?: string | null;
  durationSeconds: number;
  genre: string;
  sourceType?: string;
  youtubeVideoId?: string | null;
  thumbnailUrl?: string | null;
  isFavorite?: boolean;
};

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const [res, likedRes] = await Promise.all([
    fetchGoApi<HistoryRow[]>("/api/history"),
    fetchGoApi<{ connected: boolean; songs: LikedSongItem[] }>("/api/google/youtube/liked"),
  ]);
  const rows = res.data ?? [];
  const ytConnected = Boolean(likedRes.data?.connected);
  const ytLikedSongs = likedRes.data?.songs ?? [];

  const seen = new Set<string>();
  const songs = rows
    .filter((row) => {
      if (row.song.status !== "PUBLISHED" || seen.has(row.song.id)) return false;
      seen.add(row.song.id);
      return true;
    })
    .map((row) => ({
      id: row.song.id,
      title: row.song.title,
      artist: row.song.artist,
      durationSeconds: row.song.durationSeconds,
      sourceType: row.song.sourceType,
      youtubeVideoId: row.song.youtubeVideoId,
      thumbnailUrl: row.song.thumbnailUrl,
      genre: row.song.genre,
    }));

  return (
    <>
      <h1 className="page-title">Terakhir Diputar</h1>
      <p className="page-subtitle">
        Riwayat lagu yang tersimpan di akunmu beserta lagu yang kamu sukai di akun Google / YouTube.
      </p>
      <TrackListPanel tracks={songs} empty="Belum ada riwayat pemutaran di SonicCloud." />

      <div className="section-heading">
        <div>
          <h2>Disukai di Akun YouTube / Google</h2>
          <p>
            {ytConnected
              ? `${ytLikedSongs.length} lagu yang disukai di akun Google milikmu`
              : "Hubungkan akun Google untuk melihat lagu yang disukai di YouTube"}
          </p>
        </div>
      </div>
      {ytConnected ? (
        <SongGrid
          songs={ytLikedSongs}
          empty="Belum ada video musik yang disukai di akun YouTube ini."
        />
      ) : (
        <div className="panel flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted">
            Masuk dengan akun Google untuk mengakses daftar lagu yang pernah kamu sukai di YouTube.
          </p>
          <a href="/api/auth/google" className="button button-primary button-small">
            Hubungkan Akun Google
          </a>
        </div>
      )}
    </>
  );
}

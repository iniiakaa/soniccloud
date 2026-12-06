import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { TrackListPanel } from "@/components/track-list-panel";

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

export const dynamic = "force-dynamic";

export default async function HistoryPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const res = await fetchGoApi<HistoryRow[]>("/api/history");
  const rows = res.data ?? [];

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
      <p className="page-subtitle">Riwayat lagu YouTube Music yang terakhir kamu dengarkan.</p>
      <TrackListPanel tracks={songs} empty="Belum ada riwayat pemutaran." />
    </>
  );
}

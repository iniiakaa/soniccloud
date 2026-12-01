import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { SongGrid } from "@/components/song-grid";

type FavoriteSong = {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  durationSeconds: number;
  genre: string;
  isFavorite: boolean;
};

export const dynamic = "force-dynamic";

export default async function FavoritesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const res = await fetchGoApi<FavoriteSong[]>("/api/favorites");
  const songs = res.data ?? [];

  return (
    <>
      <h1 className="page-title">Lagu favorit</h1>
      <p className="page-subtitle">Semua lagu yang kamu simpan.</p>
      <SongGrid songs={songs} empty="Kamu belum menyimpan lagu favorit." />
    </>
  );
}

import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { MySongsManager } from "@/components/my-songs-manager";

type MySong = {
  id: string;
  title: string;
  artist: string;
  status: string;
  createdAt: string;
  rejectionReason: string | null;
};

export const dynamic = "force-dynamic";

export default async function MyMusicPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const res = await fetchGoApi<MySong[]>("/api/songs/mine");
  const songs = res.data ?? [];

  return (
    <>
      <h1 className="page-title">Musik saya</h1>
      <p className="page-subtitle">Kelola unggahan musik dan status moderasinya.</p>
      <div className="panel">
        <MySongsManager songs={songs} />
      </div>
    </>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { AdminSongActions } from "@/components/admin-song-actions";
import { formatBytes, formatDate } from "@/lib/format";

type AdminOverview = {
  totalSongs: number;
  totalUsers: number;
  totalStorageBytes: number;
  pending: {
    id: string;
    title: string;
    artist: string;
    genre: string;
    ownerName: string;
    ownerEmail: string;
    createdAt: string;
  }[];
};

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ADMIN") redirect("/");

  const res = await fetchGoApi<AdminOverview>("/api/admin/overview");
  const overview = res.data ?? {
    totalSongs: 0,
    totalUsers: 0,
    totalStorageBytes: 0,
    pending: [],
  };

  return (
    <>
      <h1 className="page-title">Dashboard administrator</h1>
      <p className="page-subtitle">Kelola unggahan dan moderasi musik SonicCloud.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 mb-7">
        <div className="panel">
          <p className="text-xs text-muted">Total lagu</p>
          <b className="text-2xl">{overview.totalSongs}</b>
        </div>
        <div className="panel">
          <p className="text-xs text-muted">Total pengguna</p>
          <b className="text-2xl">{overview.totalUsers}</b>
        </div>
        <div className="panel">
          <p className="text-xs text-muted">Total ukuran audio</p>
          <b className="text-2xl">{formatBytes(overview.totalStorageBytes)}</b>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mb-5">
        <Link href="/admin/genres" className="button button-outline">
          Kelola genre
        </Link>
        <Link href="/admin/users" className="button button-outline">
          Kelola pengguna
        </Link>
      </div>
      <div className="panel">
        <div className="flex items-center justify-between mb-4">
          <h2 className="panel-title mb-0">Menunggu moderasi</h2>
          <span className="status-pill">{overview.pending.length} pending</span>
        </div>
        {overview.pending.length ? (
          overview.pending.map((song) => (
            <div className="admin-song" key={song.id}>
              <div className="mini-cover">♫</div>
              <div className="min-w-0">
                <b className="block truncate">{song.title}</b>
                <p className="text-xs text-muted truncate">
                  {song.artist} · {song.genre}
                </p>
                <p className="text-xs text-muted">
                  Pengunggah: {song.ownerName} · {formatDate(song.createdAt)}
                </p>
              </div>
              <AdminSongActions songId={song.id} />
            </div>
          ))
        ) : (
          <p className="muted-note">Tidak ada lagu yang menunggu moderasi.</p>
        )}
      </div>
    </>
  );
}

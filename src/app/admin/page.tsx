import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";

type AdminOverview = {
  totalUsers: number;
  totalPlaylists: number;
};

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.role !== "ADMIN") redirect("/");

  const res = await fetchGoApi<AdminOverview>("/api/admin/overview");
  const overview = res.data ?? {
    totalUsers: 0,
    totalPlaylists: 0,
  };

  return (
    <>
      <h1 className="page-title">Dashboard administrator</h1>
      <p className="page-subtitle">
        Kelola akun pengguna SonicCloud. Katalog lagu dan genre tersinkron otomatis dari Google YouTube Music.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 mb-7">
        <div className="panel">
          <p className="text-xs text-muted">Total pengguna</p>
          <b className="text-2xl">{overview.totalUsers}</b>
        </div>
        <div className="panel">
          <p className="text-xs text-muted">Total playlist</p>
          <b className="text-2xl">{overview.totalPlaylists}</b>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mb-5">
        <Link href="/admin/users" className="button button-primary">
          Kelola pengguna
        </Link>
      </div>
    </>
  );
}

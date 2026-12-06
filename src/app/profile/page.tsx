import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { ProfileEditor } from "@/components/profile-editor";
import { formatDate } from "@/lib/format";

type ProfileResponse = {
  user: {
    id: string;
    email: string;
    displayName: string;
    role: string;
    isActive: boolean;
    createdAt: string;
  };
  stats: {
    playlists: number;
    favorites: number;
  };
};

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const sessionUser = await getSessionUser();
  if (!sessionUser) redirect("/login");

  const res = await fetchGoApi<ProfileResponse>("/api/profile");
  if (!res.ok || !res.data?.user) redirect("/login");

  const { user, stats } = res.data;

  return (
    <>
      <h1 className="page-title">Profil &amp; Koleksi</h1>
      <p className="page-subtitle">Informasi akun dan ringkasan aktivitas SonicCloud.</p>

      <div className="panel flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-4 min-w-0">
          <div className="avatar" style={{ width: 64, height: 64, fontSize: 24 }}>
            {user.displayName.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="eyebrow mb-0.5">
              {user.role === "ADMIN" ? "ADMIN TERVERIFIKASI" : "PENDENGAR SONICCLOUD"}
            </div>
            <h2 className="text-2xl font-bold truncate">{user.displayName}</h2>
            <p className="text-xs text-muted truncate">
              {user.email} · Bergabung {formatDate(user.createdAt)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-7">
          <Link href="/playlists" className="text-center hover:opacity-80">
            <b className="block text-2xl font-bold tabular-nums">{stats.playlists}</b>
            <span className="text-xs text-muted">Playlist</span>
          </Link>
          <Link href="/favorites" className="text-center hover:opacity-80">
            <b className="block text-2xl font-bold tabular-nums text-[#c24423]">{stats.favorites}</b>
            <span className="text-xs text-muted">Favorit</span>
          </Link>
        </div>
      </div>

      <div className="panel">
        <h2 className="panel-title">Edit Profil &amp; Keamanan</h2>
        <ProfileEditor initialName={user.displayName} />
      </div>
    </>
  );
}

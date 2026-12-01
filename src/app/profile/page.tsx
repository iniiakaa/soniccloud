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
    songs: number;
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
      <h1 className="page-title">Profil saya</h1>
      <p className="page-subtitle">Informasi akun SonicCloud.</p>
      <div className="panel">
        <div className="flex items-center gap-4 mb-6">
          <div className="avatar" style={{ width: 58, height: 58, fontSize: 22 }}>
            {user.displayName.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <h2 className="text-lg font-bold">{user.displayName}</h2>
            <p className="text-xs text-muted">{user.email}</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="simple-table">
            <tbody>
              <tr>
                <th>Peran</th>
                <td>{user.role}</td>
              </tr>
              <tr>
                <th>Status akun</th>
                <td>{user.isActive ? "Aktif" : "Nonaktif"}</td>
              </tr>
              <tr>
                <th>Bergabung</th>
                <td>{formatDate(user.createdAt)}</td>
              </tr>
              <tr>
                <th>Lagu diunggah</th>
                <td>{stats.songs}</td>
              </tr>
              <tr>
                <th>Playlist</th>
                <td>{stats.playlists}</td>
              </tr>
              <tr>
                <th>Favorit</th>
                <td>{stats.favorites}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="panel">
        <h2 className="panel-title">Edit Profil &amp; Keamanan</h2>
        <ProfileEditor initialName={user.displayName} />
      </div>
    </>
  );
}

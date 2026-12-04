import Link from "next/link";
import { redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { CreatePlaylistForm } from "@/components/create-playlist-form";
import { ListMusic } from "lucide-react";

type PlaylistItem = {
  id: string;
  name: string;
  isPublic: boolean;
  _count: { songs: number };
};
type FeaturedPlaylist = {
  id: string;
  name: string;
  ownerName: string;
  _count: { songs: number };
};

export const dynamic = "force-dynamic";

export default async function PlaylistsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const [res, recRes] = await Promise.all([
    fetchGoApi<PlaylistItem[]>("/api/playlists"),
    fetchGoApi<{ featuredPlaylists: FeaturedPlaylist[] }>("/api/recommendations"),
  ]);
  const playlists = res.data ?? [];
  const recommendedPlaylists = (recRes.data?.featuredPlaylists ?? []).filter(
    (rp) => !playlists.some((mine) => mine.id === rp.id),
  );

  return (
    <>
      <h1 className="page-title">Playlist saya</h1>
      <p className="page-subtitle">Susun lagu favoritmu ke dalam koleksi pribadi.</p>
      <div className="panel">
        <h2 className="panel-title">Buat playlist baru</h2>
        <CreatePlaylistForm />
      </div>
      <div className="section-heading">
        <div>
          <h2>Koleksi playlist</h2>
          <p>{playlists.length} playlist</p>
        </div>
      </div>
      {playlists.length ? (
        <div className="playlist-list">
          {playlists.map((p) => (
            <Link href={`/playlists/${p.id}`} className="playlist-tile" key={p.id}>
              <div className="playlist-art">
                <ListMusic />
              </div>
              <h3>{p.name}</h3>
              <p>
                {p._count.songs} lagu · {p.isPublic ? "Publik" : "Privat"}
              </p>
            </Link>
          ))}
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-icon">♫</div>
          <h3>Belum ada playlist</h3>
          <p>Buat playlist pertama untuk mulai mengatur musik.</p>
        </div>
      )}

      {recommendedPlaylists.length > 0 && (
        <>
          <div className="section-heading">
            <div>
              <h2>Rekomendasi playlist</h2>
              <p>Playlist publik pilihan yang bisa langsung kamu putar</p>
            </div>
          </div>
          <div className="playlist-list">
            {recommendedPlaylists.map((p) => (
              <Link href={`/playlists/${p.id}`} className="playlist-tile" key={p.id}>
                <div className="playlist-art">
                  <ListMusic />
                </div>
                <h3>{p.name}</h3>
                <p>
                  {p._count.songs} lagu · oleh {p.ownerName}
                </p>
              </Link>
            ))}
          </div>
        </>
      )}
    </>
  );
}

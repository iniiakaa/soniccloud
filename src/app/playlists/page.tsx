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
type GooglePlaylistItem = {
  id: string;
  title: string;
  description: string;
  itemCount: number;
  thumbnailUrl: string;
};

export const dynamic = "force-dynamic";

export default async function PlaylistsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const [res, recRes, ytRes] = await Promise.all([
    fetchGoApi<PlaylistItem[]>("/api/playlists"),
    fetchGoApi<{ featuredPlaylists: FeaturedPlaylist[] }>("/api/recommendations"),
    fetchGoApi<{ connected: boolean; playlists: GooglePlaylistItem[] }>("/api/google/youtube/playlists"),
  ]);
  const playlists = res.data ?? [];
  const recommendedPlaylists = (recRes.data?.featuredPlaylists ?? []).filter(
    (rp) => !playlists.some((mine) => mine.id === rp.id),
  );
  const ytConnected = Boolean(ytRes.data?.connected);
  const ytPlaylists = ytRes.data?.playlists ?? [];

  return (
    <>
      <h1 className="page-title">Playlist saya</h1>
      <p className="page-subtitle">Susun koleksi SonicCloud dan akses playlist dari akun Google / YouTube-mu.</p>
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

      <div className="section-heading">
        <div>
          <h2>Playlist Akun Google / YouTube</h2>
          <p>
            {ytConnected
              ? `${ytPlaylists.length} playlist dari akun Google yang terhubung`
              : "Hubungkan akun Google untuk menampilkan playlist YouTube milikmu"}
          </p>
        </div>
      </div>
      {ytConnected ? (
        ytPlaylists.length > 0 ? (
          <div className="playlist-list">
            {ytPlaylists.map((p) => (
              <Link href={`/playlists/yt/${encodeURIComponent(p.id)}`} className="playlist-tile" key={p.id}>
                <div className="playlist-art overflow-hidden">
                  {p.thumbnailUrl ? (
                    <img
                      src={p.thumbnailUrl}
                      alt={p.title}
                      className="h-full w-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <ListMusic />
                  )}
                </div>
                <h3>{p.title}</h3>
                <p>{p.itemCount} lagu · YouTube</p>
              </Link>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-icon">♫</div>
            <h3>Belum ada playlist YouTube</h3>
            <p>Akun Google ini belum memiliki playlist di YouTube Music.</p>
          </div>
        )
      ) : (
        <div className="panel flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted">
            Masuk atau hubungkan akun Google agar playlist YouTube kamu otomatis tampil di sini.
          </p>
          <a href="/api/auth/google" className="button button-primary button-small">
            Hubungkan Akun Google
          </a>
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

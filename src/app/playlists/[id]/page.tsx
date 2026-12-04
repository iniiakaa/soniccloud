import { notFound, redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { SongGrid } from "@/components/song-grid";
import { DeletePlaylistButton } from "@/components/delete-playlist-button";

type PlaylistDetail = {
  playlist: { id: string; userId: string; name: string; description: string | null; isPublic: boolean };
  songs: {
    id: string;
    title: string;
    artist: string;
    album: string | null;
    durationSeconds: number;
    genre: string;
    sourceType?: string;
    youtubeVideoId?: string | null;
    thumbnailUrl?: string | null;
  }[];
};

export const dynamic = "force-dynamic";

export default async function PlaylistDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const res = await fetchGoApi<PlaylistDetail>(`/api/playlists/${id}`);
  if (!res.ok || !res.data?.playlist) notFound();

  const { playlist, songs } = res.data;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title">{playlist.name}</h1>
          <p className="page-subtitle">
            {playlist.description || "Playlist SonicCloud"} · {songs.length} lagu
          </p>
        </div>
        {playlist.userId === user.id && <DeletePlaylistButton id={playlist.id} />}
      </div>
      <SongGrid
        songs={songs}
        empty="Tambahkan lagu dari katalog menggunakan tombol playlist pada kartu lagu."
      />
    </>
  );
}

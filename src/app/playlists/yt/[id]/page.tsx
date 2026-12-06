import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { fetchGoApi, getSessionUser } from "@/lib/go-api";
import { SongGrid } from "@/components/song-grid";
import { ArrowLeft } from "lucide-react";

type YouTubePlaylistDetail = {
  playlist: {
    id: string;
    title: string;
    description: string;
    itemCount: number;
    thumbnailUrl: string;
  };
  songs: {
    id: string;
    title: string;
    artist: string;
    album?: string | null;
    durationSeconds: number;
    genre: string;
    sourceType?: string;
    youtubeVideoId?: string | null;
    thumbnailUrl?: string | null;
    isFavorite?: boolean;
  }[];
};

export const dynamic = "force-dynamic";

export default async function YouTubePlaylistDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const res = await fetchGoApi<YouTubePlaylistDetail>(
    `/api/google/youtube/playlists/${encodeURIComponent(id)}`,
  );
  if (!res.ok || !res.data?.playlist) {
    if (res.status === 401 || res.status === 403) {
      return (
        <div className="panel flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="page-title">Hubungkan Akun Google</h1>
            <p className="page-subtitle">
              Kamu perlu menghubungkan akun Google untuk membuka playlist YouTube ini.
            </p>
          </div>
          <a href="/api/auth/google" className="button button-primary button-small">
            Hubungkan Akun Google
          </a>
        </div>
      );
    }
    notFound();
  }

  const { playlist, songs } = res.data;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/playlists" className="inline-flex items-center gap-1.5 text-xs text-muted hover:underline mb-2">
            <ArrowLeft size={14} /> Kembali ke Playlist
          </Link>
          <h1 className="page-title">{playlist.title}</h1>
          <p className="page-subtitle">
            {playlist.description || "Playlist dari Akun Google / YouTube"} · {songs.length} lagu
          </p>
        </div>
      </div>
      <SongGrid
        songs={songs}
        empty="Playlist YouTube ini belum memiliki lagu yang dapat diputar."
      />
    </>
  );
}

import Link from "next/link";
import { Music2 } from "lucide-react";
import { SongGrid } from "@/components/song-grid";
import { YouTubeSearch } from "@/components/youtube-search";
import { fetchGoApi } from "@/lib/go-api";

type SongItem = {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  durationSeconds: number;
  genre: string;
  sourceType?: string;
  youtubeVideoId?: string | null;
  thumbnailUrl?: string | null;
  isFavorite?: boolean;
};
type GenreItem = { id: string; name: string };

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<{ q?: string; genreId?: string; genre?: string }> };

export default async function SearchPage({ searchParams }: Props) {
  const params = await searchParams;
  const q = params.q?.trim() || "";
  const genreId = params.genreId || "";
  const genreName = params.genre?.trim() || "";

  const qs = new URLSearchParams({ limit: "20" });
  if (q) qs.set("q", q);
  if (genreId) qs.set("genreId", genreId);
  if (genreName) qs.set("genre", genreName);

  const [songsRes, genresRes] = await Promise.all([
    fetchGoApi<SongItem[]>(`/api/songs?${qs.toString()}`),
    fetchGoApi<GenreItem[]>("/api/genres"),
  ]);
  const songs = songsRes.data ?? [];
  const genres = genresRes.data ?? [];

  const activeGenreLabel =
    genreName || genres.find((g) => g.id === genreId)?.name || "";

  return (
    <>
      <h1 className="page-title">Cari musik</h1>
      <p className="page-subtitle">
        Temukan lagu dan genre langsung dari Google YouTube Music.
      </p>
      <YouTubeSearch initialQuery={q} />

      <div className="section-heading">
        <div>
          <h2>Genre &amp; Suasana Google</h2>
          <p>Pilih kategori langsung dari YouTube Music</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mb-6">
        <Link
          href="/search"
          className={`button button-small ${!genreId && !genreName ? "button-primary" : "button-outline"}`}
        >
          Semua / Trending
        </Link>
        {genres.slice(0, 24).map((genre) => {
          const isSelected = genreId === genre.id || genreName === genre.name;
          return (
            <Link
              key={genre.id}
              href={`/search?genreId=${encodeURIComponent(genre.id)}&genre=${encodeURIComponent(genre.name)}`}
              className={`button button-small ${isSelected ? "button-primary" : "button-outline"}`}
            >
              <Music2 size={13} />
              {genre.name}
            </Link>
          );
        })}
      </div>

      <div className="section-heading">
        <div>
          <h2>
            {q
              ? `Hasil "${q}"`
              : activeGenreLabel
                ? `Genre: ${activeGenreLabel}`
                : "Trending di YouTube Music"}
          </h2>
          <p>{songs.length} lagu tersedia</p>
        </div>
      </div>
      <SongGrid
        songs={songs}
        empty="Tidak ada lagu yang ditemukan dari YouTube Music saat ini."
      />
    </>
  );
}

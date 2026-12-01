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
};
type GenreItem = { id: string; name: string };

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<{ q?: string; genreId?: string }> };

export default async function SearchPage({ searchParams }: Props) {
  const params = await searchParams;
  const q = params.q?.trim() || "";
  const genreId = params.genreId || "";

  const qs = new URLSearchParams();
  if (q) qs.set("q", q);
  if (genreId) qs.set("genreId", genreId);
  const querySuffix = qs.toString() ? `?${qs.toString()}` : "";

  const [songsRes, genresRes] = await Promise.all([
    fetchGoApi<SongItem[]>(`/api/songs${querySuffix}`),
    fetchGoApi<GenreItem[]>("/api/genres"),
  ]);
  const songs = songsRes.data ?? [];
  const genres = genresRes.data ?? [];

  return (
    <>
      <h1 className="page-title">Cari musik</h1>
      <p className="page-subtitle">
        Temukan lagu dari katalog SonicCloud atau langsung putar &amp; simpan dari YouTube.
      </p>
      <YouTubeSearch initialQuery={q} showImport />
      <form className="panel flex flex-wrap gap-3" action="/search">
        <input
          name="q"
          defaultValue={q}
          placeholder="Cari di katalog SonicCloud (judul, artis, album)..."
          className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-[#1c1c1e] px-4 py-3 text-sm outline-none"
        />
        <select
          name="genreId"
          defaultValue={genreId}
          className="rounded-lg border border-white/10 bg-[#1c1c1e] px-3 py-3 text-sm"
        >
          <option value="">Semua genre</option>
          {genres.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <button className="button button-primary">Cari Katalog</button>
      </form>
      <div className="section-heading">
        <div>
          <h2>Katalog SonicCloud</h2>
          <p>{songs.length} lagu ditemukan</p>
        </div>
      </div>
      <SongGrid songs={songs} empty="Tidak ada lagu di katalog yang sesuai dengan pencarian." />
    </>
  );
}

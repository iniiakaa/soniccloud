import Link from "next/link";
import { SongGrid } from "@/components/song-grid";
import { fetchGoApi } from "@/lib/go-api";
import { Music2, Radio, Search } from "lucide-react";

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

export default async function HomePage() {
  const [songsRes, genresRes] = await Promise.all([
    fetchGoApi<SongItem[]>("/api/songs?limit=12"),
    fetchGoApi<GenreItem[]>("/api/genres"),
  ]);
  const songs = songsRes.data ?? [];
  const genres = genresRes.data ?? [];

  return (
    <>
      <section className="hero">
        <div className="hero-content">
          <div className="hero-kicker">LISTEN NOW</div>
          <h1>
            Musik &amp; Listen Together
            <br />
            dalam satu ruang.
          </h1>
          <p>
            Putar koleksi lagu cloud dan YouTube Music secara langsung, susun playlist, dan
            dengarkan serempak bersama teman lewat Party Sync.
          </p>
          <div className="flex flex-wrap gap-3 mt-5">
            <Link href="/search" className="button button-primary">
              <Search size={15} /> Jelajahi &amp; Cari Lagu
            </Link>
            <Link href="/party" className="button button-outline">
              <Radio size={15} /> Listen Together
            </Link>
          </div>
        </div>
        <div className="relative z-10 hidden md:block">
          <div
            className="grid place-items-center rounded-2xl border border-white/10 bg-white/5 shadow-2xl"
            style={{ width: 124, height: 124, fontSize: 54 }}
          >
            ♫
          </div>
        </div>
      </section>

      <div className="section-heading">
        <div>
          <h2>Rilisan terbaru</h2>
          <p>{songs.length} lagu terbaru di katalog SonicCloud</p>
        </div>
        <Link href="/search" className="text-xs font-semibold text-[#fa586a] hover:underline">
          Lihat semua →
        </Link>
      </div>
      <SongGrid
        songs={songs}
        empty="Belum ada lagu di katalog. Cari lagu dari YouTube Music atau unggah MP3 lewat menu Upload Musik."
      />

      <div className="section-heading">
        <div>
          <h2>Jelajahi genre</h2>
          <p>Pilih kategori musik favoritmu</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {genres.map((genre) => (
          <Link
            key={genre.id}
            href={`/search?genreId=${genre.id}`}
            className="button button-outline button-small"
          >
            <Music2 size={13} />
            {genre.name}
          </Link>
        ))}
      </div>
    </>
  );
}

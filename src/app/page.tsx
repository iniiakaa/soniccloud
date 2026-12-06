import { Suspense } from "react";
import Link from "next/link";
import { SongGrid } from "@/components/song-grid";
import { fetchGoApi } from "@/lib/go-api";
import { AudioLines, Disc3, ListMusic, Music2, Search, Sparkles, TrendingUp } from "lucide-react";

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
type FeaturedPlaylist = {
  id: string;
  name: string;
  description: string | null;
  ownerName: string;
  _count: { songs: number };
};
type RecommendationsResponse = {
  forYouSongs: SongItem[];
  trendingSongs: SongItem[];
  featuredPlaylists: FeaturedPlaylist[];
};
type GenreItem = { id: string; name: string };

export const dynamic = "force-dynamic";

function HomeCatalogSkeleton() {
  return (
    <div className="animate-pulse mt-6">
      <div className="mb-4 h-5 w-48 rounded-lg bg-[var(--neu-surface-inset)]" />
      <div className="song-grid">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="song-card">
            <div className="aspect-square w-full rounded-xl bg-[var(--neu-surface-inset)]" />
            <div className="mt-3 h-3.5 w-3/4 rounded bg-[var(--neu-surface-inset)]" />
            <div className="mt-1.5 h-3 w-1/2 rounded bg-[var(--neu-surface-inset)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

async function HomeCatalogContent() {
  const [songsRes, genresRes, recRes] = await Promise.all([
    fetchGoApi<SongItem[]>("/api/songs?limit=12"),
    fetchGoApi<GenreItem[]>("/api/genres"),
    fetchGoApi<RecommendationsResponse>("/api/recommendations"),
  ]);
  const songs = songsRes.data ?? [];
  const genres = genresRes.data ?? [];
  const forYouSongs = recRes.data?.forYouSongs ?? [];
  const trendingSongs = recRes.data?.trendingSongs ?? [];
  const featuredPlaylists = recRes.data?.featuredPlaylists ?? [];

  return (
    <>
      <div className="section-heading">
        <div>
          <h2>Trending YouTube Music</h2>
          <p>{songs.length} lagu populer langsung dari Google</p>
        </div>
        <Link href="/search" className="text-xs font-semibold text-[var(--key-color)] hover:underline">
          Lihat semua →
        </Link>
      </div>
      <SongGrid
        songs={songs}
        empty="Belum ada lagu di katalog. Cari lagu dari YouTube Music untuk mulai memutar."
      />

      {forYouSongs.length > 0 && (
        <>
          <div className="section-heading">
            <div>
              <h2 className="flex items-center gap-2">
                <Sparkles size={18} className="text-[var(--key-color)]" />
                Rekomendasi untukmu
              </h2>
              <p>Dipilih berdasarkan riwayat putar dan genre favoritmu</p>
            </div>
          </div>
          <SongGrid songs={forYouSongs} />
        </>
      )}

      {trendingSongs.length > 0 && (
        <>
          <div className="section-heading">
            <div>
              <h2 className="flex items-center gap-2">
                <TrendingUp size={18} className="text-[var(--key-color)]" />
                Sedang populer
              </h2>
              <p>Lagu yang paling sering diputar dan disukai</p>
            </div>
          </div>
          <SongGrid songs={trendingSongs} />
        </>
      )}

      {featuredPlaylists.length > 0 && (
        <>
          <div className="section-heading">
            <div>
              <h2>Rekomendasi playlist</h2>
              <p>Playlist publik pilihan untuk menemani harimu</p>
            </div>
            <Link href="/playlists" className="text-xs font-semibold text-[var(--key-color)] hover:underline">
              Lihat playlist →
            </Link>
          </div>
          <div className="playlist-list">
            {featuredPlaylists.map((p) => (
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

      <div className="section-heading">
        <div>
          <h2>Jelajahi genre &amp; suasana</h2>
          <p>Kategori langsung dari Google YouTube Music</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {genres.slice(0, 24).map((genre) => (
          <Link
            key={genre.id}
            href={`/search?genreId=${encodeURIComponent(genre.id)}&genre=${encodeURIComponent(genre.name)}`}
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

export default function HomePage() {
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
              <Search size={15} strokeWidth={2} /> Jelajahi &amp; Cari Lagu
            </Link>
            <Link href="/party" className="button button-outline">
              <AudioLines size={15} strokeWidth={2} /> Listen Together
            </Link>
          </div>
        </div>
        <div className="relative z-10 hidden md:block">
          <div
            className="grid place-items-center rounded-2xl border border-[var(--divider)] bg-[var(--neu-surface-inset)] text-[var(--key-color)] shadow-inner"
            style={{ width: 118, height: 118 }}
          >
            <Disc3 size={52} strokeWidth={1.5} />
          </div>
        </div>
      </section>

      <Suspense fallback={<HomeCatalogSkeleton />}>
        <HomeCatalogContent />
      </Suspense>
    </>
  );
}

"use client";
import { useState } from "react";
import Link from "next/link";
import { Disc3, Heart, ListEnd, ListPlus, Play } from "lucide-react";
import { usePlayer } from "@/components/player-provider";
import { formatDuration, getArtistHref } from "@/lib/format";

export type CardSong = {
  id: string;
  title: string;
  artist: string;
  album?: string | null;
  durationSeconds: number;
  genre?: { name: string } | string;
  isFavorite?: boolean;
  sourceType?: string;
  youtubeVideoId?: string | null;
  thumbnailUrl?: string | null;
};

export function SongCard({ song }: { song: CardSong }) {
  const { play, addToQueue, party } = usePlayer();
  const [favorite, setFavorite] = useState(Boolean(song.isFavorite));
  const [busy, setBusy] = useState(false);
  const [showPlaylists, setShowPlaylists] = useState(false);
  const [playlists, setPlaylists] = useState<{ id: string; name: string }[]>([]);
  const [message, setMessage] = useState("");

  const genreName = typeof song.genre === "string" ? song.genre : song.genre?.name;
  const videoId = song.youtubeVideoId || (song.id.startsWith("yt:") ? song.id.slice(3) : "");
  const coverSrc = song.thumbnailUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "");

  async function toggleFavorite() {
    setBusy(true);
    try {
      const response = await fetch(`/api/favorites/${encodeURIComponent(song.id)}`, {
        method: favorite ? "DELETE" : "POST",
        ...(favorite
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: song.title,
                artist: song.artist,
                durationSeconds: song.durationSeconds,
                thumbnailUrl: coverSrc,
                genre: genreName || "YouTube Music",
              }),
            }),
      });
      if (response.status === 401) {
        setMessage("Login untuk menyimpan favorit.");
        return;
      }
      if (!response.ok) throw new Error("Tidak dapat memperbarui favorit.");
      setFavorite(!favorite);
      setMessage(favorite ? "Dihapus dari favorit" : "Ditambahkan ke favorit");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Terjadi kesalahan.");
    } finally {
      setBusy(false);
    }
  }

  async function loadPlaylists() {
    setShowPlaylists((v) => !v);
    if (playlists.length) return;
    const response = await fetch("/api/playlists");
    if (response.status === 401) {
      setMessage("Login untuk menggunakan playlist.");
      return;
    }
    if (response.ok) setPlaylists(await response.json());
  }

  async function addToPlaylist(playlistId: string) {
    const response = await fetch(`/api/playlists/${playlistId}/songs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        songId: song.id,
        videoId,
        title: song.title,
        artist: song.artist,
        durationSeconds: song.durationSeconds,
        thumbnailUrl: coverSrc,
        genre: genreName || "YouTube Music",
      }),
    });
    setMessage(response.ok ? "Lagu ditambahkan ke playlist." : "Gagal menambahkan lagu.");
    setShowPlaylists(false);
  }

  return (
    <article className="song-card">
      <button
        className="cover-button"
        onClick={() => play(song)}
        aria-label={`Putar ${song.title}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={coverSrc}
          alt=""
          className="song-cover"
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
        <span className="cover-fallback">
          <Disc3 size={38} strokeWidth={1.4} />
        </span>
        <span className="cover-play">
          <Play size={18} fill="currentColor" strokeWidth={0} className="translate-x-[1px]" />
        </span>
      </button>
      <div className="song-card-info">
        <div className="min-w-0">
          <h3 className="truncate font-semibold">{song.title}</h3>
          {(() => {
            const href = getArtistHref(song.artist);
            return href ? (
              <Link
                href={href}
                className="block truncate text-sm text-muted hover:text-[var(--key-color)] hover:underline"
                title={`Lihat profil & rilisan ${song.artist}`}
              >
                {song.artist}
              </Link>
            ) : (
              <p className="truncate text-sm text-muted">{song.artist}</p>
            );
          })()}
        </div>
        <div className="song-meta">
          <span>
            {song.sourceType === "YOUTUBE" ? "YouTube" : genreName || "Music"}
          </span>
          <span>{formatDuration(song.durationSeconds)}</span>
        </div>
        <div className="song-actions">
          <button
            className={`small-action ${favorite ? "active" : ""}`}
            onClick={toggleFavorite}
            disabled={busy}
            title="Favorit"
          >
            <Heart size={16} fill={favorite ? "currentColor" : "none"} />
          </button>
          <button
            className="small-action"
            onClick={() => {
              addToQueue(song);
              setMessage(party ? `Ditambahkan ke antrean Party ${party.code}` : "Ditambahkan ke antrean");
            }}
            title={party ? "Tambah ke antrean Party" : "Tambah ke antrean"}
          >
            <ListEnd size={16} />
          </button>
          <div className="relative">
            <button className="small-action" onClick={loadPlaylists} title="Tambah ke playlist">
              <ListPlus size={17} />
            </button>
            {showPlaylists && (
              <div className="playlist-popover">
                {playlists.length ? (
                  playlists.map((p) => (
                    <button key={p.id} onClick={() => addToPlaylist(p.id)}>
                      {p.name}
                    </button>
                  ))
                ) : (
                  <span className="text-xs text-muted">Belum ada playlist</span>
                )}
              </div>
            )}
          </div>
        </div>
        {message && <p className="text-xs text-muted">{message}</p>}
      </div>
    </article>
  );
}

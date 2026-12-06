"use client";

import { useState } from "react";
import type { CSSProperties } from "react";
import Link from "next/link";
import { ArrowLeft, Disc3, Play, Plus, Shuffle, Users, X } from "lucide-react";
import { usePlayer } from "@/components/player-provider";
import { SongGrid } from "@/components/song-grid";
import type { CardSong } from "@/components/song-card";
import { formatDuration } from "@/lib/format";

export type ArtistRelease = {
  browseId: string;
  title: string;
  subtitle: string;
  year: string;
  type: string;
  thumbnailUrl: string;
};

export type ArtistProfileData = {
  name: string;
  browseId?: string;
  description: string;
  subscribers: string;
  avatarUrl: string;
  bannerUrl: string;
  songs: CardSong[];
  releases: ArtistRelease[];
};

type ReleaseDetail = {
  browseId: string;
  title: string;
  artist: string;
  year: string;
  thumbnailUrl: string;
  songs: CardSong[];
};

export function ArtistProfileView({ profile }: { profile: ArtistProfileData }) {
  const { playQueue, addToQueue } = usePlayer();
  const [showFullBio, setShowFullBio] = useState(false);

  const [selectedRelease, setSelectedRelease] = useState<ArtistRelease | null>(null);
  const [releaseDetail, setReleaseDetail] = useState<ReleaseDetail | null>(null);
  const [releaseLoading, setReleaseLoading] = useState(false);
  const [releaseError, setReleaseError] = useState("");
  const [releaseAnimKey, setReleaseAnimKey] = useState(0);

  function playAll(shuffleOrder = false) {
    if (!profile.songs.length) return;
    const list = shuffleOrder
      ? [...profile.songs].sort(() => Math.random() - 0.5)
      : profile.songs;
    playQueue(list, 0);
  }

  async function openRelease(rel: ArtistRelease) {
    if (selectedRelease?.browseId === rel.browseId && releaseDetail) {
      setSelectedRelease(null);
      setReleaseDetail(null);
      return;
    }
    setSelectedRelease(rel);
    setReleaseDetail(null);
    setReleaseError("");
    setReleaseLoading(true);
    try {
      const qs = new URLSearchParams({
        id: rel.browseId,
        title: rel.title,
        artist: profile.name,
      });
      const res = await fetch(`/api/youtube/release?${qs.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setReleaseError(data.error || "Gagal memuat daftar lagu rilisan.");
        return;
      }
      setReleaseDetail(data as ReleaseDetail);
      setReleaseAnimKey((k) => k + 1);
    } catch {
      setReleaseError("Tidak dapat menghubungi server YouTube Music.");
    } finally {
      setReleaseLoading(false);
    }
  }

  const bioLong = profile.description.length > 220;
  const visibleBio =
    bioLong && !showFullBio
      ? profile.description.slice(0, 220).trimEnd() + "..."
      : profile.description;

  return (
    <div className="space-y-6">
      <Link
        href="/search"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:underline"
      >
        <ArrowLeft size={14} /> Kembali ke Jelajah Musik
      </Link>

      {/* Artist Hero Profile Card */}
      <section className="panel flex flex-col md:flex-row items-start md:items-center gap-6 p-6">
        <div
          className="avatar overflow-hidden shrink-0"
          style={{ width: 108, height: 108, fontSize: 38 }}
        >
          {profile.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={profile.avatarUrl}
              alt={profile.name}
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            profile.name.slice(0, 1).toUpperCase()
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow">PROFIL ARTIS · YOUTUBE MUSIC</span>
            {profile.subscribers && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--neu-surface-inset)] px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                <Users size={11} />
                {profile.subscribers}
              </span>
            )}
          </div>

          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight truncate">
            {profile.name}
          </h1>

          {profile.description && (
            <p className="text-xs sm:text-sm text-muted leading-relaxed max-w-2xl">
              {visibleBio}{" "}
              {bioLong && (
                <button
                  type="button"
                  onClick={() => setShowFullBio((v) => !v)}
                  className="font-semibold text-[var(--key-color)] hover:underline"
                >
                  {showFullBio ? "Ringkas" : "Selengkapnya"}
                </button>
              )}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              className="button button-primary"
              disabled={!profile.songs.length}
              onClick={() => playAll(false)}
            >
              <Play size={15} fill="currentColor" />
              <span>Putar Semua ({profile.songs.length})</span>
            </button>
            <button
              type="button"
              className="button button-outline"
              disabled={profile.songs.length < 2}
              onClick={() => playAll(true)}
            >
              <Shuffle size={15} />
              <span>Acak</span>
            </button>
          </div>
        </div>
      </section>

      {/* Albums & Singles Releases */}
      {profile.releases.length > 0 && (
        <section className="space-y-3">
          <div className="section-heading">
            <div>
              <h2 className="flex items-center gap-2">
                <Disc3 size={18} className="text-[var(--key-color)]" />
                Album &amp; Single Rilisan
              </h2>
              <p>Klik album atau single untuk melihat dan memutar daftar lagunya</p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
            {profile.releases.map((rel, idx) => {
              const isSelected = selectedRelease?.browseId === rel.browseId;
              return (
                <button
                  key={rel.browseId}
                  type="button"
                  onClick={() => openRelease(rel)}
                  style={{ "--row-index": Math.min(idx, 10) } as CSSProperties}
                  className={`panel p-3 text-left flex flex-col gap-2.5 search-result-row transition-transform hover:-translate-y-0.5 ${
                    isSelected ? "ring-2 ring-[var(--key-color)]" : ""
                  }`}
                >
                  <div className="aspect-square w-full rounded-xl overflow-hidden bg-[var(--neu-surface-inset)]">
                    {rel.thumbnailUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={rel.thumbnailUrl}
                        alt={rel.title}
                        className="h-full w-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="grid h-full w-full place-items-center text-muted">
                        <Disc3 size={28} strokeWidth={1.5} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <b className="block truncate text-sm">{rel.title}</b>
                    <span className="block truncate text-xs text-muted mt-0.5">
                      {rel.subtitle || `${rel.type}${rel.year ? ` · ${rel.year}` : ""}`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Expanded Release Tracklist Panel */}
          {selectedRelease && (
            <div className="panel space-y-3 search-results-wrap">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {selectedRelease.thumbnailUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={selectedRelease.thumbnailUrl}
                      alt={selectedRelease.title}
                      className="h-12 w-12 rounded-xl object-cover shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  )}
                  <div className="min-w-0">
                    <span className="eyebrow">DAFTAR LAGU RILISAN</span>
                    <h3 className="text-base font-bold truncate">{selectedRelease.title}</h3>
                    <p className="text-xs text-muted">
                      {selectedRelease.subtitle || selectedRelease.type}
                      {releaseDetail ? ` · ${releaseDetail.songs.length} lagu` : ""}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {releaseDetail && releaseDetail.songs.length > 0 && (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => playQueue(releaseDetail.songs, 0)}
                    >
                      <Play size={13} fill="currentColor" /> Putar Rilisan
                    </button>
                  )}
                  <button
                    type="button"
                    className="small-action"
                    onClick={() => {
                      setSelectedRelease(null);
                      setReleaseDetail(null);
                    }}
                    title="Tutup daftar lagu rilisan"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {releaseLoading && (
                <div className="space-y-2">
                  <div className="search-skeleton-row" />
                  <div className="search-skeleton-row" />
                  <div className="search-skeleton-row" />
                </div>
              )}

              {releaseError && <p className="form-error">{releaseError}</p>}

              {!releaseLoading && releaseDetail && releaseDetail.songs.length > 0 && (
                <div key={releaseAnimKey} className="divide-y divide-[var(--divider-soft)]">
                  {releaseDetail.songs.map((track, idx) => (
                    <div
                      key={`${track.id}-${idx}`}
                      className="data-row search-result-row"
                      style={{ "--row-index": Math.min(idx, 12) } as CSSProperties}
                    >
                      <div className="song-row-main">
                        <span className="w-5 text-xs font-bold text-muted tabular-nums">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <b className="block truncate">{track.title}</b>
                          <span className="text-xs text-muted">
                            {track.artist}
                            {track.durationSeconds > 0
                              ? ` · ${formatDuration(track.durationSeconds)}`
                              : ""}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          className="button button-primary button-small"
                          onClick={() => playQueue(releaseDetail.songs, idx)}
                        >
                          <Play size={12} fill="currentColor" /> Putar
                        </button>
                        <button
                          type="button"
                          className="button button-outline button-small"
                          onClick={() => addToQueue(track)}
                        >
                          <Plus size={12} /> Antrean
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!releaseLoading && releaseDetail && releaseDetail.songs.length === 0 && (
                <p className="text-xs text-muted">
                  Daftar lagu untuk rilisan ini tidak tersedia dari YouTube Music saat ini.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {/* Popular Songs & Discography */}
      <section className="space-y-3">
        <div className="section-heading">
          <div>
            <h2>Lagu Populer &amp; Rilisan {profile.name}</h2>
            <p>{profile.songs.length} lagu tersedia dari YouTube Music</p>
          </div>
        </div>
        <SongGrid
          songs={profile.songs}
          empty={`Belum ditemukan lagu untuk artis "${profile.name}".`}
        />
      </section>
    </div>
  );
}

"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import Link from "next/link";
import {
  Check,
  Disc3,
  Heart,
  ListPlus,
  Mic2,
  Pause,
  Play,
  Plus,
  Radio,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { usePlayer, type Track } from "@/components/player-provider";
import {
  aiTrackToPlayerTrack,
  requestAIDJ,
  type AIQueueResponse,
} from "@/components/ai-dj-modal";
import { DynamicCover } from "@/components/dynamic-cover";
import { animatePlayerSurfaceMorph } from "@/lib/player-morph";
import { formatDuration, getArtistHref } from "@/lib/format";
import type { PartyPreview } from "@/lib/party/types";

type CatalogSong = {
  id: string;
  title: string;
  artist: string;
  durationSeconds: number;
  genre: string;
  sourceType?: string;
  youtubeVideoId?: string | null;
  thumbnailUrl?: string | null;
};

type YTResult = {
  videoId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  thumbnailUrl: string;
};

function ytToTrack(item: YTResult): Track {
  return {
    id: `yt:${item.videoId}`,
    title: item.title,
    artist: item.artist,
    durationSeconds: item.durationSeconds,
    sourceType: "YOUTUBE",
    youtubeVideoId: item.videoId,
    thumbnailUrl: item.thumbnailUrl,
    genre: "YouTube Music",
  };
}

function getThumb(song: {
  id: string;
  youtubeVideoId?: string | null;
  thumbnailUrl?: string | null;
}): string {
  if (song.thumbnailUrl) return song.thumbnailUrl;
  const vid = song.youtubeVideoId || (song.id.startsWith("yt:") ? song.id.slice(3) : "");
  return vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : "";
}

export function PartyRoom({
  initialCode = "",
  isAuthenticated,
}: {
  initialCode?: string;
  isAuthenticated: boolean;
}) {
  const {
    current,
    queue,
    isPlaying,
    currentTime,
    duration,
    volume,
    setVolume,
    shuffle,
    repeatMode,
    radioAutoplay,
    toggleShuffle,
    cycleRepeat,
    toggleRadioAutoplay,
    fullScreenOpen,
    setFullScreenOpen,
    heroCardRef,
    heroCoverRef,
    captureMorphSurface,
    consumeMorphSource,
    toggle,
    next,
    previous,
    seek,
    party,
    partyMember,
    partyError,
    createParty,
    joinParty,
    play,
    addToQueue,
    addManyToQueue,
  } = usePlayer();

  const [maxMembers, setMaxMembers] = useState(5);
  const [joinCode, setJoinCode] = useState(initialCode.trim().toUpperCase());
  const [preview, setPreview] = useState<PartyPreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [busy, setBusy] = useState(false);

  const [catalog, setCatalog] = useState<CatalogSong[]>([]);
  const [searchMode, setSearchMode] = useState<"search" | "ai">("search");
  const [ytQuery, setYtQuery] = useState("");
  const [ytResults, setYtResults] = useState<YTResult[]>([]);
  const [ytSearchKey, setYtSearchKey] = useState(0);
  const [ytBusy, setYtBusy] = useState(false);
  const [ytError, setYtError] = useState("");
  const [aiResult, setAiResult] = useState<AIQueueResponse | null>(null);
  const [aiAddedAll, setAiAddedAll] = useState(false);
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [favBusy, setFavBusy] = useState(false);

  useEffect(() => {
    if (!initialCode || party) return;
    const normalized = initialCode.trim().toUpperCase();
    fetch(`/api/parties/${encodeURIComponent(normalized)}/preview`)
      .then(async (res) => {
        if (!res.ok) {
          setPreview(null);
          return;
        }
        setPreview((await res.json()) as PartyPreview);
      })
      .catch(() => undefined);
  }, [initialCode, party]);

  useEffect(() => {
    if (!party) return;
    fetch("/api/songs?limit=9")
      .then((res) => (res.ok ? res.json() : []))
      .then((items: CatalogSong[]) => setCatalog(items))
      .catch(() => undefined);

    fetch("/api/favorites")
      .then((res) => (res.ok ? res.json() : []))
      .then((items: { id?: string; song?: { id?: string } }[]) => {
        if (!Array.isArray(items)) return;
        const map: Record<string, boolean> = {};
        for (const item of items) {
          const sid = item.song?.id || item.id;
          if (sid) map[sid] = true;
        }
        setLikedIds(map);
      })
      .catch(() => undefined);
  }, [party]);

  useLayoutEffect(() => {
    const cardEl = heroCardRef.current;
    const coverEl = heroCoverRef.current;
    if (!party || !cardEl) return;
    let cancelMorph: (() => void) | undefined;
    const src = consumeMorphSource("hero");
    const syncRect = () => captureMorphSurface("hero", cardEl, coverEl);
    // Capture untransformed resting rect before FLIP mutates style.transform
    syncRect();
    if (src) {
      cancelMorph = animatePlayerSurfaceMorph(src, cardEl, 22);
    }
    const timer = window.setTimeout(syncRect, 580);
    return () => {
      window.clearTimeout(timer);
      cancelMorph?.();
    };
  }, [party, current?.id, heroCardRef, heroCoverRef, captureMorphSurface, consumeMorphSource]);

  useEffect(() => {
    if (!party) return;
    const sync = () => captureMorphSurface("hero", heroCardRef.current, heroCoverRef.current);
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, { passive: true });
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync);
    };
  }, [party, heroCardRef, heroCoverRef, captureMorphSurface]);

  async function handleCreate() {
    setBusy(true);
    await createParty(maxMembers);
    setBusy(false);
  }

  async function handlePreview(raw: string) {
    const code = raw.trim().toUpperCase();
    setPreviewError("");
    setPreview(null);
    if (code.length < 4) return;
    const res = await fetch(`/api/parties/${encodeURIComponent(code)}/preview`);
    if (!res.ok) {
      setPreviewError("Party tidak ditemukan.");
      return;
    }
    setPreview((await res.json()) as PartyPreview);
  }

  async function handleJoin(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    await joinParty(joinCode);
    setBusy(false);
  }

  async function handleInlineSearch(e: FormEvent) {
    e.preventDefault();
    const q = ytQuery.trim();
    if (!q) return;
    setYtBusy(true);
    setYtError("");
    if (searchMode === "ai") {
      setAiAddedAll(false);
      try {
        const res = await requestAIDJ({ prompt: q, count: 5, current, queue });
        setAiResult(res);
        setYtResults([]);
        setYtSearchKey((k) => k + 1);
      } catch (err) {
        setYtError(err instanceof Error ? err.message : "Gagal menghubungi Sonic AI DJ.");
        setAiResult(null);
      } finally {
        setYtBusy(false);
      }
      return;
    }

    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(q)}&mode=music`);
      const data = await res.json();
      if (!res.ok) {
        setYtError(data.error || "Gagal mencari di YouTube Music.");
        setYtResults([]);
        return;
      }
      setAiResult(null);
      setYtResults(Array.isArray(data) ? data : []);
      setYtSearchKey((k) => k + 1);
    } catch {
      setYtError("Tidak dapat menghubungi server pencarian.");
    } finally {
      setYtBusy(false);
    }
  }

  async function toggleCurrentFavorite() {
    if (!current || favBusy) return;
    const isLiked = Boolean(likedIds[current.id]);
    setFavBusy(true);
    try {
      const genreName =
        typeof current.genre === "string"
          ? current.genre
          : current.genre?.name || "YouTube Music";
      const res = await fetch(`/api/favorites/${encodeURIComponent(current.id)}`, {
        method: isLiked ? "DELETE" : "POST",
        ...(isLiked
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: current.title,
                artist: current.artist,
                durationSeconds: current.durationSeconds,
                thumbnailUrl: getThumb(current),
                genre: genreName,
              }),
            }),
      });
      if (res.ok) {
        setLikedIds((prev) => ({ ...prev, [current.id]: !isLiked }));
      }
    } finally {
      setFavBusy(false);
    }
  }

  if (!isAuthenticated) {
    return (
      <>
        <h1 className="page-title">Listen Together</h1>
        <p className="page-subtitle">
          Dengarkan musik serempak bersama teman secara real-time.
        </p>
        <div className="panel">
          <h2 className="panel-title">Masuk untuk memulai Party</h2>
          <p className="muted-note mb-4">
            Kamu perlu akun SonicCloud untuk membuat atau bergabung ke ruang Listen Together.
          </p>
          <Link href="/login" className="button button-primary">
            Masuk ke SonicCloud
          </Link>
        </div>
      </>
    );
  }

  if (party) {
    const isHost = Boolean(partyMember?.isHost);
    const canControl = isHost || !party.hostOnlyControl;
    const hostMember = party.members.find((m) => m.isHost);
    const hostName = hostMember?.displayName || "Host";
    const currentIsLiked = Boolean(current && likedIds[current.id]);

    return (
      <div className="space-y-5">
        {partyError && <p className="form-error">{partyError}</p>}

        {/* Inline YouTube Search / Sonic AI DJ Pill */}
        <div className="space-y-2.5">
          <form onSubmit={handleInlineSearch} className="party-search-pill">
            <div className="party-search-mode-group" role="tablist" aria-label="Mode pencarian">
              <button
                type="button"
                role="tab"
                aria-selected={searchMode === "search"}
                className={`party-search-mode-btn ${searchMode === "search" ? "is-active" : ""}`}
                onClick={() => {
                  setSearchMode("search");
                  setYtError("");
                }}
              >
                <Search size={13} />
                <span>Cari</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={searchMode === "ai"}
                className={`party-search-mode-btn ${searchMode === "ai" ? "is-active" : ""}`}
                onClick={() => {
                  setSearchMode("ai");
                  setYtError("");
                }}
              >
                <Sparkles size={13} />
                <span>AI DJ</span>
              </button>
            </div>
            <input
              id="party-quick-search"
              value={ytQuery}
              onChange={(e) => setYtQuery(e.target.value)}
              maxLength={searchMode === "ai" ? 220 : 180}
              placeholder={
                searchMode === "ai"
                  ? "Tulis mood lagu (contoh: 5 lagu chill hujan malam)..."
                  : "Cari lagu di YouTube Music atau tempel tautan..."
              }
              className="flex-1 min-w-0 bg-transparent text-sm outline-none"
            />
            {(ytResults.length > 0 || aiResult) && (
              <button
                type="button"
                onClick={() => {
                  setYtResults([]);
                  setAiResult(null);
                  setYtQuery("");
                }}
                className="small-action"
                title="Tutup hasil"
              >
                <X size={15} />
              </button>
            )}
            <button
              type="submit"
              className="button button-primary button-small"
              disabled={ytBusy || !ytQuery.trim()}
            >
              {ytBusy
                ? searchMode === "ai"
                  ? "Meracik..."
                  : "Mencari..."
                : searchMode === "ai"
                  ? "Minta AI"
                  : "Cari"}
            </button>
          </form>

          {searchMode === "ai" && !aiResult && !ytBusy && (
            <div className="flex flex-wrap items-center gap-1.5 px-1">
              {[
                ...(current ? [`Sesuai lagu ${current.title} - ${current.artist}`] : []),
                "Chill malam hujan",
                "Upbeat buat party",
                "Indie Indo santai",
                "Lofi fokus belajar",
              ].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setYtQuery(chip)}
                  className="ai-mood-chip"
                >
                  <Sparkles size={11} />
                  <span>{chip}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {ytError && <p className="form-error">{ytError}</p>}

        {ytBusy && (
          <section className="panel space-y-2.5 search-results-wrap" aria-label="Memuat hasil">
            <div className="search-skeleton-row" />
            <div className="search-skeleton-row" />
            <div className="search-skeleton-row" />
          </section>
        )}

        {!ytBusy && aiResult && (
          <section key={`ai-${ytSearchKey}`} className="panel space-y-3 search-results-wrap">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles size={15} className="text-[var(--key-color)]" />
                <h2 className="panel-title mb-0">
                  {aiResult.intent === "recommend_music"
                    ? "Rekomendasi Sonic AI DJ"
                    : aiResult.intent === "small_talk"
                      ? "Sonic AI DJ"
                      : "Khusus Konteks Musik"}
                </h2>
              </div>
              <div className="flex items-center gap-2">
                {aiResult.intent === "recommend_music" && aiResult.tracks.length > 0 && canControl && (
                  <button
                    type="button"
                    className="button button-primary button-small"
                    disabled={aiAddedAll}
                    onClick={() => {
                      const label = partyMember?.displayName
                        ? `AI DJ · ${partyMember.displayName}`
                        : "AI DJ";
                      addManyToQueue(
                        aiResult.tracks.map((t) => aiTrackToPlayerTrack(t, label)),
                        label,
                      );
                      setAiAddedAll(true);
                    }}
                  >
                    {aiAddedAll ? <Check size={13} /> : <ListPlus size={13} />}
                    <span>
                      {aiAddedAll ? "Semua Masuk Antrean" : `Tambah Semua (${aiResult.tracks.length})`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAiResult(null)}
                  className="text-xs text-muted hover:text-[var(--key-color)]"
                >
                  Tutup
                </button>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-primary)]">{aiResult.reply}</p>
            {aiResult.intent === "recommend_music" && aiResult.tracks.length > 0 && (
              <div className="divide-y divide-[var(--divider-soft)]">
                {aiResult.tracks.map((item, idx) => {
                  const label = partyMember?.displayName
                    ? `AI DJ · ${partyMember.displayName}`
                    : "AI DJ";
                  const track = aiTrackToPlayerTrack(item, label);
                  return (
                    <div
                      key={item.videoId}
                      className="data-row search-result-row"
                      style={{ "--row-index": idx } as CSSProperties}
                    >
                      <div className="song-row-main">
                        <img
                          src={item.thumbnailUrl}
                          alt={item.title}
                          className="mini-cover object-cover"
                        />
                        <div className="min-w-0">
                          <b className="block truncate">{item.title}</b>
                          <span className="text-xs text-muted block truncate">
                            {item.artist}
                            {item.durationSeconds > 0 ? ` · ${formatDuration(item.durationSeconds)}` : ""}
                            {item.reason ? ` — ${item.reason}` : ""}
                          </span>
                        </div>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          className="button button-primary button-small"
                          disabled={!canControl}
                          onClick={() => play(track)}
                        >
                          <Play size={13} fill="currentColor" /> Putar
                        </button>
                        <button
                          type="button"
                          className="button button-outline button-small"
                          disabled={!canControl}
                          onClick={() => addToQueue(track)}
                        >
                          <Plus size={13} /> Antrean
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {!ytBusy && ytResults.length > 0 && (
          <section key={ytSearchKey} className="panel space-y-2 search-results-wrap">
            <div className="flex items-center justify-between">
              <h2 className="panel-title mb-0">Hasil Pencarian YouTube Music</h2>
              <button
                type="button"
                onClick={() => setYtResults([])}
                className="text-xs text-muted hover:text-[var(--key-color)]"
              >
                Tutup
              </button>
            </div>
            <div className="divide-y divide-[var(--divider-soft)]">
              {ytResults.map((item, idx) => {
                const track = ytToTrack(item);
                return (
                  <div
                    key={item.videoId}
                    className="data-row search-result-row"
                    style={{ "--row-index": idx } as CSSProperties}
                  >
                    <div className="song-row-main">
                      <img
                        src={item.thumbnailUrl}
                        alt={item.title}
                        className="mini-cover object-cover"
                      />
                      <div className="min-w-0">
                        <b className="block truncate">{item.title}</b>
                        <span className="text-xs text-muted">
                          {item.artist} · {formatDuration(item.durationSeconds)}
                        </span>
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        type="button"
                        className="button button-primary button-small"
                        disabled={!canControl}
                        onClick={() => play(track)}
                      >
                        <Play size={13} fill="currentColor" /> Putar
                      </button>
                      <button
                        type="button"
                        className="button button-outline button-small"
                        disabled={!canControl}
                        onClick={() => addToQueue(track)}
                      >
                        <Plus size={13} /> Antrean
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Centered Hero Player Card ("SEDANG DIPUTAR") */}
        <section
          ref={heroCardRef}
          className={`panel party-hero-player ${fullScreenOpen ? "is-morphed" : ""}`}
          aria-label="Pemutar Ruang Party"
        >
          <button
            type="button"
            className="party-hero-cover"
            disabled={!current}
            onClick={() => current && setFullScreenOpen(true)}
            title={current ? "Buka player penuh & lihat lirik" : "Belum ada lagu"}
          >
            <DynamicCover
              ref={heroCoverRef}
              track={current}
              isPlaying={isPlaying}
              mode="mini"
              showExpandBadge={Boolean(current)}
            />
          </button>

          <div className="min-w-0 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow">SEDANG DIPUTAR</span>
                <span className="text-xs text-muted truncate">
                  {current?.addedBy ? `Oleh ${current.addedBy}` : `Host: ${hostName}`}
                </span>
              </div>
              <h2 className="text-2xl sm:text-[28px] font-bold tracking-tight truncate mt-1">
                {current ? current.title : "Belum ada lagu diputar"}
              </h2>
              <p className="text-sm font-semibold text-[var(--key-color)] truncate mt-0.5">
                {current ? (
                  (() => {
                    const href = getArtistHref(current.artist);
                    return href ? (
                      <Link href={href} className="hover:underline" title={`Lihat profil & rilisan ${current.artist}`}>
                        {current.artist}
                      </Link>
                    ) : (
                      current.artist
                    );
                  })()
                ) : (
                  "Pilih saran lagu di bawah atau cari dari YouTube Music"
                )}
              </p>
            </div>

            <div className="space-y-1.5">
              <input
                aria-label="Posisi lagu party"
                type="range"
                min={0}
                max={Math.max(duration || current?.durationSeconds || 1, 1)}
                value={Math.min(currentTime, duration || current?.durationSeconds || 0)}
                onChange={(e) => seek(Number(e.target.value))}
                disabled={!current || !canControl}
                className="party-hero-scrubber"
              />
              <div className="flex items-center justify-between text-[11px] font-medium text-muted tabular-nums">
                <span>{formatDuration(currentTime)}</span>
                <span>{formatDuration(duration || current?.durationSeconds || 0)}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={`transport-btn ${shuffle ? "is-active" : ""}`}
                  onClick={toggleShuffle}
                  disabled={!current}
                  aria-label="Shuffle"
                >
                  <Shuffle size={15} />
                </button>
                <button
                  type="button"
                  className="transport-btn"
                  onClick={previous}
                  disabled={!current || !canControl}
                  aria-label="Sebelumnya"
                >
                  <SkipBack size={17} fill="currentColor" />
                </button>
                <button
                  type="button"
                  className="party-hero-play"
                  onClick={toggle}
                  disabled={!current || !canControl}
                  aria-label={isPlaying ? "Pause" : "Play"}
                >
                  {isPlaying ? (
                    <Pause size={18} fill="currentColor" />
                  ) : (
                    <Play size={18} fill="currentColor" />
                  )}
                </button>
                <button
                  type="button"
                  className="transport-btn"
                  onClick={next}
                  disabled={!current || !canControl}
                  aria-label="Berikutnya"
                >
                  <SkipForward size={17} fill="currentColor" />
                </button>
                <button
                  type="button"
                  className={`transport-btn ${repeatMode !== "off" ? "is-active" : ""}`}
                  onClick={cycleRepeat}
                  disabled={!current}
                  aria-label="Repeat"
                >
                  {repeatMode === "one" ? <Repeat1 size={15} /> : <Repeat size={15} />}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={`party-chip-btn ${currentIsLiked ? "is-liked" : ""}`}
                  disabled={!current || favBusy}
                  onClick={toggleCurrentFavorite}
                  title="Simpan ke Favorit"
                >
                  <Heart size={13} fill={currentIsLiked ? "currentColor" : "none"} />
                  <span>{currentIsLiked ? "Disukai" : "Favorit"}</span>
                </button>
                <button
                  type="button"
                  className="party-chip-btn"
                  disabled={!current}
                  onClick={() => setFullScreenOpen(true)}
                  title="Lihat Lirik & Player Penuh"
                >
                  <Mic2 size={13} />
                  <span>Lirik</span>
                </button>
                <button
                  type="button"
                  className={`party-chip-btn ${radioAutoplay ? "is-liked" : ""}`}
                  disabled={!current}
                  onClick={toggleRadioAutoplay}
                  title="Radio Autoplay YT Music"
                >
                  <Radio size={13} />
                  <span>Autoplay</span>
                </button>
                <div className="hidden sm:flex items-center gap-1.5 pl-1 text-muted">
                  <Volume2 size={14} />
                  <input
                    aria-label="Volume"
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="w-16 accent-[var(--key-color)] cursor-pointer"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Saran Cepat YouTube Music */}
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight">Saran Cepat YouTube Music</h2>
            <p className="text-xs text-muted">
              Ketuk untuk langsung memutar atau memasukkan lagu ke antrean ruang
            </p>
          </div>
          {catalog.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {catalog.slice(0, 6).map((s) => {
                const thumb = getThumb(s);
                return (
                  <div key={s.id} className="panel p-4 flex flex-col justify-between gap-3">
                    <button
                      type="button"
                      disabled={!canControl}
                      onClick={() => play(s)}
                      className="flex items-center gap-3 text-left min-w-0 hover:opacity-85"
                    >
                      <div className="h-11 w-11 rounded-xl overflow-hidden bg-[var(--neu-surface-inset)] shrink-0">
                        {thumb ? (
                          <img src={thumb} alt={s.title} className="h-full w-full object-cover" />
                        ) : (
                          <div className="grid h-full w-full place-items-center text-muted">
                            <Disc3 size={18} strokeWidth={1.6} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <b className="block truncate text-sm">{s.title}</b>
                        <span className="block truncate text-xs text-muted">{s.artist}</span>
                      </div>
                    </button>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-muted tabular-nums">
                        {formatDuration(s.durationSeconds)}
                      </span>
                      <button
                        type="button"
                        className="button button-outline button-small"
                        disabled={!canControl}
                        onClick={() => addToQueue(s)}
                      >
                        <Plus size={13} /> Antrean
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="panel text-xs text-muted">
              Gunakan kolom pencarian di atas untuk menambahkan lagu dari YouTube Music ke antrean.
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <>
      <h1 className="page-title">Listen Together</h1>
      <p className="page-subtitle">
        Buat ruang party baru atau masukkan kode 6 karakter untuk mendengarkan musik serempak.
      </p>

      {partyError && <p className="form-error mb-4">{partyError}</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="panel">
          <h2 className="panel-title">Buat Party Baru</h2>
          <p className="muted-note mb-4">
            Bagikan kode 6 karakter ke teman-temanmu. Sinkronisasi menggunakan anchor clock server
            dengan lead time 350 ms.
          </p>
          <div className="form-stack">
            <label>
              Batas Perangkat (2–10)
              <select
                value={maxMembers}
                onChange={(e) => setMaxMembers(Number(e.target.value))}
              >
                {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                  <option key={n} value={n}>
                    {n} perangkat
                  </option>
                ))}
              </select>
            </label>
            <button
              className="button button-primary"
              disabled={busy}
              onClick={handleCreate}
            >
              <Radio size={15} />
              {busy ? "Membuat party..." : "Buat Party"}
            </button>
          </div>
        </div>

        <div className="panel">
          <h2 className="panel-title">Gabung Party</h2>
          <form className="form-stack" onSubmit={handleJoin}>
            <label>
              Kode Party (6 karakter)
              <input
                value={joinCode}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  setJoinCode(val);
                  if (val.trim().length === 6) handlePreview(val);
                }}
                maxLength={10}
                required
                placeholder="Contoh: A7K9P2"
              />
            </label>
            {preview && (
              <div className="notice">
                Party <b>{preview.code}</b> · Host: <b>{preview.hostName || "Host"}</b> ·{" "}
                {preview.memberCount}/{preview.maxMembers} perangkat
              </div>
            )}
            {previewError && <p className="form-error">{previewError}</p>}
            <div className="flex gap-2">
              <button
                type="button"
                className="button button-outline"
                onClick={() => handlePreview(joinCode)}
              >
                Cek Info
              </button>
              <button className="button button-primary flex-1" disabled={busy}>
                {busy ? "Bergabung..." : "Gabung Party"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}

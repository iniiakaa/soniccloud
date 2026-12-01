"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { BookmarkPlus, Play, Plus, Search } from "lucide-react";
import { usePlayer, type Track } from "@/components/player-provider";
import { formatDuration } from "@/lib/format";

type YTResult = {
  videoId: string;
  title: string;
  artist: string;
  durationSeconds: number;
  thumbnailUrl: string;
};

function toPlayerTrack(item: YTResult): Track {
  return {
    id: `yt:${item.videoId}`,
    title: item.title,
    artist: item.artist,
    durationSeconds: item.durationSeconds,
    sourceType: "YOUTUBE",
    youtubeVideoId: item.videoId,
    thumbnailUrl: item.thumbnailUrl,
    genre: "YouTube",
  };
}

export function YouTubeSearch({
  initialQuery = "",
  showImport = false,
  canControl = true,
}: {
  initialQuery?: string;
  showImport?: boolean;
  canControl?: boolean;
}) {
  const router = useRouter();
  const { play, addToQueue } = usePlayer();
  const [query, setQuery] = useState(initialQuery);
  const [mode, setMode] = useState<"music" | "all">("music");
  const [results, setResults] = useState<YTResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [savingId, setSavingId] = useState("");

  async function handleSearch(event: FormEvent) {
    event.preventDefault();
    const q = query.trim();
    if (!q) return;
    setBusy(true);
    setError("");
    setSavedNotice("");
    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(q)}&mode=${mode}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal mencari di YouTube.");
        setResults([]);
        return;
      }
      setResults(Array.isArray(data) ? data : []);
    } catch {
      setError("Tidak dapat menghubungi server pencarian YouTube.");
    } finally {
      setBusy(false);
    }
  }

  async function saveToCatalog(item: YTResult) {
    setSavingId(item.videoId);
    setError("");
    setSavedNotice("");
    try {
      const res = await fetch("/api/songs/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
      });
      const data = await res.json();
      if (res.status === 401) {
        setError("Silakan login untuk menyimpan lagu YouTube ke koleksi.");
        return;
      }
      if (!res.ok) {
        setError(data.error || "Gagal menyimpan lagu YouTube.");
        return;
      }
      setSavedNotice(`"${item.title}" disimpan ke katalog SonicCloud.`);
      router.refresh();
    } catch {
      setError("Gagal menyimpan lagu YouTube.");
    } finally {
      setSavingId("");
    }
  }

  return (
    <div className="panel">
      <h2 className="panel-title">Cari atau Tempel Link YouTube</h2>
      <form className="flex flex-wrap gap-3 mb-4" onSubmit={handleSearch}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari judul lagu / artis di YouTube Music atau tempel URL youtube.com / youtu.be..."
          className="min-w-[220px] flex-1 rounded-lg border border-white/10 bg-[#1c1c1e] px-4 py-2.5 text-sm outline-none"
        />
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value === "all" ? "all" : "music")}
          className="rounded-lg border border-white/10 bg-[#1c1c1e] px-3 py-2.5 text-sm"
          aria-label="Filter pencarian YouTube"
        >
          <option value="music">Hanya Musik (YT Music)</option>
          <option value="all">Semua Video YouTube</option>
        </select>
        <button className="button button-primary" disabled={busy}>
          <Search size={15} />
          {busy ? "Mencari..." : "Cari YouTube"}
        </button>
      </form>

      {error && <p className="form-error mb-3">{error}</p>}
      {savedNotice && <p className="form-success mb-3">{savedNotice}</p>}

      {results.length > 0 && (
        <div>
          {results.map((item) => {
            const track = toPlayerTrack(item);
            return (
              <div className="data-row" key={item.videoId}>
                <div className="song-row-main">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.thumbnailUrl}
                    alt=""
                    className="mini-cover object-cover"
                  />
                  <div className="min-w-0">
                    <b className="block truncate">{item.title}</b>
                    <span className="text-xs text-muted">
                      {item.artist}
                      {item.durationSeconds > 0 ? ` · ${formatDuration(item.durationSeconds)}` : ""}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    className="button button-primary button-small"
                    disabled={!canControl}
                    onClick={() => play(track)}
                  >
                    <Play size={13} fill="currentColor" /> Putar
                  </button>
                  <button
                    className="button button-outline button-small"
                    disabled={!canControl}
                    onClick={() => addToQueue(track)}
                  >
                    <Plus size={13} /> Antre
                  </button>
                  {showImport && (
                    <button
                      className="button button-outline button-small"
                      disabled={savingId === item.videoId}
                      onClick={() => saveToCatalog(item)}
                      title="Simpan ke katalog SonicCloud agar bisa difavoritkan & masuk playlist"
                    >
                      <BookmarkPlus size={13} />
                      {savingId === item.videoId ? "Menyimpan..." : "Simpan"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

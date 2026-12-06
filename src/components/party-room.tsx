"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Copy, LogOut, Play, Plus, Radio, Shield, Trash2, Users, UserX } from "lucide-react";
import { usePlayer } from "@/components/player-provider";
import { YouTubeSearch } from "@/components/youtube-search";
import { formatDuration } from "@/lib/format";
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

export function PartyRoom({
  initialCode = "",
  isAuthenticated,
}: {
  initialCode?: string;
  isAuthenticated: boolean;
}) {
  const {
    party,
    partyMember,
    partyConnected,
    partyError,
    clockRttMs,
    createParty,
    joinParty,
    leaveParty,
    sendPartyControl,
    play,
    addToQueue,
  } = usePlayer();

  const [maxMembers, setMaxMembers] = useState(5);
  const [joinCode, setJoinCode] = useState(initialCode.trim().toUpperCase());
  const [preview, setPreview] = useState<PartyPreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [catalog, setCatalog] = useState<CatalogSong[]>([]);
  const [songQuery, setSongQuery] = useState("");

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
    const q = songQuery.trim();
    const suffix = q ? `?q=${encodeURIComponent(q)}&limit=12` : "?limit=12";
    fetch(`/api/songs${suffix}`)
      .then((res) => (res.ok ? res.json() : []))
      .then((items: CatalogSong[]) => setCatalog(items))
      .catch(() => undefined);
  }, [party, songQuery]);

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

  function copyInvite() {
    if (!party) return;
    const url = `${window.location.origin}/party/${party.code}`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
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

    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div>
            <h1 className="page-title flex items-center gap-2">
              <Radio size={24} className="text-[#c24423]" />
              Party {party.code}
            </h1>
            <p className="page-subtitle mb-0">
              {partyConnected ? "Terhubung sinkronisasi real-time" : "Menghubungkan ulang..."}
              {clockRttMs !== null ? ` · RTT ${clockRttMs} ms` : ""}
              {party.hostOnlyControl ? " · Kontrol khusus Host" : " · Semua anggota bisa kontrol"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="button button-outline" onClick={copyInvite}>
              <Copy size={15} />
              {copied ? "Link disalin!" : "Salin Link Undangan"}
            </button>
            <button className="button button-outline" onClick={leaveParty}>
              <LogOut size={15} />
              Keluar Party
            </button>
          </div>
        </div>

        {partyError && <p className="form-error mb-4">{partyError}</p>}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="panel lg:col-span-1">
            <div className="flex items-center justify-between mb-4">
              <h2 className="panel-title mb-0 flex items-center gap-2">
                <Users size={16} /> Anggota ({party.members.length}/{party.maxMembers})
              </h2>
            </div>

            <div className="space-y-2 mb-5">
              {party.members.map((m) => (
                <div className="data-row" key={m.memberId}>
                  <div className="min-w-0">
                    <b className="block truncate">
                      {m.displayName} {m.memberId === partyMember?.memberId ? "(Kamu)" : ""}
                    </b>
                    <span className="text-xs text-muted">
                      {m.isHost ? "Host · " : ""}
                      {m.connected ? "Online" : "Grace period"}
                    </span>
                  </div>
                  {isHost && !m.isHost && (
                    <button
                      className="small-action"
                      title="Keluarkan anggota"
                      onClick={() => sendPartyControl("kick", { targetMemberId: m.memberId })}
                    >
                      <UserX size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {isHost && (
              <div className="border-t border-black/10 pt-4 space-y-3">
                <div className="text-xs font-bold text-muted flex items-center gap-1">
                  <Shield size={13} /> PENGATURAN HOST
                </div>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={party.hostOnlyControl}
                    onChange={(e) =>
                      sendPartyControl("setHostOnlyControl", {
                        hostOnlyControl: e.target.checked,
                      })
                    }
                  />
                  Hanya host yang dapat mengontrol pemutaran
                </label>
                <label className="flex items-center justify-between gap-2 text-xs">
                  <span>Maksimal anggota</span>
                  <select
                    value={party.maxMembers}
                    onChange={(e) =>
                      sendPartyControl("setMaxMembers", {
                        maxMembers: Number(e.target.value),
                      })
                    }
                    className="rounded-lg border border-black/10 bg-[#eae2d7] px-2 py-1 text-xs"
                  >
                    {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                      <option key={n} value={n} disabled={n < party.members.length}>
                        {n} perangkat
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>

          <div className="lg:col-span-2 space-y-5">
            <div className="panel">
              <div className="flex items-center justify-between mb-4">
                <h2 className="panel-title mb-0">Antrean Party ({party.queue.length})</h2>
                {canControl && party.queue.length > 1 && (
                  <button
                    className="button button-outline button-small"
                    onClick={() => sendPartyControl("queueClear")}
                  >
                    Bersihkan Antrean
                  </button>
                )}
              </div>
              {party.queue.length ? (
                <div>
                  {party.queue.map((t, idx) => {
                    const active = idx === party.state.queueIndex;
                    return (
                      <div className="data-row" key={`${t.songId}-${idx}`}>
                        <div className="song-row-main">
                          <span className="text-xs font-bold text-muted w-5">
                            {active ? "▶" : idx + 1}
                          </span>
                          <div className="min-w-0">
                            <b className={`block truncate ${active ? "text-[#c24423]" : ""}`}>
                              {t.title}
                            </b>
                            <span className="text-xs text-muted">{t.artist}</span>
                          </div>
                        </div>
                        {canControl && (
                          <button
                            className="small-action"
                            title="Hapus dari antrean"
                            onClick={() =>
                              sendPartyControl("queueRemove", { index: idx, songId: t.songId })
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="muted-note">
                  Belum ada lagu di antrean party. Pilih lagu di bawah atau dari Beranda/Cari Musik.
                </p>
              )}
            </div>

            <YouTubeSearch canControl={canControl} />

            <div className="panel">
              <h2 className="panel-title">Putar / Tambah Lagu Katalog SonicCloud</h2>
              <input
                value={songQuery}
                onChange={(e) => setSongQuery(e.target.value)}
                placeholder="Cari lagu SonicCloud yang sudah dipublikasikan..."
                className="w-full rounded-xl border border-black/10 bg-[#eae2d7] px-4 py-2.5 text-sm outline-none mb-4"
              />
              {catalog.length ? (
                <div>
                  {catalog.map((s) => (
                    <div className="data-row" key={s.id}>
                      <div className="min-w-0">
                        <b className="block truncate">{s.title}</b>
                        <span className="text-xs text-muted">
                          {s.artist} · {s.genre} · {formatDuration(s.durationSeconds)}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          className="button button-primary button-small"
                          disabled={!canControl}
                          onClick={() => play(s)}
                        >
                          <Play size={13} fill="currentColor" /> Putar
                        </button>
                        <button
                          className="button button-outline button-small"
                          disabled={!canControl}
                          onClick={() => addToQueue(s)}
                        >
                          <Plus size={13} /> Antre
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted-note">Tidak ada lagu published yang tersedia.</p>
              )}
            </div>
          </div>
        </div>
      </>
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

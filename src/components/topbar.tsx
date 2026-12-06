"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Check,
  ChevronDown,
  Crown,
  ExternalLink,
  Link2,
  LogOut,
  Plus,
  Radio,
  Search,
  Settings2,
  Shield,
  Users,
  UserX,
} from "lucide-react";
import { usePlayer } from "@/components/player-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { RightPanelToggle } from "@/components/queue-chat-panel";

type TopbarUser = {
  displayName?: string | null;
  email?: string | null;
  avatarUrl?: string | null;
  role?: string;
} | null;

export function Topbar({ user }: { user: TopbarUser }) {
  const pathname = usePathname();
  const {
    party,
    partyMember,
    partyConnected,
    clockRttMs,
    leaveParty,
    sendPartyControl,
  } = usePlayer();

  const [expanded, setExpanded] = useState(false);
  const [showAllMembers, setShowAllMembers] = useState(false);
  const [copied, setCopied] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExpanded(false);
        setShowAllMembers(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setExpanded(false);
        setShowAllMembers(false);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [expanded]);

  const initial = (user?.displayName || user?.email || "U").slice(0, 1).toUpperCase();
  const isPartyActive = Boolean(party);
  const isExpanded = isPartyActive && expanded;

  const isHost = Boolean(partyMember?.isHost);
  const hostMember = party?.members.find((m) => m.isHost);
  const hostName = hostMember?.displayName || "Host";
  const onlineCount = party ? party.members.filter((m) => m.connected).length : 0;
  const visibleMembers = party ? party.members.slice(0, 4) : [];
  const overflowCount = party ? Math.max(0, party.members.length - visibleMembers.length) : 0;

  function resolveMemberAvatar(m: { memberId: string; avatarUrl?: string | null }) {
    if (m.avatarUrl) return m.avatarUrl;
    if (m.memberId === partyMember?.memberId && user?.avatarUrl) return user.avatarUrl;
    return null;
  }

  function copyInvite() {
    if (!party) return;
    const url = `${window.location.origin}/party/${party.code}`;
    navigator.clipboard?.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <header ref={headerRef} className={`topbar ${isExpanded ? "is-space-expanded" : ""}`}>
      <div className="topbar-row">
        {/* Left: Brand OR Expanded/Minimalist Space Title */}
        {isPartyActive && party ? (
          <button
            ref={triggerRef}
            type="button"
            className="topbar-space-trigger"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={isExpanded}
            aria-controls="topbar-space-panel"
            aria-label={isExpanded ? "Perkecil panel Space" : "Perbesar panel Space"}
          >
            <span className="topbar-space-title-group">
              <span className={`topbar-space-name ${isExpanded ? "is-large" : ""}`}>
                Party {party.code}
              </span>
              <span className="topbar-space-status-pill">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    partyConnected ? "bg-[var(--key-color)]" : "bg-[var(--text-tertiary)]"
                  }`}
                />
                {party.hostOnlyControl ? "Khusus Host" : "Kolaboratif"}
              </span>
            </span>

            {!isExpanded && (
              <span className="hidden sm:inline-flex items-center gap-2 ml-1">
                <span className="flex -space-x-1.5">
                  {visibleMembers.slice(0, 3).map((m) => {
                    const src = resolveMemberAvatar(m);
                    return (
                      <span
                        key={m.memberId}
                        className="topbar-space-mini-avatar"
                        title={m.displayName}
                      >
                        {src ? (
                          <img
                            src={src}
                            alt={m.displayName}
                            className="h-full w-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          m.displayName.slice(0, 1).toUpperCase()
                        )}
                      </span>
                    );
                  })}
                </span>
                <span className="text-[11px] font-semibold text-muted tabular-nums">
                  {onlineCount}/{party.maxMembers}
                </span>
              </span>
            )}

            <ChevronDown
              size={15}
              className={`text-muted shrink-0 transition-transform duration-300 ${
                isExpanded ? "rotate-180" : ""
              }`}
            />
          </button>
        ) : (
          <div>
            <span className="eyebrow">SOCIAL MUSIC WEB</span>
            <div className="topbar-title">SonicCloud</div>
          </div>
        )}

        {/* Right: Minimalist Topbar Actions */}
        <div className="topbar-actions">
          {!isPartyActive && !pathname.startsWith("/party") && (
            <Link href="/party" className="topbar-space-idle" title="Buka Ruang Dengar Bareng">
              <Radio size={13} className="text-[var(--key-color)]" />
              <span>Space</span>
            </Link>
          )}
          <Link href="/search" className="top-search">
            <Search size={14} className="shrink-0" />
            <span>Cari lagu...</span>
          </Link>
          <ThemeToggle />
          <RightPanelToggle />
          {user ? (
            <>
              <Link
                href="/playlists"
                className="button button-primary button-small hidden sm:inline-flex whitespace-nowrap shrink-0"
              >
                <Plus size={14} className="shrink-0" /> Buat Playlist
              </Link>
              <Link
                href="/profile"
                className="avatar overflow-hidden"
                title={user.displayName || "Profil"}
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName || "Profil"}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  initial
                )}
              </Link>
            </>
          ) : (
            <Link href="/login" className="button button-outline button-small">
              Masuk
            </Link>
          )}
        </div>
      </div>

      {/* Dynamic Downward Expandable Space Area (Matches Reference Card) */}
      {isPartyActive && party && (
        <div id="topbar-space-panel" className="topbar-space-expand" aria-hidden={!isExpanded}>
          <div className="topbar-space-expand-inner">
            <p className="text-[13.5px] text-muted leading-snug mt-0.5">
              Host: <b className="text-[var(--text-primary)] font-semibold">{hostName}</b> ·{" "}
              {party.hostOnlyControl
                ? "Hanya host yang dapat mengontrol pemutaran"
                : "Semua anggota dapat menambahkan lagu ke antrean"}
              {clockRttMs !== null ? ` · ${clockRttMs} ms` : ""}
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3 mt-3.5">
              <div className="flex flex-wrap items-center gap-3">
                {/* Stacked Member Profile Avatars + "+N" pill */}
                <button
                  type="button"
                  onClick={() => setShowAllMembers((v) => !v)}
                  className="flex items-center -space-x-2 cursor-pointer bg-transparent border-0 p-0"
                  title="Lihat semua profil anggota party"
                >
                  {visibleMembers.map((m) => {
                    const src = resolveMemberAvatar(m);
                    return (
                      <span
                        key={m.memberId}
                        className="topbar-space-member-avatar"
                        title={`${m.displayName}${m.isHost ? " (Host)" : ""}`}
                      >
                        {src ? (
                          <img
                            src={src}
                            alt={m.displayName}
                            className="h-full w-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          m.displayName.slice(0, 1).toUpperCase()
                        )}
                      </span>
                    );
                  })}
                  {overflowCount > 0 ? (
                    <span className="topbar-space-member-overflow">+{overflowCount}</span>
                  ) : (
                    <span className="topbar-space-member-overflow">
                      {onlineCount}/{party.maxMembers}
                    </span>
                  )}
                </button>

                {/* Salin Tautan Pill Button */}
                <button
                  type="button"
                  className="topbar-space-action-pill"
                  onClick={copyInvite}
                >
                  {copied ? <Check size={14} /> : <Link2 size={14} />}
                  <span>{copied ? "Tautan Disalin!" : "Salin Tautan"}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="button button-outline button-small"
                  onClick={() => setShowAllMembers((v) => !v)}
                >
                  {isHost ? <Settings2 size={13} /> : <Users size={13} />}
                  <span>{showAllMembers ? "Sembunyikan" : "Anggota & Pengaturan"}</span>
                </button>
                {!pathname.startsWith("/party") && (
                  <Link
                    href="/party"
                    className="button button-primary button-small"
                    onClick={() => setExpanded(false)}
                  >
                    <ExternalLink size={13} />
                    <span>Buka Ruang</span>
                  </Link>
                )}
                <button
                  type="button"
                  className="button button-outline button-small"
                  onClick={() => {
                    setExpanded(false);
                    setShowAllMembers(false);
                    void leaveParty();
                  }}
                >
                  <LogOut size={13} />
                  <span>Keluar</span>
                </button>
              </div>
            </div>

            {/* Detailed Member Profiles + Host Settings inside Expanded Topbar */}
            <div className={`topbar-space-roster ${showAllMembers ? "is-open" : ""}`}>
              <div className="topbar-space-roster-inner">
                <div className="border-t border-[var(--divider)] mt-4 pt-3.5 grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold tracking-wide text-muted flex items-center gap-1.5">
                      <Users size={12} /> PROFIL ANGGOTA ({party.members.length}/{party.maxMembers})
                    </div>
                    <div className="space-y-1.5 max-h-[190px] overflow-y-auto pr-1">
                      {party.members.map((m) => {
                        const src = resolveMemberAvatar(m);
                        return (
                          <div className="space-member-row" key={m.memberId}>
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="avatar overflow-hidden shrink-0"
                                style={{ width: 32, height: 32 }}
                              >
                                {src ? (
                                  <img
                                    src={src}
                                    alt={m.displayName}
                                    className="h-full w-full object-cover"
                                    referrerPolicy="no-referrer"
                                  />
                                ) : (
                                  m.displayName.slice(0, 1).toUpperCase()
                                )}
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <b className="truncate text-xs">
                                    {m.displayName}
                                    {m.memberId === partyMember?.memberId ? " (Kamu)" : ""}
                                  </b>
                                  {m.isHost && (
                                    <span className="inline-flex items-center gap-0.5 rounded-full bg-[rgba(181,87,60,0.14)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--key-color)]">
                                      <Crown size={9} /> Host
                                    </span>
                                  )}
                                </div>
                                <span className="text-[11px] text-muted">
                                  {m.connected ? "Online" : "Grace period"}
                                </span>
                              </div>
                            </div>
                            {isHost && !m.isHost && (
                              <button
                                type="button"
                                className="small-action"
                                title={`Keluarkan ${m.displayName}`}
                                onClick={() =>
                                  sendPartyControl("kick", { targetMemberId: m.memberId })
                                }
                              >
                                <UserX size={14} />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {isHost && (
                    <div className="space-y-2.5">
                      <div className="text-[11px] font-bold tracking-wide text-muted flex items-center gap-1.5">
                        <Shield size={12} /> PENGATURAN HOST
                      </div>
                      <label className="checkbox-label text-xs">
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
                          className="rounded-lg border border-[var(--divider)] bg-[var(--neu-surface-inset)] px-2.5 py-1 text-xs"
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
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}

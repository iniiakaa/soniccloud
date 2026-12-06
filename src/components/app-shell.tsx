import Link from "next/link";
import type { ReactNode } from "react";
import { getSessionUser } from "@/lib/go-api";
import { AudioPlayer } from "@/components/audio-player";
import { SidebarNav } from "@/components/sidebar-nav";
import { SignOutButton } from "@/components/sign-out-button";
import { LogIn, Plus, Search } from "lucide-react";

export async function AppShell({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  const initial = (user?.displayName || user?.email || "U").slice(0, 1).toUpperCase();

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark">♫</span>
          <span className="min-w-0 leading-tight">
            <span className="block">
              Sonic<span className="brand-accent">Cloud</span>
            </span>
            <small className="block text-[10px] font-medium text-muted">
              via YouTube Music
            </small>
          </span>
        </Link>

        <SidebarNav isAdmin={user?.role === "ADMIN"} />

        <div className="sidebar-bottom">
          <div className="mb-1 flex items-center justify-between rounded-xl px-2.5 py-2 text-[11px] bg-[#eae2d7]/70 text-muted">
            <span className="flex items-center gap-1.5 font-medium">
              <span className="inline-block h-2 w-2 rounded-full bg-[#1f8a5b]" />
              Innertube Sync
            </span>
            <span className="font-semibold text-[#241f1b]">Aktif</span>
          </div>
          {user ? (
            <>
              <Link href="/profile" className="profile-chip">
                <span className="avatar">{initial}</span>
                <span className="min-w-0">
                  <b className="block truncate">{user.displayName || "Pengguna"}</b>
                  <small>{user.role === "ADMIN" ? "Administrator" : "Host & Pendengar"}</small>
                </span>
              </Link>
              <SignOutButton />
            </>
          ) : (
            <Link href="/login" className="login-link">
              <LogIn size={17} /> <span>Masuk / Daftar</span>
            </Link>
          )}
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div>
            <span className="eyebrow">SOCIAL MUSIC WEB</span>
            <div className="topbar-title">SonicCloud</div>
          </div>
          <div className="topbar-actions">
            <Link href="/search" className="top-search">
              <Search size={15} />
              <span>Cari lagu atau genre...</span>
            </Link>
            {user ? (
              <>
                <Link href="/playlists" className="button button-primary button-small hidden sm:inline-flex">
                  <Plus size={14} /> Buat Playlist
                </Link>
                <Link href="/profile" className="avatar" title={user.displayName}>
                  {initial}
                </Link>
              </>
            ) : (
              <Link href="/login" className="button button-outline button-small">
                Masuk
              </Link>
            )}
          </div>
        </header>
        <div className="page-content">{children}</div>
        <div className="bottom-spacer" />
      </main>
      <AudioPlayer />
    </div>
  );
}

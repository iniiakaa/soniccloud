import Link from "next/link";
import type { ReactNode } from "react";
import { getSessionUser } from "@/lib/go-api";
import { AudioPlayer } from "@/components/audio-player";
import { SidebarNav } from "@/components/sidebar-nav";
import { SignOutButton } from "@/components/sign-out-button";
import { LogIn, Search } from "lucide-react";

export async function AppShell({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  const initial = (user?.displayName || user?.email || "U").slice(0, 1).toUpperCase();

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark">♫</span>
          <span>
            Sonic<span className="brand-accent">Cloud</span>
          </span>
        </Link>

        <SidebarNav isAdmin={user?.role === "ADMIN"} />

        <div className="sidebar-bottom">
          {user ? (
            <>
              <Link href="/profile" className="profile-chip">
                <span className="avatar">{initial}</span>
                <span className="min-w-0">
                  <b className="block truncate">{user.displayName || "Pengguna"}</b>
                  <small>{user.role === "ADMIN" ? "Administrator" : "Pengguna"}</small>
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
            <span className="eyebrow">SONICCLOUD</span>
            <div className="topbar-title">Music &amp; Listen Together</div>
          </div>
          <div className="topbar-actions">
            <Link href="/search" className="top-search">
              <Search size={15} />
              <span>Cari lagu atau YouTube Music...</span>
            </Link>
            {user ? (
              <Link href="/profile" className="avatar" title={user.displayName}>
                {initial}
              </Link>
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

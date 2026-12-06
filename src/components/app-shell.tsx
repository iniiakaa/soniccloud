import Link from "next/link";
import type { ReactNode } from "react";
import { getSessionUser } from "@/lib/go-api";
import { AudioPlayer } from "@/components/audio-player";
import { QueueChatPanel } from "@/components/queue-chat-panel";
import { SidebarNav } from "@/components/sidebar-nav";
import { SignOutButton } from "@/components/sign-out-button";
import { Topbar } from "@/components/topbar";
import { AudioWaveform, LogIn } from "lucide-react";

export async function AppShell({ children }: { children: ReactNode }) {
  const user = await getSessionUser();
  const initial = (user?.displayName || user?.email || "U").slice(0, 1).toUpperCase();

  return (
    <div className="app-frame">
      <aside className="sidebar">
        <Link href="/" className="brand">
          <span className="brand-mark">
            <AudioWaveform size={17} strokeWidth={2.2} />
          </span>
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
          <div className="sidebar-codec-pill">
            <span className="flex items-center gap-1.5 font-medium text-muted">
              <span className="inline-block h-2 w-2 rounded-full bg-[var(--key-color)]" />
              Opus 160k
            </span>
            <span className="font-semibold tabular-nums">48 kHz</span>
          </div>
          {user ? (
            <>
              <Link href="/profile" className="profile-chip">
                <span className="avatar overflow-hidden">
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
                </span>
                <span className="min-w-0">
                  <b className="block truncate">{user.displayName || "Pengguna"}</b>
                  <small>{user.role === "ADMIN" ? "Administrator" : "Host & Pendengar"}</small>
                </span>
              </Link>
              <SignOutButton />
            </>
          ) : (
            <Link href="/login" className="login-link">
              <LogIn size={17} strokeWidth={1.85} /> <span>Masuk / Daftar</span>
            </Link>
          )}
        </div>
      </aside>

      <main className="main-area">
        <Topbar user={user} />
        <div className="page-content">{children}</div>
        <footer className="mt-10 border-t border-[var(--divider)] px-6 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
          <span>© 2026 SonicCloud Social Music Web</span>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/" className="hover:underline">
              Home
            </Link>
            <Link href="/privacy" className="hover:underline">
              Privacy Policy
            </Link>
            <Link href="/terms" className="hover:underline">
              Terms of Service
            </Link>
          </div>
        </footer>
        <div className="bottom-spacer" />
      </main>
      <AudioPlayer />
      <QueueChatPanel isAuthenticated={Boolean(user)} />
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AudioLines,
  Clock3,
  Heart,
  House,
  ListMusic,
  Search,
  ShieldCheck,
} from "lucide-react";

const primaryLinks = [
  { href: "/", label: "Beranda", icon: House },
  { href: "/search", label: "Cari Musik", icon: Search },
  { href: "/party", label: "Listen Together", icon: AudioLines },
];

const libraryLinks = [
  { href: "/playlists", label: "Playlist", icon: ListMusic },
  { href: "/favorites", label: "Favorit", icon: Heart, fillActive: true },
  { href: "/history", label: "Riwayat", icon: Clock3 },
];

export function SidebarNav({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="sidebar-scroll">
      <nav className="sidebar-nav" aria-label="Utama">
        {primaryLinks.map(({ href, label, icon: Icon }) => {
          const active = isActive(href);
          return (
            <Link href={href} key={href} aria-current={active ? "page" : undefined}>
              <Icon size={18} strokeWidth={active ? 2.15 : 1.75} />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="sidebar-label">Koleksi</div>
      <nav className="sidebar-nav" aria-label="Koleksi">
        {libraryLinks.map(({ href, label, icon: Icon, fillActive }) => {
          const active = isActive(href);
          return (
            <Link href={href} key={href} aria-current={active ? "page" : undefined}>
              <Icon
                size={18}
                strokeWidth={active ? 2.15 : 1.75}
                fill={active && fillActive ? "currentColor" : "none"}
              />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      {isAdmin && (
        <>
          <div className="sidebar-label">Administrasi</div>
          <nav className="sidebar-nav" aria-label="Administrasi">
            <Link href="/admin" aria-current={isActive("/admin") ? "page" : undefined}>
              <ShieldCheck size={18} strokeWidth={isActive("/admin") ? 2.15 : 1.75} />
              <span>Dashboard Admin</span>
            </Link>
          </nav>
        </>
      )}
    </div>
  );
}

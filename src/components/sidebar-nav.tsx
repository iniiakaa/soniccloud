"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Heart,
  History,
  Home,
  Library,
  ListMusic,
  Radio,
  Search,
  Shield,
  Upload,
} from "lucide-react";

const primaryLinks = [
  { href: "/", label: "Beranda", icon: Home },
  { href: "/search", label: "Cari Musik", icon: Search },
  { href: "/party", label: "Listen Together", icon: Radio },
];

const libraryLinks = [
  { href: "/playlists", label: "Playlist", icon: ListMusic },
  { href: "/favorites", label: "Favorit", icon: Heart },
  { href: "/history", label: "Riwayat", icon: History },
];

const creatorLinks = [
  { href: "/upload", label: "Upload Musik", icon: Upload },
  { href: "/my-music", label: "Musik Saya", icon: Library },
];

export function SidebarNav({ isAdmin }: { isAdmin: boolean }) {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="sidebar-scroll">
      <nav className="sidebar-nav" aria-label="Utama">
        {primaryLinks.map(({ href, label, icon: Icon }) => (
          <Link href={href} key={href} aria-current={isActive(href) ? "page" : undefined}>
            <Icon size={18} strokeWidth={1.9} />
            <span>{label}</span>
          </Link>
        ))}
      </nav>

      <div className="sidebar-label">Koleksi</div>
      <nav className="sidebar-nav" aria-label="Koleksi">
        {libraryLinks.map(({ href, label, icon: Icon }) => (
          <Link href={href} key={href} aria-current={isActive(href) ? "page" : undefined}>
            <Icon size={18} strokeWidth={1.9} />
            <span>{label}</span>
          </Link>
        ))}
      </nav>

      <div className="sidebar-label">Kreator</div>
      <nav className="sidebar-nav" aria-label="Kreator">
        {creatorLinks.map(({ href, label, icon: Icon }) => (
          <Link href={href} key={href} aria-current={isActive(href) ? "page" : undefined}>
            <Icon size={18} strokeWidth={1.9} />
            <span>{label}</span>
          </Link>
        ))}
      </nav>

      {isAdmin && (
        <>
          <div className="sidebar-label">Administrasi</div>
          <nav className="sidebar-nav" aria-label="Administrasi">
            <Link href="/admin" aria-current={isActive("/admin") ? "page" : undefined}>
              <Shield size={18} strokeWidth={1.9} />
              <span>Dashboard Admin</span>
            </Link>
          </nav>
        </>
      )}
    </div>
  );
}

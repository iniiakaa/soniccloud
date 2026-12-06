import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy | SonicCloud Social Music Web",
  description:
    "Kebijakan Privasi (Privacy Policy) SonicCloud Social Music Web terkait autentikasi Google OAuth 2.0 dan penggunaan YouTube Data API v3.",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="w-full space-y-4">
      <div>
        <span className="eyebrow">LEGAL &amp; TRANSPARENCY</span>
        <h1 className="page-title">Privacy Policy / Kebijakan Privasi</h1>
        <p className="page-subtitle">
          Berlaku untuk layanan SonicCloud Social Music Web · Diperbarui 6 Desember 2026
        </p>
      </div>

      <div className="panel w-full space-y-6 p-6 md:p-8 text-sm md:text-base leading-relaxed">
        <section className="space-y-2.5">
          <h2 className="panel-title">1. Informasi yang Kami Kumpulkan</h2>
          <p>
            Saat Anda masuk menggunakan Akun Google atau membuat akun di SonicCloud Social Music
            Web, kami memproses informasi berikut sesuai izin yang Anda berikan:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-muted">
            <li>
              <strong>Data Profil Google (openid, email, profile):</strong> ID unik Google (`sub`),
              alamat email, nama tampilan, dan URL foto profil untuk membuat sesi akun Anda di
              SonicCloud.
            </li>
            <li>
              <strong>Data YouTube Baca-Saja (youtube.readonly):</strong> Daftar playlist YouTube
              milik Anda serta daftar video musik yang Anda sukai di YouTube agar dapat ditampilkan
              dan diputar langsung di halaman Playlist dan Riwayat SonicCloud.
            </li>
            <li>
              <strong>Aktivitas SonicCloud:</strong> Playlist yang Anda buat di SonicCloud, daftar
              lagu favorit, serta riwayat lagu yang diputar pada akun Anda.
            </li>
          </ul>
        </section>

        <section className="space-y-2.5 border-t border-[var(--divider)] pt-5">
          <h2 className="panel-title">2. Cara Kami Menggunakan Data</h2>
          <p className="text-muted">
            Data yang diakses melalui Google OAuth dan YouTube Data API v3 hanya digunakan untuk
            menyediakan dan meningkatkan fitur pemutar musik, sinkronisasi playlist YouTube
            pribadi, tampilan profil pengguna, dan pengalaman Listen Together di dalam aplikasi
            SonicCloud. SonicCloud tidak menjual, menyewakan, atau membagikan data pribadi maupun
            token akses Google Anda kepada pengiklan atau pihak ketiga mana pun.
          </p>
          <p className="text-muted">
            Penggunaan dan pengiriman informasi yang diterima dari Google API oleh SonicCloud
            mematuhi{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--key-color)] underline"
            >
              Google API Services User Data Policy
            </a>
            , termasuk persyaratan <em>Limited Use</em>.
          </p>
        </section>

        <section className="space-y-2.5 border-t border-[var(--divider)] pt-5">
          <h2 className="panel-title">3. Penyimpanan Token &amp; Keamanan</h2>
          <p className="text-muted">
            Token akses dan refresh token Google OAuth disimpan di basis data server SonicCloud
            hanya untuk mengambil playlist dan daftar lagu disukai saat Anda mengakses halaman
            terkait. Sesi login dikelola melalui cookie HTTP-only yang aman.
          </p>
        </section>

        <section className="space-y-2.5 border-t border-[var(--divider)] pt-5">
          <h2 className="panel-title">4. Pencabutan Akses &amp; Penghapusan Data</h2>
          <p className="text-muted">
            Anda dapat mencabut akses SonicCloud ke akun Google Anda kapan saja melalui halaman{" "}
            <a
              href="https://myaccount.google.com/permissions"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--key-color)] underline"
            >
              Google Account Permissions
            </a>
            . Untuk permintaan penghapusan akun atau data lokal SonicCloud, hubungi administrator
            layanan melalui email admin aplikasi.
          </p>
        </section>

        <div className="flex flex-wrap gap-3 border-t border-[var(--divider)] pt-5 text-xs">
          <Link href="/" className="button button-outline button-small">
            Kembali ke Beranda
          </Link>
          <Link href="/terms" className="button button-outline button-small">
            Lihat Terms of Service
          </Link>
        </div>
      </div>
    </div>
  );
}

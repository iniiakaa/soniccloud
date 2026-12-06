import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service | SonicCloud Social Music Web",
  description:
    "Ketentuan Layanan (Terms of Service) untuk penggunaan aplikasi SonicCloud Social Music Web.",
};

export default function TermsOfServicePage() {
  return (
    <div className="w-full space-y-4">
      <div>
        <span className="eyebrow">LEGAL &amp; USAGE</span>
        <h1 className="page-title">Terms of Service / Ketentuan Layanan</h1>
        <p className="page-subtitle">
          Berlaku untuk layanan SonicCloud Social Music Web · Diperbarui 6 Desember 2026
        </p>
      </div>

      <div className="panel w-full space-y-6 p-6 md:p-8 text-sm md:text-base leading-relaxed">
        <section className="space-y-2.5">
          <h2 className="panel-title">1. Penerimaan Ketentuan</h2>
          <p className="text-muted">
            Dengan mengakses atau menggunakan SonicCloud Social Music Web, termasuk fitur masuk
            dengan Google, pemutar audio, manajemen playlist, serta Party Sync (Listen Together),
            Anda menyetujui Ketentuan Layanan ini dan{" "}
            <Link href="/privacy" className="text-[var(--key-color)] underline">
              Kebijakan Privasi
            </Link>{" "}
            kami.
          </p>
        </section>

        <section className="space-y-2.5 border-t border-[var(--divider)] pt-5">
          <h2 className="panel-title">2. Layanan Pihak Ketiga (Google &amp; YouTube)</h2>
          <p className="text-muted">
            SonicCloud menggunakan Google OAuth 2.0 dan YouTube Data API v3 untuk menampilkan
            katalog musik, playlist YouTube Anda, serta daftar lagu yang Anda sukai. Dengan
            menggunakan fitur terintegrasi YouTube pada aplikasi ini, Anda juga terikat pada{" "}
            <a
              href="https://www.youtube.com/t/terms"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--key-color)] underline"
            >
              YouTube Terms of Service
            </a>{" "}
            dan{" "}
            <a
              href="https://policies.google.com/privacy"
              target="_blank"
              rel="noreferrer"
              className="text-[var(--key-color)] underline"
            >
              Google Privacy Policy
            </a>
            .
          </p>
        </section>

        <section className="space-y-2.5 border-t border-[var(--divider)] pt-5">
          <h2 className="panel-title">3. Akun Pengguna &amp; Penggunaan Wajar</h2>
          <ul className="list-disc pl-5 space-y-1.5 text-muted">
            <li>
              Anda bertanggung jawab menjaga kerahasiaan akun serta aktivitas pada sesi Party Sync
              yang Anda buat atau ikuti.
            </li>
            <li>
              Dilarang menyalahgunakan API, melakukan scraping otomatis, mengganggu ketersediaan
              server, atau menggunakan layanan untuk tujuan yang melanggar hukum.
            </li>
            <li>
              Administrator SonicCloud berhak menonaktifkan akun yang melanggar ketentuan
              penggunaan wajar.
            </li>
          </ul>
        </section>

        <section className="space-y-2.5 border-t border-[var(--divider)] pt-5">
          <h2 className="panel-title">4. Penafian Layanan</h2>
          <p className="text-muted">
            SonicCloud disediakan apa adanya (&ldquo;as is&rdquo;) untuk tujuan streaming musik
            sosial dan pembelajaran. Ketersediaan katalog lagu bergantung pada layanan Google /
            YouTube dan koneksi jaringan masing-masing pengguna.
          </p>
        </section>

        <div className="flex flex-wrap gap-3 border-t border-[var(--divider)] pt-5 text-xs">
          <Link href="/" className="button button-outline button-small">
            Kembali ke Beranda
          </Link>
          <Link href="/privacy" className="button button-outline button-small">
            Lihat Privacy Policy
          </Link>
        </div>
      </div>
    </div>
  );
}

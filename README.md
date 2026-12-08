# SonicCloud — Social Music Web

Platform streaming musik sosial dan **Listen Together (Party Sync)** berbasis **Next.js 16 (App Router)**, **Go 1.27 Backend**, dan **PostgreSQL (Prisma 7)** yang terhubung dengan **Google OAuth 2.0**, **YouTube Music InnerTube / YouTube Data API v3**, **LRCLIB**, serta **Google AI Studio (Gemini)** untuk **Sonic AI DJ**.

## Fitur Utama
- **Streaming & Katalog Live YouTube Music**: Pencarian lagu/genre, profil artis & diskografi album/single (`/artist/[name]`), Radio Autoplay (`RDAMVM`), **Auto-Fallback Embeddable Audio** saat video resmi diblokir label, lirik karaoke progresif 60 FPS, dan pemutar layar penuh dengan animasi transisi FLIP.
- **Sonic AI DJ & Smart Queue**: Kurasi antrean musik berbasis **Google AI Studio (Gemini)** khusus pengguna login dengan **3-Layer Music-Only Guardrails**, default 5 lagu (mendukung permintaan jumlah alami hingga 15 lagu), verifikasi paralel ke InnerTube, tersedia di tab **AI** panel kanan, perintah **`/ai`** di Obrolan Party, serta penambahan massal (`queueAddBatch`).
- **Akun Google & Koleksi**: Login OAuth 2.0 Google (`openid`, `email`, `profile`, `youtube.readonly`) untuk mengakses playlist YouTube pribadi dan lagu yang disukai, dilengkapi unggah foto profil kustom (`GET /api/avatars/{id}`).
- **Listen Together / Party Sync**: Sinkronisasi pemutaran real-time via WebSocket (`anchor clock` +350ms lead time), **Antrean & Vote terbanyak naik**, **Obrolan langsung**, serta **Topbar Space** yang dapat melebar dinamis ke bawah.
- **Desain Monokrom & Auto-DPI Scaling**: Tema Terang & Gelap monokrom dengan tipografi **SF Pro Display** ala Apple Music, transisi tema radial progresif, tata letak mobile responsif, serta *auto-zoom* otomatis untuk laptop Windows skala `125%`–`175%`.

## Dokumentasi Arsitektur
- [ARCHITECTURE.md](./ARCHITECTURE.md) — Dokumentasi teknis lengkap, diagram Mermaid, peta endpoint, dan keamanan.
- [presentasi-arsitektur.html](./presentasi-arsitektur.html) — Slide presentasi arsitektur interaktif (SVG + simulator alur data).
- [docs/ERD.md](./docs/ERD.md) — Ringkasan skema ERD 5 tabel inti PostgreSQL.

## Persyaratan
- Node.js 22+ & npm
- Go 1.24+ (direkomendasikan Go 1.27)
- PostgreSQL 15+

## Konfigurasi Lingkungan (`.env`)
Salin `.env.example` menjadi `.env` lalu isi variabel berikut:
- `DATABASE_URL`: Connection string PostgreSQL.
- `AUTH_SECRET`: Secret acak untuk penandatanganan sesi JWT (dan kunci fallback enkripsi token AES-256-GCM).
- `TOKEN_ENC_KEY` *(opsional)*: Kunci khusus untuk enkripsi token Google di database.
- `AUTH_URL`: Origin frontend (misalnya `http://localhost:3000`).
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL`: Kredensial OAuth 2.0 Web dari Google Cloud Console (aktifkan **YouTube Data API v3** dan daftarkan Redirect URI `http://localhost:3000/api/auth/google/callback`).
- `GEMINI_API_KEY`, `GEMINI_MODEL` *(opsional, default `gemini-flash-lite-latest`)*: Kunci API Google AI Studio untuk fitur **Sonic AI DJ**.

## Menjalankan Secara Lokal
```bash
# 1. Instal dependensi & sinkronkan skema database
npm install
npx prisma db push
npx prisma generate

# 2. Jalankan backend Go (http://localhost:8000)
npm run backend:dev

# 3. Jalankan frontend Next.js (http://localhost:3000)
npm run dev
```

## Pengujian & Verifikasi
```bash
# Backend Go
cd backend && go test -v ./... && go build .

# Frontend Next.js
npm run lint
npx tsc --noEmit
npm run build
```

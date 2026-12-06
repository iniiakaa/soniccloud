# SonicCloud — Social Music Web

Platform streaming musik sosial dan **Listen Together (Party Sync)** berbasis **Next.js (App Router)**, **Go Backend**, dan **PostgreSQL (Prisma)** yang terhubung dengan **Google OAuth 2.0** serta **YouTube Music / YouTube Data API v3**.

## Fitur Utama
- **Streaming & Katalog YouTube Music**: Pencarian lagu/genre, Radio Autoplay, lirik tersinkronisasi, dan pemutar layar penuh dengan animasi transisi FLIP.
- **Akun Google & Koleksi**: Login OAuth 2.0 Google (`openid`, `email`, `profile`, `youtube.readonly`) untuk mengakses playlist YouTube pribadi dan lagu yang disukai, dilengkapi unggah foto profil kustom (`GET /api/avatars/{id}`).
- **Listen Together / Party Sync**: Sinkronisasi pemutaran real-time via WebSocket (`anchor clock`), **Antrean & Vote terbanyak naik**, **Obrolan langsung**, serta **Topbar Space** yang dapat melebar dinamis ke bawah.
- **Tema Terang & Gelap**: Transisi radial progresif dengan palet hangat lembut.

## Persyaratan
- Node.js 20+ & npm
- Go 1.24+
- PostgreSQL 15+

## Konfigurasi Lingkungan (`.env`)
Salin `.env.example` menjadi `.env` lalu isi variabel berikut:
- `DATABASE_URL`: Connection string PostgreSQL.
- `AUTH_SECRET`: Secret acak untuk penandatanganan sesi JWT (dan kunci fallback enkripsi token AES-256-GCM).
- `TOKEN_ENC_KEY` *(opsional)*: Kunci khusus untuk enkripsi token Google di database.
- `AUTH_URL`: Origin frontend (misalnya `http://localhost:3000`).
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL`: Kredensial OAuth 2.0 Web dari Google Cloud Console (aktifkan **YouTube Data API v3** dan daftarkan Redirect URI `http://localhost:3000/api/auth/google/callback`).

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

# Dokumentasi Teknis & Arsitektur SonicCloud — Social Music Web

Dokumen ini menjelaskan secara menyeluruh seluruh aspek teknis **SonicCloud Social Music Web**: mulai dari tumpukan teknologi (*tech stack*), arsitektur sistem, pemetaan peran pengguna, skema basis data, hingga cara kerja detail setiap alur teknis dari aplikasi sampai ke browser pengguna.

---

## 1. Gambaran Umum & Aktor Pengguna

**SonicCloud** adalah aplikasi web streaming musik sosial (*Social Music Web*) yang menggabungkan katalog live **YouTube Music**, sinkronisasi koleksi pribadi **Akun Google**, serta fitur **Listen Together (Party Sync)** real-time lengkap dengan antrean kolaboratif (*voting*) dan obrolan langsung.

### Peran Pengguna (Actors)

| Peran | Hak Akses & Pengalaman |
|---|---|
| **Tamu (Guest)** | Menjelajahi beranda, melihat lagu trending & genre YouTube Music, mencari lagu, memutar audio secara lokal (mini player & layar penuh dengan lirik), melihat halaman publik `/privacy` & `/terms`. |
| **Pengguna Terdaftar (Email / Google)** | Semua akses Tamu + membuat/mengelola playlist SonicCloud, menyimpan favorit & riwayat putar per akun, mengunggah foto profil kustom, membuat/bergabung ke ruang Party. Jika login dengan Google, otomatis dapat mengakses **Playlist YouTube pribadi** dan **Lagu yang Disukai di YouTube**. |
| **Host Party** | Pembuat ruang Party (atau pewaris otomatis jika host sebelumnya keluar). Mengontrol pengaturan ruangan (`hostOnlyControl`, batas maksimal anggota 2–10 perangkat, mengeluarkan anggota/`kick`), serta mengontrol pemutaran & antrean. |
| **Anggota Party** | Bergabung lewat kode 6 karakter atau tautan undangan (`/party/[code]`). Mendengarkan musik tersinkronisasi secara real-time, mengirim pesan obrolan, memberi **vote** agar lagu naik urutan, serta ikut mengontrol pemutaran jika mode *Kolaboratif* aktif. |
| **Administrator (`ADMIN`)** | Akses penuh ke panel `/admin` dan `/admin/users` untuk memantau ringkasan sistem, membuat/mengubah/menonaktifkan akun pengguna. |

---

## 2. Tumpukan Teknologi (Technology Stack)

### Frontend (Web Client & BFF Proxy)
- **Framework**: Next.js `^16.0.0` (App Router + Turbopack, Server Components & Client Components)
- **UI Library**: React `^19.2.0` & React DOM `^19.2.0`
- **Bahasa**: TypeScript `^5.9.0`
- **Styling & Ikon**: Tailwind CSS `^4.0.0` (`@tailwindcss/postcss`), CSS Custom Properties (Tema Terang/Gelap), `lucide-react` `^0.468.0`
- **Audio & Animasi Browser**:
  - **YouTube IFrame Player API** (berjalan tersembunyi sebagai mesin pemutar audio persisten lintas halaman) + elemen `<audio>` fallback
  - **FLIP Morphing Animation** berbasis `getBoundingClientRect()`, `transform: translate3d/scale`, dan `clip-path`
  - **View Transitions API** untuk transisi tema terang ↔ gelap secara radial dari tombol toggle

### Backend (API & Real-Time Engine)
- **Bahasa & Runtime**: Go `1.27.0` dengan router standar `net/http` (`http.ServeMux`)
- **Database Driver**: `github.com/jackc/pgx/v5` `v5.13.0` (`pgxpool` connection pooling)
- **Real-Time WebSocket**: `github.com/gorilla/websocket` `v1.5.3`
- **Autentikasi & Kriptografi**:
  - `github.com/golang-jwt/jwt/v5` `v5.4.0` (JWT sesi HS256 di HTTP-only cookie)
  - `golang.org/x/crypto` `v0.59.0` (hashing password **Argon2id**)
  - Standard library `crypto/aes` & `crypto/cipher` (**AES-256-GCM** untuk enkripsi token Google di database)

### Basis Data & Schema Management
- **Database**: PostgreSQL (lokal maupun managed Railway)
- **Schema & Client Tooling**: Prisma `^7.0.0` (`@prisma/client`, `@prisma/adapter-pg`) untuk definisi skema, sinkronisasi (`prisma db push`), dan seeding admin.

### Integrasi Layanan Eksternal
- **Google OAuth 2.0**: Autentikasi pengguna (`openid`, `email`, `profile`) dan izin baca YouTube (`https://www.googleapis.com/auth/youtube.readonly`).
- **YouTube Data API v3**: Membaca playlist YouTube pribadi (`playlists.list`, `playlistItems.list`) dan video musik yang disukai (`videos.list?myRating=like`).
- **YouTube Music InnerTube API**: Mengambil katalog trending/charts, daftar genre & suasana (*moods*), pencarian musik, dan antrean *Radio Autoplay* secara live tanpa perlu menyimpan katalog lokal.
- **LRCLIB API**: Mengambil lirik tersinkronisasi (format LRC dengan stempel waktu) maupun lirik teks biasa untuk `FullScreenPlayer`.

---

## 3. Arsitektur Sistem Menyeluruh

Aplikasi memisahkan **lapisan presentasi/SSR (Next.js pada port `3000`)** dan **lapisan API + mesin real-time WebSocket (Go pada port `8000`)**. Semua permintaan REST `/api/*` dan `/invite/*` dari browser melewati **Next.js Rewrites** menuju Go backend agar tetap *same-origin* (cookie HTTP-only bekerja mulus tanpa masalah *cross-site cookie*), sementara koneksi WebSocket Party terhubung langsung ke endpoint `/ws/parties/{code}` di backend Go.

```mermaid
flowchart TD
    User["Pengguna (Browser Desktop / Mobile)"]

    subgraph Frontend["Next.js 16 App Router (:3000)"]
        SSR["Server Components & SSR<br/>(fetchGoApi meneruskan Cookie)"]
        Rewrite["Next.js Rewrites Proxy<br/>(/api/* & /invite/* -> GO_API_URL)"]
        ClientUI["Client UI & PlayerProvider<br/>(AppShell, Topbar, QueueChatPanel, AudioPlayer)"]
        YTIframe["Hidden YouTube IFrame Audio Engine"]
    end

    subgraph Backend["Go Backend Server (:8000)"]
        HTTPMux["HTTP ServeMux + CORS Middleware"]
        AuthSvc["Auth & Crypto Service<br/>(JWT, Argon2id, AES-256-GCM)"]
        Handlers["REST Handlers<br/>(Auth, Google OAuth, YouTube, Playlist, Fav, History, Admin)"]
        PartyEngine["In-Memory PartyStore & WebSocket Hub<br/>(Anchor Clock, Vote Queue, Chat, Rate Limiter)"]
    end

    subgraph Storage["PostgreSQL Database"]
        DB[("Tabel: users, playlists,<br/>playlist_songs, favorites,<br/>listening_history")]
    end

    subgraph External["Layanan Eksternal"]
        GoogleOAuth["Google OAuth 2.0 &<br/>YouTube Data API v3"]
        InnerTube["YouTube Music InnerTube API"]
        LRCLIB["LRCLIB Synced Lyrics API"]
    end

    User -->|"HTTP/HTTPS halaman"| SSR
    User -->|"Fetch /api/*"| Rewrite
    User -->|"WebSocket (soniccloud.v1)"| PartyEngine
    SSR -->|"Internal HTTP + Cookie"| HTTPMux
    Rewrite -->|"Proxy HTTP"| HTTPMux
    ClientUI --> YTIframe
    YTIframe -->|"Stream Audio VideoID"| External

    HTTPMux --> AuthSvc
    HTTPMux --> Handlers
    HTTPMux --> PartyEngine

    AuthSvc --> DB
    Handlers --> DB
    Handlers --> GoogleOAuth
    Handlers --> InnerTube
    Handlers --> LRCLIB
```

### 3.1 Topologi Cloud Nyata SonicCloud (Hybrid Cloud & Split-Plane)

Berbeda dari arsitektur *Client/Server* tradisional satu mesin, **SonicCloud** menerapkan **Hybrid Cloud Architecture dengan pemisahan 3 jalur trafik (*Split-Plane*)**:
1. **Control & API Plane (`HTTPS`)**: Permintaan halaman dan REST API mengalir lewat Railway Edge Proxy & Next.js Rewrites menuju Go Backend dan PostgreSQL.
2. **Real-Time Sync Plane (`WSS`)**: Sinkronisasi pemutaran Party, *vote* antrean, dan obrolan mengalir langsung lewat WebSocket (`soniccloud.v1`) ke Go `PartyStore` in-memory.
3. **Catalog & Media Plane (InnerTube + Direct CDN)**: Metadata lagu diambil Go Backend dari **YouTube Music InnerTube**, sedangkan **stream audio Opus** dan **cover** diambil langsung dari browser ke **YouTube Media CDN** (sehingga bandwidth server Railway sangat hemat).

```mermaid
flowchart BT
    subgraph Clients["1. Layer Klien (Multi-Device Browser)"]
        C1["Klien 1 (Host Party · React + YT IFrame)"]
        C2["Klien 2 (Anggota Party · ClockTracker)"]
        C3["Klien 3 (Pendengar Solo)"]
    end

    Net(("Jaringan Internet (HTTPS & WSS)"))

    subgraph Railway["2. Cloud Infrastructure (Railway)"]
        Router["Edge Proxy & Router (Railway Proxy + Next.js Rewrites)"]
        Admin["Cloud Admin (Railway Console & /admin)"]
        Node1["Compute Node 1 (Next.js 16 SSR & Web UI :3000)"]
        Node2["Compute Node 2 (Go 1.27 REST API & WS PartyHub :8000)"]
        Store[("Storage Node (Managed PostgreSQL · 5 Tabel)")]
    end

    subgraph ExternalCloud["3. External Cloud & Media Services"]
        InnerTube["YouTube Music InnerTube API (browse, search, next, oembed)"]
        GoogleAPI["Google Cloud OAuth 2.0 & YouTube Data API v3"]
        LRCLIB["LRCLIB Cloud (Synced LRC Lyrics)"]
        YTCDN["YouTube Media CDN (Opus Audio & i.ytimg.com)"]
    end

    C1 --> Net
    C2 --> Net
    C3 --> Net
    Net <-->|"HTTPS (SSR & /api/*)"| Router
    Net <-->|"WSS (/ws/parties/{code})"| Node2

    Admin --> Router
    Router <--> Node1
    Node1 <-->|"Internal Proxy (/api/*)"| Node2
    Node2 <-->|"pgxpool SQL"| Store

    Node2 <-->|"Metadata Katalog & Radio"| InnerTube
    Node2 <-->|"OAuth & Playlist Pribadi"| GoogleAPI
    Node2 <-->|"Query Lirik LRC"| LRCLIB

    C1 -.->|"Direct Audio Stream (Zero Server Proxy)"| YTCDN
    C2 -.->|"Direct Audio Stream (Synced Anchor)"| YTCDN
    C3 -.->|"Direct Audio Stream"| YTCDN
```

#### Pemetaan Komponen Cloud pada SonicCloud

| Komponen Arsitektur Cloud | Implementasi Nyata di SonicCloud |
|---|---|
| **Klien (Multi-Client)** | Browser Desktop/Mobile menjalankan React 19 UI, `PlayerProvider`, Hidden YouTube IFrame Player, `ClockTracker`, dan koneksi WebSocket. |
| **Jaringan** | Internet publik terenkripsi **HTTPS** (halaman & REST) dan **WSS** (Party Sync real-time `soniccloud.v1`). |
| **Edge Proxy & Router** | **Railway Edge Reverse Proxy** + **Next.js Rewrites (`next.config.ts`)** merutekan `/api/*` dan `/invite/*` ke backend internal (`GO_API_URL`) sambil menjaga cookie tetap *same-origin*. |
| **Cloud Admin** | **Railway Dashboard** (container, env vars, logs) + rute **`/admin`** di SonicCloud (`RequireAdmin`). |
| **Compute Node 1** | Container **Next.js 16 (`:3000`)** untuk Server-Side Rendering (`fetchGoApi`), aset statis `public/`, dan lapisan UI 3 kolom. |
| **Compute Node 2** | Container **Go Backend (`:8000`)** untuk REST API, Auth (JWT/Argon2id/AES-256-GCM), InnerTube client + TTL cache, LRCLIB, dan in-memory `PartyStore` WebSocket Hub. |
| **Storage Node** | **Managed PostgreSQL** menyimpan `users`, `playlists`, `playlist_songs`, `favorites`, `listening_history`, dan `custom_avatar_url` (disajikan ringan via `/api/avatars/{id}`). |
| **YouTube InnerTube & Media CDN** | **InnerTube** menyuplai katalog/genre/search/radio ke Go Backend; **YouTube Media CDN** menyalurkan audio Opus & thumbnail langsung ke browser klien tanpa melewati server Railway. |

---

### 3.2 Topologi Khusus Integrasi InnerTube (`YouTubeHandler`)

SonicCloud menggunakan **YouTube Music InnerTube API** secara langsung di [youtube.go](file:///f:/CloudComputing/soniccloud/backend/internal/handlers/youtube.go) agar katalog musik, kategori suasana/genre, pencarian, dan Radio Autoplay selalu hidup (*real-time*) tanpa memerlukan penyimpanan file audio lokal.

```mermaid
flowchart LR
    subgraph Trigger["Permintaan dari Klien / SSR"]
        T1["GET /api/songs (Trending Charts)"]
        T2["GET /api/genres (Genre & Suasana)"]
        T3["GET /api/youtube/search (Cari / Paste URL)"]
        T4["GET /api/youtube/radio (Radio Autoplay)"]
    end

    subgraph GoYT["Go Backend — YouTubeHandler"]
        Cache{"In-Memory RWMutex Cache (Charts 10m · Genres 15m)"}
        Client["InnerTube HTTP Client (Timeout 10s)"]
        Parser["Recursive JSON Walker (Music / Search / Genres / Radio DTO)"]
    end

    subgraph IT["Google YouTube InnerTube Endpoints"]
        B1["POST music.youtube.com/youtubei/v1/browse (WEB_REMIX: FEmusic_charts & moods)"]
        B2["POST .../youtubei/v1/search (WEB_REMIX music & WEB fallback)"]
        B3["POST music.youtube.com/youtubei/v1/next (playlistId: RDAMVM+videoId, isAudioOnly)"]
        B4["GET www.youtube.com/oembed (Resolusi URL youtube.com / youtu.be)"]
    end

    subgraph Playback["Playback di Browser (Direct Media Plane)"]
        JSON["Lightweight JSON (~1 KB: yt:videoId, title, artist, duration)"]
        Iframe["Hidden YouTube IFrame Player (loadVideoById)"]
        CDN["YouTube Media CDN (Opus Audio) & i.ytimg.com (Cover Art)"]
    end

    T1 --> Cache
    T2 --> Cache
    T3 --> Client
    T4 --> Client

    Cache -->|"Cache Hit (Instan)"| JSON
    Cache -->|"Cache Miss"| Client

    Client -->|"Charts & Genres"| B1
    Client -->|"Search Music / All"| B2
    Client -->|"Radio Next Track"| B3
    Client -->|"Direct YouTube URL"| B4

    B1 --> Parser
    B2 --> Parser
    B3 --> Parser
    B4 --> Parser

    Parser -->|"Simpan Cache"| Cache
    Parser --> JSON
    JSON --> Iframe
    Iframe <-->|"Direct Audio & Cover Stream"| CDN
```

#### Detail Teknis Jalur InnerTube
1. **Identitas Client**: Permintaan musik memakai `clientName: "WEB_REMIX"` (`music.youtube.com/youtubei/v1/*`) agar hasil terfokus pada lagu YouTube Music; pencarian video umum (`mode=all`) memakai `clientName: "WEB"` (`www.youtube.com/youtubei/v1/search`).
2. **In-Memory Caching (`sync.RWMutex`)**: `FetchGoogleChartSongs` (`FEmusic_charts`) di-cache **10 menit** dan `FetchGoogleGenres` (`FEmusic_moods_and_genres`) di-cache **15 menit** di RAM Go sehingga Beranda & Cari Musik tetap instan.
3. **Radio Autoplay (`RDAMVM`)**: Saat antrean habis, `RadioNext` mengirim `playlistId: "RDAMVM" + videoID` dengan `isAudioOnly: true` ke `/youtubei/v1/next` untuk mengambil rekomendasi lagu otomatis.
4. **URL Paste via oEmbed**: Saat pengguna menempel URL `youtube.com` / `youtu.be`, backend mengekstrak 11 karakter `videoId` dan mengambil metadata cepat lewat `www.youtube.com/oembed`.
5. **Zero Audio Proxying**: Backend hanya mengirim JSON ringan berisi `videoId`. Audio Opus dan gambar sampul (`i.ytimg.com`) diunduh langsung oleh browser klien melalui Hidden YouTube IFrame Player.

---

## 4. Struktur Direktori & Tanggung Jawab Modul

```text
soniccloud/
├── prisma/
│   └── schema.prisma                  # Skema tabel PostgreSQL (5 tabel inti)
├── public/
│   └── googlee85d352bec090bc6.html    # File verifikasi kepemilikan domain Google
├── next.config.ts                     # Konfigurasi proxy rewrite /api/* & /invite/* ke Go
├── src/
│   ├── app/                           # Routing Next.js App Router (SSR & dinamis)
│   │   ├── layout.tsx                 # RootLayout: init script tema, PlayerProvider, AppShell
│   │   ├── globals.css                # Token tema light/dark, layout 3 kolom, animasi FLIP & bounce
│   │   ├── page.tsx                   # Beranda (Hero, Trending, Rekomendasi, Genre)
│   │   ├── search/page.tsx            # Pencarian YouTube Music & filter genre
│   │   ├── party/page.tsx             # Halaman Buat / Gabung Party
│   │   ├── party/[code]/page.tsx      # Tautan undangan langsung ke ruang Party
│   │   ├── playlists/page.tsx         # Playlist SonicCloud + Playlist Akun Google/YouTube
│   │   ├── playlists/[id]/page.tsx    # Detail playlist SonicCloud
│   │   ├── playlists/yt/[id]/page.tsx # Detail playlist YouTube pribadi
│   │   ├── favorites/page.tsx         # Daftar lagu favorit pengguna
│   │   ├── history/page.tsx           # Riwayat putar SonicCloud + Lagu disukai YouTube
│   │   ├── profile/page.tsx           # Profil, foto kustom, koneksi Google & keamanan
│   │   ├── login/ & register/         # Halaman autentikasi (Google OAuth + Email/Password)
│   │   ├── privacy/ & terms/          # Halaman legal publik (untuk verifikasi OAuth Google)
│   │   └── admin/                     # Dashboard & manajemen pengguna (khusus ADMIN)
│   ├── components/
│   │   ├── player-provider.tsx        # Otak pemutar global, antrean, WebSocket Party & chat
│   │   ├── app-shell.tsx              # Kerangka 3 kolom (Sidebar kiri, Main tengah, Panel kanan)
│   │   ├── topbar.tsx                 # Topbar sticky + Space Party melebar dinamis ke bawah
│   │   ├── queue-chat-panel.tsx       # Panel kanan Antrean (vote) & Obrolan Party
│   │   ├── audio-player.tsx           # Mini player bawah + integrasi morphing ke /party & FS
│   │   ├── full-screen-player.tsx     # Player layar penuh + lirik sinkron + FLIP clip-path
│   │   ├── party-room.tsx             # Ruang Party: search inline, Hero Player tengah, Saran Cepat
│   │   ├── profile-editor.tsx         # Editor profil + crop/resize foto profil 256x256 via Canvas
│   │   └── ...                        # SongCard, SongGrid, YouTubeSearch, ThemeToggle, dll.
│   └── lib/
│       ├── go-api.ts                  # Helper SSR untuk memanggil Go API + meneruskan Cookie
│       ├── player-morph.ts            # Utilitas animasi FLIP (measure & animate surface morph)
│       ├── youtube-iframe.ts          # Loader & wrapper YouTube IFrame Player API
│       └── party/                     # ClockTracker (sinkronisasi jam) & tipe data Party
└── backend/
    ├── main.go                        # Entrypoint HTTP server, CORS, partial unique index, routes
    └── internal/
        ├── config/config.go           # Loader .env & parameter konfigurasi runtime
        ├── db/db.go                   # Koneksi & pool PostgreSQL (pgxpool)
        ├── auth/                      # JWT, Argon2id password, AES-256-GCM crypto, middleware
        ├── handlers/                  # REST & WS handlers (auth, google_auth, youtube, lyrics, party, dll.)
        ├── party/party.go             # State machine Party: anchor playhead, vote, chat, grace sweep
        ├── hub/hub.go                 # Registry koneksi WebSocket & broadcast fan-out per ruangan
        ├── protocol/protocol.go       # Konstanta tipe frame WebSocket, aksi kontrol & struct Track
        ├── clock/clock.go             # Sumber waktu server dalam milidetik
        ├── codes/codes.go             # Generator & normalisasi kode Party 6 karakter
        └── httpx/                     # Helper JSON response, decode limit, UUID generator
```

---

## 5. Skema Basis Data & Strategi Penyimpanan

Katalog lagu dan genre **tidak disimpan di database lokal** karena diambil secara langsung (*live*) dari YouTube Music InnerTube. Database PostgreSQL difokuskan pada data identitas, preferensi, dan koleksi pengguna:

```mermaid
erDiagram
    USERS ||--o{ PLAYLISTS : "memiliki"
    USERS ||--o{ FAVORITES : "menyukai"
    USERS ||--o{ LISTENING_HISTORY : "memutar"
    PLAYLISTS ||--o{ PLAYLIST_SONGS : "berisi"

    USERS {
        uuid id PK
        varchar email UK
        text password_hash
        varchar display_name
        enum role "USER | ADMIN"
        boolean is_active
        varchar google_sub "Partial Unique Index"
        text custom_avatar_url "Foto unggahan / URL kustom"
        text google_avatar_url "Foto dari akun Google"
        text google_access_token "Terenkripsi AES-256-GCM (enc:v1:)"
        text google_refresh_token "Terenkripsi AES-256-GCM (enc:v1:)"
        timestamptz google_token_expires_at
        timestamptz created_at
        timestamptz updated_at
    }

    PLAYLISTS {
        uuid id PK
        uuid user_id FK
        varchar name
        text description
        boolean is_public
        timestamptz created_at
        timestamptz updated_at
    }

    PLAYLIST_SONGS {
        uuid playlist_id PK,FK
        varchar video_id PK
        varchar title
        varchar artist
        int duration_seconds
        text thumbnail_url
        varchar genre
        int position "Unique per playlist"
        timestamptz added_at
    }

    FAVORITES {
        uuid user_id PK,FK
        varchar video_id PK
        varchar title
        varchar artist
        int duration_seconds
        text thumbnail_url
        varchar genre
        timestamptz created_at
    }

    LISTENING_HISTORY {
        uuid id PK
        uuid user_id FK
        varchar video_id
        varchar title
        varchar artist
        int duration_seconds
        text thumbnail_url
        varchar genre
        int listened_seconds
        timestamptz listened_at
    }
```

### Optimasi Penyimpanan Foto Profil & Keamanan Token
1. **Pemisahan Foto Kustom vs Google**: Foto unggahan pengguna di `/profile` di-crop persegi `256×256` JPEG pada browser via `<canvas>` dan disimpan di `custom_avatar_url`, terpisah dari `google_avatar_url` sehingga login ulang Google tidak menimpa foto kustom.
2. **Endpoint Avatar Ringan (`GET /api/avatars/{id}`)**: Middleware `ResolveUser` tidak mengirim string base64 ratusan KB pada setiap request; query SQL mengubahnya menjadi URL pendek `/api/avatars/{id}?v={epoch_updated_at}`. Browser lalu mengunduh biner gambar sekali dan menyimpannya dengan header `Cache-Control: public, max-age=31536000, immutable`.
3. **Enkripsi Token OAuth**: `google_access_token` dan `google_refresh_token` dienkripsi menggunakan **AES-256-GCM** dengan nonce acak 12-byte (awalan `enc:v1:`) memakai kunci turunan SHA-256 dari `TOKEN_ENC_KEY` (fallback ke `AUTH_SECRET`).
4. **Pencegahan Akun Ganda**: Backend memastikan *partial unique index* `users_google_sub_unique ON users (google_sub) WHERE google_sub IS NOT NULL` saat startup.

---

## 6. Cara Kerja Teknis End-to-End (Aplikasi → User)

### 6.1 Alur Autentikasi Google OAuth 2.0 & Sesi Pengguna

```mermaid
sequenceDiagram
    actor U as User (Browser)
    participant N as Next.js Proxy (:3000)
    participant G as Go Backend (:8000)
    participant O as Google OAuth / YouTube API
    participant DB as PostgreSQL

    U->>N: Klik "Masuk dengan Google" (GET /api/auth/google)
    N->>G: Rewrite ke /api/auth/google
    G->>G: Buat state UUID + simpan di HttpOnly cookie (soniccloud_oauth_state)
    G-->>U: 302 Redirect ke accounts.google.com (scope openid email profile youtube.readonly)

    U->>O: Pilih akun & setujui izin
    O-->>U: 302 Redirect ke /api/auth/google/callback?code=...&state=...
    U->>N: GET /api/auth/google/callback
    N->>G: Teruskan callback + cookie state

    G->>G: Validasi state == cookie (anti-CSRF)
    G->>O: Tukar authorization code -> access_token & refresh_token
    G->>O: Ambil profil userinfo (sub, email, name, picture)
    G->>G: Enkripsi access_token & refresh_token (AES-256-GCM)
    G->>DB: Upsert user berdasarkan google_sub / email (tanpa menimpa custom_avatar_url)
    G->>G: Terbitkan JWT HS256 (soniccloud_session, HttpOnly, SameSite=Lax)
    G-->>U: Set-Cookie sesi & 302 Redirect ke "/"
```

- **Login Email & Password**: Password diverifikasi dengan **Argon2id** (`auth.VerifyPassword`). Akun khusus Google memakai sentinel `"!google-oauth!"` sehingga tidak dapat dibobol lewat login password biasa.
- **Auto-Refresh Token Google**: Saat pengguna membuka `/playlists` atau `/history`, Go backend mengecek `google_token_expires_at`. Jika kurang dari 1 menit lagi kedaluwarsa, backend mendekripsi `google_refresh_token`, meminta `access_token` baru ke Google, mengenkripsi ulang, lalu mengambil daftar playlist YouTube / lagu disukai.

---

### 6.2 Alur Rendering SSR, Katalog Musik, Pemutaran Audio & Lirik

1. **Server-Side Rendering (`fetchGoApi`)**:
   - Saat user membuka `/`, `/search`, `/playlists`, `/history`, atau `/profile`, Server Component Next.js membaca cookie `soniccloud_session` dari request masuk lalu meneruskannya ke Go backend melalui `src/lib/go-api.ts`.
   - Go backend mengembalikan data trending/genre YouTube (dengan *in-memory cache* pada `YouTubeHandler` agar cepat), playlist pengguna, dan rekomendasi personal.
2. **Pemutaran Audio Persisten (`PlayerProvider`)**:
   - `PlayerProvider` dipasang di `RootLayout` sehingga state musik (`current`, `queue`, `queueIndex`, `isPlaying`, `currentTime`, `volume`) **tidak terputus** saat pengguna berpindah halaman.
   - Untuk lagu YouTube (`id` berawalan `yt:` atau `sourceType === "YOUTUBE"`), pemutar memuat `videoId` ke instance **YouTube IFrame Player API** tersembunyi (off-screen `div`), sementara progress dipantau berkala dan dikirim ke UI (`AudioPlayer`, `PartyRoom`, `FullScreenPlayer`).
3. **Riwayat & Radio Autoplay**:
   - Setelah lagu diputar minimal **3 detik**, `PlayerProvider` mencatat pemutaran ke `POST /api/history`.
   - Jika lagu selesai dan antrean habis sementara **Radio Autoplay** aktif, klien memanggil `GET /api/youtube/radio?videoId=...` untuk mengambil lagu terkait dari YouTube Music dan melanjutkannya secara otomatis.
4. **Lirik Tersinkronisasi**:
   - Saat `FullScreenPlayer` dibuka, klien memanggil `GET /api/lyrics?title=...&artist=...&duration=...`. Backend membersihkan noise judul (seperti `(Official Video)`, `[MV]`), mengkueri **LRCLIB**, mem-parsing stempel waktu `[mm:ss.xx]`, dan UI menggulir otomatis (*smooth scroll*) mengikuti `currentTime`.

---

### 6.3 Alur Listen Together / Party Sync Real-Time (WebSocket + Anchor Clock)

Fitur inti sosial SonicCloud memungkinkan hingga 10 perangkat mendengarkan lagu yang sama secara serempak dengan toleransi *drift* sangat rendah.

```mermaid
sequenceDiagram
    actor H as Host (Browser A)
    actor M as Anggota (Browser B)
    participant G as Go PartyHub & PartyStore

    H->>G: POST /api/parties (JWT Cookie + deviceId)
    G-->>H: 201 { code: "A7K9P2", token, party snapshot }
    H->>G: WebSocket /ws/parties/A7K9P2 (subprotocol: soniccloud.v1, soniccloud.token.<tok>)
    G-->>H: Frame "welcome" (party state, queue, members, chat)

    M->>G: POST /api/parties/A7K9P2/join
    G-->>M: 200 { code, token, party snapshot }
    M->>G: WebSocket /ws/parties/A7K9P2
    G-->>M: Frame "welcome"
    G-->>H: Broadcast Frame "members" (Anggota B bergabung)

    Note over H,M: Kalibrasi Jam (NTP-style via /api/time & ping/pong setiap 15 detik)
    M->>G: Frame "ping" { clientMs: t0 }
    G-->>M: Frame "pong" { clientMs: t0, serverMs }
    M->>M: offsetMs = serverMs - (t0 + t1)/2 (simpan sampel RTT terendah)

    Note over H,M: Sinkronisasi Pemutaran Berbasis Anchor
    H->>G: Frame "control" { action: "play" / "setTrack" }
    G->>G: anchorMs = serverNow + 350ms (lead time), seq++
    G-->>H: Broadcast Frame "state" { isPlaying, positionMs, anchorMs, seq }
    G-->>M: Broadcast Frame "state" { isPlaying, positionMs, anchorMs, seq }
    H->>H: Hitung playhead = positionMs + max(0, serverNow - anchorMs)
    M->>M: Koreksi seek hanya jika |localTime - targetTime| > 0.55 detik

    Note over H,M: Vote Antrean & Obrolan Langsung
    M->>G: Frame "control" { action: "queueVote", index, songId }
    G->>G: Toggle vote user, sort stable antrean upcoming (vote terbanyak naik)
    G-->>H: Broadcast Frame "queue"
    G-->>M: Broadcast Frame "queue"

    M->>G: Frame "chat" { message: "Lagu ini enak!" }
    G->>G: Cek ChatBudget (terpisah dari ControlBudget), simpan max 100 pesan
    G-->>H: Broadcast Frame "chat"
    G-->>M: Broadcast Frame "chat"
```

#### Mekanisme Teknis Penting di Mesin Party
- **Anchor-Based Playback**: Server tidak mengirim "detik ke-X" setiap detik, melainkan mengirim jangkar waktu `(positionMs, anchorMs, isPlaying)`. Setiap klien menghitung posisi aktual secara lokal menggunakan jam terkalibrasi (`ClockTracker.serverNow()`):
  $$\text{playheadMs} = \text{clamp}\bigl(\text{positionMs} + \max(0, \text{serverNowMs} - \text{anchorMs}),\; 0,\; \text{durationMs}\bigr)$$
- **Lead Time & Drift Tolerance**: Saat `play`/`seek`, server menambahkan *lead time* `350 ms` (`JamPlayLeadMs`) agar seluruh klien sempat menerima frame dan memulai hampir bersamaan. Klien hanya melakukan koreksi `seek()` jika selisih posisi melebihi `0.55` detik (`DRIFT_TOLERANCE_SEC`), mencegah audio tersendat (*stuttering*).
- **Heartbeat & Reconnect**: Goroutine `StartHeartbeatLoop` di Go mengirim state periodik setiap 5 detik dan menyapu ruangan/anggota kedaluwarsa. Jika koneksi terputus sementara, anggota masuk **grace period 45 detik** sebelum dihapus, dan klien melakukan *exponential backoff reconnect* otomatis. Jika host keluar, hak host otomatis diwariskan ke anggota online terlama.
- **Isolasi Rate Limiter (Token Bucket)**: Setiap anggota memiliki tiga ember token terpisah:
  1. `FrameBudget` (30 frame/detik — batas total WebSocket)
  2. `ControlBudget` (25 aksi/detik — kontrol playback & antrean)
  3. `ChatBudget` (4 pesan/detik — obrolan)
  Pemisahan ini memastikan spam chat tidak pernah memblokir tombol play/pause atau vote.

---

### 6.4 Arsitektur Antarmuka, Animasi FLIP & Transisi Dinamis

1. **Layout 3 Kolom Responsif (`AppShell`)**:
   - **Kiri (`.sidebar`, `248px`)**: Navigasi utama, status audio (`Opus 160k · 48 kHz`), profil ringkas, dan tombol keluar.
   - **Tengah (`.main-area`)**: `Topbar` sticky + konten halaman + footer legal. Pada layar `< 1220px`, margin kanan menghilang dan panel kanan berubah menjadi *slide-over drawer*.
   - **Kanan (`.right-panel`, `304px`)**: `QueueChatPanel` dengan dua tab (**Antrean** dan **Obrolan**). Menggunakan selektor CSS `.app-frame:has(.right-panel) .player-dock`, mini player bawah otomatis terpusat tepat di tengah kolom utama.
2. **Topbar Space Dinamis (`Topbar`)**:
   - Saat berada di dalam Party, `.topbar` menampilkan identitas ruangan secara minimalis (`Party {code}`, badge status `Kolaboratif`, mini avatar).
   - Saat diklik, container `.topbar` melebar mulus ke bawah dengan animasi *grid-row* dan kurva *spring bounce tipis* (`cubic-bezier(0.34, 1.32, 0.64, 1)`) menampilkan profil anggota, tombol `Salin Tautan`, serta roster & pengaturan Host.
3. **Animasi Morphing Player Tiga Tahap (`player-morph.ts`)**:
   - **Mini Player Bawah ↔ Kartu Player Tengah `/party`**: `PlayerProvider` merekam `DOMRect` player aktif sebelum perpindahan halaman/status. Saat target ter-mount, `animatePlayerSurfaceMorph` menghitung delta posisi & skala lalu menerbangkan kartu dengan kurva spring `540ms cubic-bezier(0.22, 1.12, 0.36, 1)`.
   - **Mini Player / Kartu Tengah `/party` ↔ FullScreen Player**: `FullScreenPlayer` membaca referensi aktif (`miniBarRef ?? heroCardRef` dan `miniCoverRef ?? heroCoverRef`) sehingga animasi `clip-path` dan cover album selalu mekar dan menyusut persis dari posisi player yang sedang tampil.
4. **Animasi Pencarian & Tema Progresif**:
   - Pencarian lagu menampilkan *skeleton shimmer* saat memuat dan animasi bertingkat (*staggered spring*, delay `38ms` per baris) saat daftar muncul.
   - Pergantian tema Terang ↔ Gelap menggunakan `document.startViewTransition` dengan `clip-path: circle(...)` yang membesar radial tepat dari titik koordinat tombol `ThemeToggle`.

---

## 7. Peta Lengkap Endpoint API

### Autentikasi, Profil & Google YouTube
| Method | Endpoint | Autentikasi | Fungsi |
|---|---|---|---|
| `POST` | `/api/auth/register` (`/api/register`) | Publik | Daftar akun email + password (Argon2id) |
| `POST` | `/api/auth/login` | Publik | Login email + password, set JWT cookie |
| `POST` | `/api/auth/logout` | Publik | Hapus cookie sesi |
| `GET` | `/api/auth/google/status` | Publik | Cek status aktif OAuth Google & `redirectUri` aktif |
| `GET` | `/api/auth/google` | Publik | Mulai alur redirect Google OAuth 2.0 |
| `GET` | `/api/auth/google/callback` | Publik | Callback OAuth Google, enkripsi token, buat sesi |
| `GET` | `/api/auth/me` | User | Data pengguna sesi saat ini |
| `GET` | `/api/profile` | User | Profil pengguna + statistik jumlah playlist & favorit |
| `PATCH` | `/api/profile` | User | Ubah `displayName`, `avatarUrl` kustom, atau password |
| `GET` | `/api/avatars/{id}` | Publik | Sajikan biner foto profil kustom (cache immutable) |
| `GET` | `/api/google/youtube/playlists` | User | Daftar playlist YouTube dari akun Google terhubung |
| `GET` | `/api/google/youtube/playlists/{id}` | User | Daftar lagu di dalam playlist YouTube tertentu |
| `GET` | `/api/google/youtube/liked` | User | Daftar video musik yang disukai di akun YouTube |

### Katalog YouTube Music, Lirik & Koleksi
| Method | Endpoint | Autentikasi | Fungsi |
|---|---|---|---|
| `GET` | `/api/genres` | Publik | Kategori genre & suasana live YouTube Music |
| `GET` | `/api/songs` | Publik/Opsional | Lagu trending, hasil query `?q=`, atau filter `?genreId=` |
| `GET` | `/api/recommendations` | Publik/Opsional | Rekomendasi `forYouSongs`, `trendingSongs`, `featuredPlaylists` |
| `GET` | `/api/youtube/search` | Publik | Pencarian langsung YouTube Music (`mode=music\|all`) |
| `GET` | `/api/youtube/radio` | Publik | Lagu berikutnya untuk fitur Radio Autoplay |
| `GET` | `/api/lyrics` | Publik | Lirik sinkron (LRC) & teks biasa dari LRCLIB |
| `GET/POST` | `/api/playlists` | User | Daftar & buat playlist SonicCloud |
| `GET/PATCH/DELETE` | `/api/playlists/{id}` | User | Detail, ubah, dan hapus playlist |
| `POST/DELETE` | `/api/playlists/{id}/songs` | User | Tambah atau hapus lagu dari playlist |
| `GET/POST/DELETE` | `/api/favorites` & `/{songId}` | User | Kelola lagu favorit pengguna |
| `GET/POST` | `/api/history` | User | Lihat & catat riwayat pemutaran akun |

### Listen Together (Party Sync) & Admin
| Method | Endpoint | Autentikasi | Fungsi |
|---|---|---|---|
| `GET` | `/api/time` | Publik | Timestamp server (`serverMs`) untuk kalibrasi jam |
| `POST` | `/api/parties` | User | Buat ruang Party baru |
| `POST` | `/api/parties/{code}/join` | User | Gabung atau *rejoin* ruang Party |
| `GET` | `/api/parties/{code}` | Party Bearer | Ambil snapshot lengkap ruangan |
| `GET` | `/api/parties/{code}/preview` | Publik | Info ringkas undangan Party |
| `POST` | `/api/parties/{code}/leave` | Party Bearer | Keluar dari ruang Party |
| `GET` | `/invite/{code}` | Publik | Halaman redirect undangan Party |
| `GET` | `/ws/parties/{code}` | WS Subprotocol | Kanal WebSocket real-time (`soniccloud.v1`) |
| `GET/POST/PATCH/DELETE` | `/api/admin/*` | Admin | Ringkasan sistem & manajemen akun pengguna |

---

## 8. Arsitektur Deployment & Konfigurasi Lingkungan

### Perbandingan Lingkungan Lokal vs Produksi (Railway)

| Komponen | Lokal (Development) | Produksi (Railway) |
|---|---|---|
| **Frontend Next.js** | `http://localhost:3000` (`npm run dev`) | `https://<domain-anda>.up.railway.app` (`next start`) |
| **Backend Go** | `http://localhost:8000` (`npm run backend:dev`) | Service terpisah / internal (`GO_API_URL`) |
| **Proxy REST API** | `next.config.ts` → `http://localhost:8000` | `next.config.ts` → `GO_API_URL` |
| **WebSocket Party** | `ws://localhost:8000/ws/parties/{code}` | `NEXT_PUBLIC_WS_URL` (`wss://<backend-domain>`) |
| **Redirect URI Google** | `http://localhost:3000/api/auth/google/callback` | `GOOGLE_REDIRECT_URL` / `AUTH_URL` publik HTTPS |
| **Cookie Sesi** | `Secure=false` (HTTP lokal) | `Secure=true` otomatis saat `AUTH_URL` berawalan `https://` |

### Ringkasan Keamanan Lapis-Demi-Lapis
- **CORS Allowlist**: Hanya mengizinkan origin pada `ALLOWED_ORIGINS` & `AUTH_URL` dengan `Access-Control-Allow-Credentials: true`.
- **Proteksi XSS pada Avatar**: Hanya menerima `image/jpeg`, `image/png`, `image/webp`, dan URL `http(s)://` (menolak `svg+xml` dan skema skrip) serta mengirim header `X-Content-Type-Options: nosniff`.
- **Limit Payload & DoS**: Batas ukuran body JSON per endpoint (`16 KB` untuk API standar, `512 KB` untuk upload avatar), batas frame WebSocket (`16 KB`), *IP rate limiter* pembuatan Party (`10/menit`), serta *token bucket* per anggota.

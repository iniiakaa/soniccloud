# ERD SonicCloud (5 Tabel Inti + Live InnerTube)

Katalog lagu, genre, dan profil artis diambil secara langsung (*live*) melalui **YouTube Music InnerTube API**, sehingga database PostgreSQL hanya menyimpan 5 tabel inti yang berfokus pada akun, preferensi, dan koleksi pengguna.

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
        text custom_avatar_url
        text google_avatar_url
        text google_access_token "AES-256-GCM"
        text google_refresh_token "AES-256-GCM"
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

Tabel inti: `users`, `playlists`, `playlist_songs`, `favorites`, `listening_history`.
- `video_id` merujuk langsung ke ID video YouTube 11 karakter dari YouTube Music InnerTube / YouTube Data API v3.
- Token OAuth Google dienkripsi dengan **AES-256-GCM** (`enc:v1:`) dan foto profil kustom dilayani lewat endpoint immutable `GET /api/avatars/{id}`.

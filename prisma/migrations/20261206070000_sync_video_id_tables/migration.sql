-- Sync playlist_songs, favorites, listening_history with prisma/schema.prisma (video_id based).
-- Existing rows are backfilled from songs via song_id. Rows whose song has no youtube_video_id
-- (UPLOAD songs) cannot be represented in the new schema and are deleted.

-- =========================================================
-- 1. playlist_songs
-- =========================================================
ALTER TABLE "playlist_songs"
  ADD COLUMN IF NOT EXISTS "video_id" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "title" VARCHAR(250),
  ADD COLUMN IF NOT EXISTS "artist" VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "duration_seconds" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "thumbnail_url" TEXT,
  ADD COLUMN IF NOT EXISTS "genre" VARCHAR(100) NOT NULL DEFAULT 'YouTube Music';

UPDATE "playlist_songs" ps
SET "video_id"        = s."youtube_video_id",
    "title"           = s."title",
    "artist"          = s."artist",
    "duration_seconds" = s."duration_seconds",
    "thumbnail_url"   = s."thumbnail_url",
    "genre"           = COALESCE(g."name", 'YouTube Music')
FROM "songs" s
LEFT JOIN "genres" g ON g."id" = s."genre_id"
WHERE s."id" = ps."song_id"
  AND ps."video_id" IS NULL;

DELETE FROM "playlist_songs" WHERE "video_id" IS NULL;

ALTER TABLE "playlist_songs" DROP COLUMN IF EXISTS "song_id" CASCADE;
ALTER TABLE "playlist_songs" ALTER COLUMN "video_id" SET NOT NULL;
ALTER TABLE "playlist_songs" DROP CONSTRAINT IF EXISTS "playlist_songs_pkey";
ALTER TABLE "playlist_songs" ADD CONSTRAINT "playlist_songs_pkey" PRIMARY KEY ("playlist_id", "video_id");

CREATE INDEX IF NOT EXISTS "playlist_songs_video_id_idx" ON "playlist_songs"("video_id");

-- =========================================================
-- 2. favorites
-- =========================================================
ALTER TABLE "favorites"
  ADD COLUMN IF NOT EXISTS "video_id" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "title" VARCHAR(250),
  ADD COLUMN IF NOT EXISTS "artist" VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "duration_seconds" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "thumbnail_url" TEXT,
  ADD COLUMN IF NOT EXISTS "genre" VARCHAR(100) NOT NULL DEFAULT 'YouTube Music';

UPDATE "favorites" f
SET "video_id"        = s."youtube_video_id",
    "title"           = s."title",
    "artist"          = s."artist",
    "duration_seconds" = s."duration_seconds",
    "thumbnail_url"   = s."thumbnail_url",
    "genre"           = COALESCE(g."name", 'YouTube Music')
FROM "songs" s
LEFT JOIN "genres" g ON g."id" = s."genre_id"
WHERE s."id" = f."song_id"
  AND f."video_id" IS NULL;

DELETE FROM "favorites" WHERE "video_id" IS NULL;

ALTER TABLE "favorites" DROP COLUMN IF EXISTS "song_id" CASCADE;
ALTER TABLE "favorites" ALTER COLUMN "video_id" SET NOT NULL;
ALTER TABLE "favorites" DROP CONSTRAINT IF EXISTS "favorites_pkey";
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id", "video_id");

CREATE INDEX IF NOT EXISTS "favorites_video_id_idx" ON "favorites"("video_id");

-- =========================================================
-- 3. listening_history
-- =========================================================
ALTER TABLE "listening_history"
  ADD COLUMN IF NOT EXISTS "video_id" VARCHAR(32),
  ADD COLUMN IF NOT EXISTS "title" VARCHAR(250),
  ADD COLUMN IF NOT EXISTS "artist" VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "duration_seconds" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "thumbnail_url" TEXT,
  ADD COLUMN IF NOT EXISTS "genre" VARCHAR(100) NOT NULL DEFAULT 'YouTube Music';

UPDATE "listening_history" lh
SET "video_id"        = s."youtube_video_id",
    "title"           = s."title",
    "artist"          = s."artist",
    "duration_seconds" = s."duration_seconds",
    "thumbnail_url"   = s."thumbnail_url",
    "genre"           = COALESCE(g."name", 'YouTube Music')
FROM "songs" s
LEFT JOIN "genres" g ON g."id" = s."genre_id"
WHERE s."id" = lh."song_id"
  AND lh."video_id" IS NULL;

DELETE FROM "listening_history" WHERE "video_id" IS NULL;

ALTER TABLE "listening_history" DROP COLUMN IF EXISTS "song_id" CASCADE;
ALTER TABLE "listening_history" ALTER COLUMN "video_id" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "listening_history_video_id_idx" ON "listening_history"("video_id");
CREATE INDEX IF NOT EXISTS "listening_history_user_id_listened_at_idx" ON "listening_history"("user_id", "listened_at");


-- CreateEnum
CREATE TYPE "SongSourceType" AS ENUM ('UPLOAD', 'YOUTUBE');

-- AlterTable
ALTER TABLE "songs"
ADD COLUMN "source_type" "SongSourceType" NOT NULL DEFAULT 'UPLOAD',
ADD COLUMN "youtube_video_id" VARCHAR(32),
ADD COLUMN "thumbnail_url" TEXT,
ALTER COLUMN "audio_object_key" DROP NOT NULL,
ALTER COLUMN "audio_mime_type" DROP NOT NULL,
ALTER COLUMN "audio_size_bytes" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "songs_youtube_video_id_key" ON "songs"("youtube_video_id");

-- AlterTable
ALTER TABLE "users"
ADD COLUMN IF NOT EXISTS "google_sub" VARCHAR(128),
ADD COLUMN IF NOT EXISTS "custom_avatar_url" TEXT,
ADD COLUMN IF NOT EXISTS "google_avatar_url" TEXT,
ADD COLUMN IF NOT EXISTS "google_access_token" TEXT,
ADD COLUMN IF NOT EXISTS "google_refresh_token" TEXT,
ADD COLUMN IF NOT EXISTS "google_token_expires_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "users_google_sub_idx" ON "users"("google_sub");

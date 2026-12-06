"use client";

import { useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Camera, Trash2 } from "lucide-react";

function cropAndResizeToDataURL(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("File gambar tidak valid."));
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas tidak tersedia."));
          return;
        }
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.86));
      };
      img.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

export function ProfileEditor({
  initialName,
  initialAvatarUrl = null,
}: {
  initialName: string;
  initialAvatarUrl?: string | null;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(initialName);
  const [avatarUrl, setAvatarUrl] = useState(initialAvatarUrl || "");
  const [avatarChanged, setAvatarChanged] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setSuccess("");
    if (!file.type.startsWith("image/")) {
      setError("Pilih file gambar (JPG, PNG, atau WebP).");
      return;
    }
    try {
      const dataUrl = await cropAndResizeToDataURL(file, 256);
      setAvatarUrl(dataUrl);
      setAvatarChanged(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memproses foto.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const payload: Record<string, string> = { displayName };
      if (avatarChanged) {
        payload.avatarUrl = avatarUrl;
      }
      if (newPassword) {
        payload.currentPassword = currentPassword;
        payload.newPassword = newPassword;
      }
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal memperbarui profil.");
        return;
      }
      setAvatarChanged(false);
      setCurrentPassword("");
      setNewPassword("");
      setSuccess("Profil & foto berhasil diperbarui.");
      router.refresh();
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setBusy(false);
    }
  }

  const initial = (displayName || "U").slice(0, 1).toUpperCase();
  const isDataUrl = avatarUrl.startsWith("data:image/");

  return (
    <form className="form-stack" onSubmit={submit}>
      <div className="flex flex-wrap items-center gap-4 pb-2 border-b border-[var(--divider-soft)]">
        <div
          className="avatar overflow-hidden shrink-0"
          style={{ width: 72, height: 72, fontSize: 26 }}
        >
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={avatarUrl}
              alt={displayName}
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            initial
          )}
        </div>

        <div className="space-y-2 min-w-0 flex-1">
          <div className="text-sm font-semibold">Foto Profil</div>
          <p className="text-xs text-muted">
            Unggah foto JPG, PNG, atau WebP (otomatis dipotong persegi 256×256) atau tempel URL gambar.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileSelect}
              className="hidden"
            />
            <button
              type="button"
              className="button button-outline button-small"
              onClick={() => fileInputRef.current?.click()}
            >
              <Camera size={14} />
              <span>{avatarUrl ? "Ganti Foto" : "Tambah Foto"}</span>
            </button>
            {avatarUrl && (
              <button
                type="button"
                className="button button-outline button-small"
                onClick={() => {
                  setAvatarUrl("");
                  setAvatarChanged(true);
                }}
              >
                <Trash2 size={14} />
                <span>Hapus Foto</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="form-grid">
        <label>
          Nama tampilan
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
            minLength={2}
            maxLength={100}
          />
        </label>
        <label>
          Atau URL foto profil (opsional)
          <input
            type="url"
            value={isDataUrl ? "" : avatarUrl}
            onChange={(e) => {
              setAvatarUrl(e.target.value);
              setAvatarChanged(true);
            }}
            placeholder={
              isDataUrl
                ? "Foto dari perangkat dipilih (klik Simpan Profil)"
                : "https://contoh.com/avatar.jpg"
            }
          />
        </label>
        <label>
          Password saat ini (jika ganti password)
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Kosongkan jika tidak ganti password"
          />
        </label>
        <label>
          Password baru
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            minLength={8}
            maxLength={128}
            placeholder="Minimal 8 karakter"
          />
        </label>
      </div>
      {error && <p className="form-error">{error}</p>}
      {success && <p className="form-success">{success}</p>}
      <div>
        <button className="button button-primary" disabled={busy}>
          {busy ? "Menyimpan..." : "Simpan Profil"}
        </button>
      </div>
    </form>
  );
}

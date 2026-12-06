"use client";
import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { GoogleSignInButton } from "@/components/google-signin-button";

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_not_configured:
    "Login Google belum dikonfigurasi di server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum diatur).",
  google_denied: "Masuk dengan Google dibatalkan.",
  google_state: "Sesi login Google kedaluwarsa. Silakan coba lagi.",
  google_failed: "Gagal terhubung ke akun Google. Silakan coba lagi.",
  account_disabled: "Akun ini sedang dinonaktifkan.",
};

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const queryError = params.get("error");
  const oauthError = queryError ? GOOGLE_ERROR_MESSAGES[queryError] || "Gagal masuk." : "";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Email atau password tidak sesuai.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("Tidak dapat menghubungi server autentikasi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-stack">
      {params.get("registered") === "1" && (
        <p className="form-success">Akun berhasil dibuat. Silakan masuk.</p>
      )}
      {oauthError && <p className="form-error">{oauthError}</p>}

      <GoogleSignInButton label="Masuk dengan Google" />

      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-current opacity-15" />
        <span>atau masuk dengan email</span>
        <span className="h-px flex-1 bg-current opacity-15" />
      </div>

      <form className="form-stack" onSubmit={submit}>
        <label>
          Email
          <input name="email" type="email" required placeholder="nama@email.com" />
        </label>
        <label>
          Password
          <input name="password" type="password" required placeholder="Password kamu" />
        </label>
        {error && <p className="form-error">{error}</p>}
        <button className="button button-primary w-full" disabled={busy}>
          {busy ? "Memeriksa..." : "Masuk ke SonicCloud"}
        </button>
      </form>
    </div>
  );
}

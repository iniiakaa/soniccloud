"use client";
import { useState } from "react";
import type { FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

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
    <form className="form-stack" onSubmit={submit}>
      {params.get("registered") === "1" && (
        <p className="form-success">Akun berhasil dibuat. Silakan masuk.</p>
      )}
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
  );
}

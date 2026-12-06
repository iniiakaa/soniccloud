import Link from "next/link";
import { RegisterForm } from "@/components/register-form";
export default function RegisterPage() {
  return (
    <div className="auth-wrap">
      <div className="auth-brand">
        ♫ Sonic<span className="brand-accent">Cloud</span>
      </div>
      <div className="auth-panel">
        <h1>Buat akun SonicCloud</h1>
        <p>Daftar dengan Google atau email untuk membuat playlist dan menyimpan riwayat musikmu.</p>
        <RegisterForm />
        <div className="auth-foot">
          Sudah punya akun? <Link href="/login">Masuk</Link>
        </div>
        <div className="mt-3 flex justify-center gap-4 text-xs text-muted">
          <Link href="/privacy" className="hover:underline">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:underline">
            Terms of Service
          </Link>
        </div>
      </div>
    </div>
  );
}

"use client";

export function GoogleSignInButton({
  label = "Masuk dengan Google",
}: {
  label?: string;
}) {
  return (
    <a href="/api/auth/google" className="button button-outline w-full">
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M12 10.2v3.9h5.5c-.2 1.3-1 2.4-2.1 3.1l3.4 2.6c2-1.8 3.2-4.6 3.2-7.8 0-.7-.1-1.4-.2-2H12z"
        />
        <path
          fill="#34A853"
          d="M12 22c2.9 0 5.3-1 7.1-2.6l-3.4-2.6c-1 .7-2.2 1.1-3.7 1.1-2.8 0-5.2-1.9-6.1-4.5H2.4v2.8C4.2 19.7 7.8 22 12 22z"
        />
        <path
          fill="#4A90E2"
          d="M5.9 13.4c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2V6.2H2.4C1.6 7.8 1.2 9.6 1.2 11.4s.4 3.6 1.2 5.2l3.5-2.8z"
        />
        <path
          fill="#FBBC05"
          d="M12 5.1c1.6 0 3 .5 4.1 1.6l3.1-3.1C17.3 1.8 14.9.8 12 .8 7.8.8 4.2 3.1 2.4 6.2l3.5 2.8c.9-2.6 3.3-3.9 6.1-3.9z"
        />
      </svg>
      <span>{label}</span>
    </a>
  );
}

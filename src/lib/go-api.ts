import { cookies } from "next/headers";

export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  role: "USER" | "ADMIN";
  isActive: boolean;
  avatarUrl?: string | null;
  googleConnected?: boolean;
};

export function getGoApiOrigin() {
  return (process.env.GO_API_URL || "http://localhost:8000").replace(/\/+$/, "");
}

export async function fetchGoApi<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");

  const headers = new Headers(init.headers);
  if (cookieHeader && !headers.has("cookie")) {
    headers.set("cookie", cookieHeader);
  }

  try {
    const response = await fetch(`${getGoApiOrigin()}${path}`, {
      ...init,
      headers,
      cache: "no-store",
    });

    const text = await response.text();
    let data: T | null = null;
    if (text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        data = null;
      }
    }

    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, status: 503, data: null };
  }
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const res = await fetchGoApi<{ user?: SessionUser }>("/api/auth/me");
  if (!res.ok || !res.data?.user?.id) return null;
  return res.data.user;
}

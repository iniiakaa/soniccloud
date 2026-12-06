import type { PartyStateWire } from "@/lib/party/types";

export class ClockTracker {
  private bestRttMs = Number.POSITIVE_INFINITY;
  private offsetMs = 0;
  private lastSampleAt = 0;

  seedOffset(serverMs: number, clientNowMs = Date.now()) {
    if (this.lastSampleAt === 0 && Number.isFinite(serverMs)) {
      this.offsetMs = serverMs - clientNowMs;
    }
  }

  recordSample(t0: number, serverMs: number, t1: number) {
    const rtt = Math.max(0, t1 - t0);
    const estimate = serverMs - (t0 + t1) / 2;

    if (this.lastSampleAt === 0) {
      this.bestRttMs = rtt;
      this.offsetMs = estimate;
      this.lastSampleAt = t1;
      return;
    }

    const stale = t1 - this.lastSampleAt > 60_000;
    if (rtt <= this.bestRttMs) {
      this.bestRttMs = rtt;
      this.offsetMs = estimate;
      this.lastSampleAt = t1;
    } else if (stale && rtt <= Math.max(this.bestRttMs * 2.5, 600)) {
      // Gently track slow clock drift without letting high-RTT spikes yank playhead
      this.bestRttMs = Math.round(this.bestRttMs * 0.7 + rtt * 0.3);
      this.offsetMs = Math.round(this.offsetMs * 0.75 + estimate * 0.25);
      this.lastSampleAt = t1;
    }
  }

  async syncOnce() {
    const t0 = Date.now();
    const res = await fetch("/api/time", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { serverMs?: number };
    const t1 = Date.now();
    if (typeof data.serverMs === "number") {
      this.recordSample(t0, data.serverMs, t1);
    }
  }

  serverNow() {
    return Date.now() + this.offsetMs;
  }

  get rttMs(): number | null {
    return Number.isFinite(this.bestRttMs) ? Math.round(this.bestRttMs) : null;
  }
}

export function computePlayheadMs(
  state: PartyStateWire,
  serverNowMs: number,
  actualDurationMs?: number | null,
): number {
  const trackDurationMs = state.track?.durationMs ?? null;
  const durationMs =
    actualDurationMs && actualDurationMs > 0
      ? trackDurationMs && trackDurationMs > 0
        ? Math.max(trackDurationMs, actualDurationMs)
        : actualDurationMs
      : trackDurationMs;
  const clamp = (ms: number) => {
    const nonNeg = Math.max(0, ms);
    if (durationMs && durationMs > 0) return Math.min(nonNeg, durationMs);
    return nonNeg;
  };
  if (!state.isPlaying) {
    return clamp(state.positionMs);
  }
  const elapsed = Math.max(0, serverNowMs - state.anchorMs);
  return clamp(state.positionMs + elapsed);
}

export function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "server";
  const key = "soniccloud_device_id";
  let existing = window.localStorage.getItem(key);
  if (!existing) {
    existing =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `web-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    window.localStorage.setItem(key, existing);
  }
  return existing;
}

export function getPartyWebSocketUrl(code: string): string {
  const configured = (process.env.NEXT_PUBLIC_WS_URL || "").trim().replace(/\/+$/, "");
  if (configured) {
    return `${configured}/ws/parties/${encodeURIComponent(code)}`;
  }
  if (typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.hostname}:8000/ws/parties/${encodeURIComponent(code)}`;
  }
  return `ws://localhost:8000/ws/parties/${encodeURIComponent(code)}`;
}

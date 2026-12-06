export type PlayerSurfaceKind = "mini" | "hero";

export type PlayerRectSnapshot = {
  kind: PlayerSurfaceKind;
  barRect: DOMRect;
  coverRect: DOMRect | null;
  radius: number;
  capturedAt: number;
};

export function measurePlayerSurface(
  kind: PlayerSurfaceKind,
  barEl: HTMLElement | null,
  coverEl: HTMLElement | null,
): PlayerRectSnapshot | null {
  if (!barEl) return null;
  const barRect = barEl.getBoundingClientRect();
  if (barRect.width <= 0 || barRect.height <= 0) return null;
  const coverRect = coverEl ? coverEl.getBoundingClientRect() : null;
  const z = getDocumentZoom();
  return {
    kind,
    barRect,
    coverRect: coverRect && coverRect.width > 0 ? coverRect : null,
    radius: kind === "mini" ? Math.round(barRect.height / (2 * z)) : 22,
    capturedAt: Date.now(),
  };
}

export function getDocumentZoom(): number {
  if (typeof window === "undefined") return 1;
  const raw = window.getComputedStyle(document.documentElement).zoom;
  const parsed = Number.parseFloat(raw);
  if (Number.isFinite(parsed) && parsed > 0.25 && parsed <= 3) {
    return parsed;
  }
  return 1;
}

export function animatePlayerSurfaceMorph(
  src: PlayerRectSnapshot,
  targetEl: HTMLElement,
  targetRadius: number,
): () => void {
  if (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return () => undefined;
  }

  const dstRect = targetEl.getBoundingClientRect();
  if (dstRect.width <= 0 || dstRect.height <= 0) {
    return () => undefined;
  }

  const z = getDocumentZoom();
  const srcCx = src.barRect.left + src.barRect.width / 2;
  const srcCy = src.barRect.top + src.barRect.height / 2;
  const dstCx = dstRect.left + dstRect.width / 2;
  const dstCy = dstRect.top + dstRect.height / 2;

  const dx = (srcCx - dstCx) / z;
  const dy = (srcCy - dstCy) / z;
  const sx = Math.max(0.5, Math.min(1.45, src.barRect.width / dstRect.width));
  const sy = Math.max(0.4, Math.min(1.55, src.barRect.height / dstRect.height));

  const clear = () => {
    targetEl.style.transition = "";
    targetEl.style.transform = "";
    targetEl.style.transformOrigin = "";
    targetEl.style.borderRadius = "";
    targetEl.style.opacity = "";
  };

  targetEl.style.transition = "none";
  targetEl.style.transformOrigin = "center center";
  targetEl.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
  targetEl.style.borderRadius = `${src.radius}px`;
  targetEl.style.opacity = "0.78";

  void targetEl.offsetHeight;

  const rafId = requestAnimationFrame(() => {
    targetEl.style.transition =
      "transform 540ms cubic-bezier(0.22, 1.12, 0.36, 1), border-radius 520ms cubic-bezier(0.22, 1.12, 0.36, 1), opacity 220ms ease";
    targetEl.style.transform = "translate3d(0px, 0px, 0) scale(1, 1)";
    targetEl.style.borderRadius = `${targetRadius}px`;
    targetEl.style.opacity = "1";
  });

  const timerId = window.setTimeout(clear, 560);

  return () => {
    cancelAnimationFrame(rafId);
    window.clearTimeout(timerId);
    clear();
  };
}

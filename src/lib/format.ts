export function formatDuration(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function formatDate(date: Date | string) {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium" }).format(new Date(date));
}

export function formatBytes(bytes: number | bigint) {
  const value = Number(bytes);
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

export function getPrimaryArtistName(rawArtist: string): string {
  const cleaned = rawArtist.trim();
  if (!cleaned) return "";
  const primary = cleaned
    .split(/\s*(?:,|&|•|·|feat\.?|ft\.?|x\s)\s*/i)[0]
    ?.replace(/\s*-\s*Topic$/i, "")
    .trim();
  return primary || cleaned;
}

export function getArtistHref(rawArtist: string): string | null {
  const name = getPrimaryArtistName(rawArtist);
  if (!name) return null;
  const lower = name.toLowerCase();
  if (lower === "youtube" || lower === "youtube music" || lower === "unknown") {
    return null;
  }
  return `/artist/${encodeURIComponent(name)}`;
}

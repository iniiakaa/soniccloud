export default function Loading() {
  return (
    <div className="animate-pulse">
      <div className="h-8 w-48 rounded-xl bg-[var(--neu-surface-inset)] mb-2" />
      <div className="h-4 w-72 rounded-lg bg-[var(--neu-surface-inset)] mb-6" />
      <div className="h-12 w-full rounded-2xl bg-[var(--neu-surface-inset)] mb-6" />
      <div className="song-grid">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="song-card">
            <div className="aspect-square w-full rounded-xl bg-[var(--neu-surface-inset)]" />
            <div className="mt-3 h-3.5 w-3/4 rounded bg-[var(--neu-surface-inset)]" />
            <div className="mt-1.5 h-3 w-1/2 rounded bg-[var(--neu-surface-inset)]" />
          </div>
        ))}
      </div>
    </div>
  );
}

// Instant feedback while the next screen loads (Rob, Dec 27, 2026:
// "it takes so long to load next screen"). Next.js shows this
// immediately on navigation and prefetches it with menu links.
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading" style={{ padding: "1rem 0" }}>
      <div className="skeleton skeleton-title" />
      <div className="skeleton skeleton-card" />
      <div className="skeleton skeleton-card" />
      <div className="skeleton skeleton-card" />
    </div>
  );
}

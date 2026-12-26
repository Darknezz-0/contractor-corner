// Friendly 404 (Rob, Dec 25, 2026: Platform Admin tap landed on a
// bare 404 right as a new version deployed). Never a dead end: one
// tap back to Jobs, Platform Admin, or sign-in. Plain <a> links so
// recovery is a full load of the current version, not a stale
// client-side route from before the deploy.
export default function NotFoundPage() {
  return (
    <main className="auth-page">
      <div className="auth-card" style={{ textAlign: "center" }}>
        <h1 className="section-title" style={{ fontSize: "1.25rem" }}>
          That page didn&apos;t load
        </h1>
        <p className="mt-1 text-sm muted">
          This can happen right after FieldNDesk updates. Your work is
          saved — pick where you were headed:
        </p>
        <div className="mt-3" style={{ display: "grid", gap: "0.75rem" }}>
          <a href="/jobs" className="btn-accent btn-metal-accent auth-submit" style={{ textDecoration: "none" }}>
            Go to Jobs
          </a>
          <a href="/admin" className="text-sm">
            Platform Admin
          </a>
          <a href="/sign-in" className="text-sm">
            Go to sign in
          </a>
        </div>
      </div>
    </main>
  );
}

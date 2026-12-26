"use client";

// Friendly crash screen. Without this, any server exception shows
// Next's raw "Application error: a server-side exception has
// occurred" page with a digest number and no way forward.
export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="auth-page">
      <div className="auth-card" style={{ textAlign: "center" }}>
        <h1 className="section-title" style={{ fontSize: "1.25rem" }}>
          Something hit a snag
        </h1>
        <p className="mt-1 text-sm muted">
          That page didn&apos;t load. Your work is saved — try again, and if it
          keeps happening, sign out and back in.
        </p>
        <div className="mt-3" style={{ display: "grid", gap: "0.75rem" }}>
          <button type="button" className="btn-accent btn-metal-accent auth-submit" onClick={() => window.location.reload()}>
            Reload
          </button>
          <button type="button" className="btn-ghost auth-submit" onClick={reset}>
            Try again
          </button>
          <a href="/sign-in" className="text-sm">
            Go to sign in
          </a>
        </div>
      </div>
    </main>
  );
}

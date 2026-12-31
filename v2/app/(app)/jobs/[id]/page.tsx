// Job detail — the full scrolling job page (next step, job value,
// estimate, photos, field notes, costs, invoices, texts, history).
"use client";

import { useParams, useRouter } from "next/navigation";
import { getState } from "@/lib/actions/state";
import { useLoad } from "@/components/outbox-context";
import { JobDetail } from "@/components/job-detail";
import { GhostBtn } from "@/components/ui";

export default function JobDetailPage() {
  const params = useParams();
  const router = useRouter();
  const jobId = Number(params.id);
  const state = useLoad(() => getState());

  if (!Number.isFinite(jobId)) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">That job doesn&apos;t exist.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => router.push("/jobs")}>Back to jobs</GhostBtn>
        </div>
      </div>
    );
  }
  if (state.loading) {
    return <p className="center muted" style={{ padding: "2.5rem 0" }}>Loading job…</p>;
  }
  if (state.error || !state.data) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">Couldn&apos;t load the workspace.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => void state.reload()}>Try again</GhostBtn>
        </div>
      </div>
    );
  }
  return <JobDetail jobId={jobId} role={state.data.role} memberName={state.data.accountName} solo={state.data.isSolo} />;
}

// One primary next step (Rob, Dec 29, 2026): opening the app
// shouldn't require figuring out — the next action pops.
// Priority: approvals waiting > overdue money > finish setup >
// stale lead > start estimate. Plain labels, one button.

export interface NextStepInput {
  role: "office" | "field";
  /** Solo unified flow: no office/field words, no approve-own step. */
  solo?: boolean;
  guidedSetupCompleted: boolean;
  /** Draft lines waiting for office approval, with a job to open. */
  draftApproval: { count: number; jobId: number | null } | null;
  overdueInvoice: { jobId: number | null; text: string } | null;
  staleLead: { jobId: number | null; text: string } | null;
  jobCount: number;
  /** Field: next scheduled/in-progress job to open. */
  nextJob: { id: number; title: string; status: string } | null;
}

export interface NextStep {
  label: string;
  detail: string;
  button: string;
  href: string;
}

export function primaryNextStep(input: NextStepInput): NextStep {
  if (input.role === "office" && input.draftApproval && input.draftApproval.count > 0) {
    return {
      label: input.solo ? "Check these prices" : "Review approvals",
      detail: input.solo
        ? `${input.draftApproval.count} draft line${input.draftApproval.count === 1 ? "" : "s"} to check before the customer sees a price.`
        : `${input.draftApproval.count} draft line${input.draftApproval.count === 1 ? "" : "s"} waiting for your approval before any customer sees a price.`,
      button: input.solo ? "Check prices" : "Review now",
      href: input.draftApproval.jobId
        ? `/jobs/${input.draftApproval.jobId}?section=estimate`
        : "/jobs",
    };
  }
  if (input.role === "office" && input.overdueInvoice) {
    return {
      label: "Chase overdue invoice",
      detail: input.overdueInvoice.text,
      button: "Open job",
      href: input.overdueInvoice.jobId ? `/jobs/${input.overdueInvoice.jobId}` : "/money",
    };
  }
  if (input.role === "office" && !input.guidedSetupCompleted) {
    return {
      label: "Finish Advisor setup",
      detail: "Business type, service area, and markup — two minutes, then estimates draft your way.",
      button: "Finish setup",
      href: "/setup/advisor",
    };
  }
  if (input.staleLead) {
    return {
      label: "Follow up this lead",
      detail: input.staleLead.text,
      button: "Open lead",
      href: input.staleLead.jobId ? `/jobs/${input.staleLead.jobId}` : "/jobs",
    };
  }
  if (input.role === "field" && input.nextJob) {
    return {
      label: input.nextJob.status === "in_progress" ? "Keep working" : "Next job",
      detail: input.nextJob.title,
      button: "Open job",
      href: `/jobs/${input.nextJob.id}`,
    };
  }
  return {
    label: input.jobCount === 0 ? "Start your first estimate" : "Start an estimate",
    detail: input.solo
      ? "Photos and talk first — no customer or job needed. You check the prices before they go out."
      : "Photos and talk first — no customer or job needed. Office approves prices before they go out.",
    button: "⚡ Start estimate",
    href: "/estimates",
  };
}

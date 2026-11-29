// Shared frontend types — derived from the backend actions in
// lib/actions, so the UI can never drift from the contract in
// BACKEND.md. Type-only imports: the client bundle never pulls in
// server runtime.
import type {
  getAdvisorPreferences,
  listAdvisorAlerts,
} from "@/lib/actions/advisor";
import type { getDashboard } from "@/lib/actions/dashboard";
import type { getJob, listJobs } from "@/lib/actions/jobs";
import type { listCustomers } from "@/lib/actions/customers";
import type { getPriceBook } from "@/lib/actions/prices";
import type { getSession } from "@/lib/actions/session";
import type { getState } from "@/lib/actions/state";
import type { getSyncStatus, listSyncConflicts } from "@/lib/actions/sync";

export type Session = Awaited<ReturnType<typeof getSession>>;
export type State = Awaited<ReturnType<typeof getState>>;
export type Job = Awaited<ReturnType<typeof listJobs>>["jobs"][number];
export type JobDetailData = Awaited<ReturnType<typeof getJob>>;
export type Customer = Awaited<ReturnType<typeof listCustomers>>["customers"][number];
export type Dashboard = Awaited<ReturnType<typeof getDashboard>>;
export type PriceBook = Awaited<ReturnType<typeof getPriceBook>>;
export type SyncStatus = Awaited<ReturnType<typeof getSyncStatus>>;
export type SyncConflict = Awaited<
  ReturnType<typeof listSyncConflicts>
>["conflicts"][number];
export type AdvisorAlert = Awaited<
  ReturnType<typeof listAdvisorAlerts>
>["alerts"][number];
export type AdvisorPrefs = Awaited<
  ReturnType<typeof getAdvisorPreferences>
>;

export type Role = "field" | "office";
export type JobStatus = Job["status"];
export type LineItem = JobDetailData["lineItems"][number];
export type Invoice = JobDetailData["invoices"][number];
export type FrozenDoc = JobDetailData["documents"][number];

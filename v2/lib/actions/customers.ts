// Customer actions — the standalone port of v2's §4.3 group.
// deleteCustomer is OFFICE ONLY in the standalone (CHANGE from v2's
// any-role — see BACKEND.md "Decisions"). It still throws when the
// customer has any jobs.

"use server";

import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  applyCustomerCreate,
  db,
  dbError,
} from "@/lib/db/helpers";
import { requireOffice, requireSess } from "@/lib/db/session";
import { customerDeleteBlockedMessage } from "@/lib/customer-delete";
import type { CustomerRow, JobRow } from "@/lib/db/types";

/** Lists all customers in the business, alphabetical, with job counts. */
export async function listCustomers() {
  const sess = await requireSess();
  const client = await db();
  const [custRes, jobsRes] = await Promise.all([
    client.from("customers").select("*").eq("workspace_id", sess.wsId).order("name", { ascending: true }),
    client.from("jobs").select("customer_id, assigned_account_id").eq("workspace_id", sess.wsId),
  ]);
  const { data: rows, error } = custRes;
  if (error) throw dbError("Listing customers", error);
  const { data: allJobs, error: jobsErr } = jobsRes;
  if (jobsErr) throw dbError("Counting customer jobs", jobsErr);
  const counts = new Map<number, number>();
  for (const j of (allJobs ?? []) as Pick<
    JobRow,
    "customer_id" | "assigned_account_id"
  >[]) {
    // Field job counts cover only jobs they can see.
    if (
      sess.role !== "office" &&
      j.assigned_account_id != null &&
      j.assigned_account_id !== sess.accountId
    ) {
      continue;
    }
    counts.set(j.customer_id, (counts.get(j.customer_id) ?? 0) + 1);
  }
  return {
    customers: ((rows ?? []) as CustomerRow[]).map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      address: c.address,
      notes: c.notes,
      jobCount: counts.get(c.id) ?? 0,
    })),
  };
}

const saveCustomerRequest = z.object({
  id: z.number().int().nullable(),
  name: z.string().min(1).max(120),
  phone: z.string().max(40),
  email: z.string().max(120),
  address: z.string().max(300),
  notes: z.string().max(1000),
});

/** Creates a customer, or updates one when an id is given. Any role. */
export async function saveCustomer(input: z.infer<typeof saveCustomerRequest>) {
  const args = saveCustomerRequest.parse(input);
  const sess = await requireSess();
  const values = {
    name: args.name.trim(),
    phone: args.phone.trim(),
    email: args.email.trim(),
    address: args.address.trim(),
    notes: args.notes.trim(),
  };
  try {
    if (args.id != null) {
      const client = await createServerSupabaseClient();
      const { data, error } = await client
        .from("customers")
        .update(values)
        .eq("id", args.id)
        .eq("workspace_id", sess.wsId)
        .select("id");
      if (error) {
        console.error("saveCustomer: update failed", error);
        return { ok: false as const, error: "Couldn't save this customer. Please try again." };
      }
      if (!data || data.length === 0) {
        return { ok: false as const, error: "That customer couldn't be found in your business." };
      }
      return { ok: true as const, id: args.id };
    }
    const id = await applyCustomerCreate(sess, values);
    return { ok: true as const, id };
  } catch (e) {
    console.error("saveCustomer: failed", e);
    return { ok: false as const, error: "Couldn't save this customer. Please try again." };
  }
}

const deleteCustomerRequest = z.object({ customerId: z.number().int() });

/**
 * Deletes a customer that has no jobs. Office only.
 * Expected refusals RETURN { ok:false, error } — thrown server-action
 * errors are redacted by Next in production, so a thrown friendly
 * message never reaches the phone (Rob saw generic "Something went
 * wrong" deleting a customer with 2 jobs, Dec 26 2026).
 */
export async function deleteCustomer(input: z.infer<typeof deleteCustomerRequest>) {
  const args = deleteCustomerRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const { count, error } = await client
    .from("jobs")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", args.customerId)
    .eq("workspace_id", sess.wsId);
  if (error) {
    console.error("deleteCustomer: checking jobs failed", error);
    return { ok: false as const, error: "Couldn't check this customer's jobs. Please try again." };
  }
  if ((count ?? 0) > 0) {
    return { ok: false as const, error: customerDeleteBlockedMessage(count ?? 0) };
  }
  const { error: delErr } = await client
    .from("customers")
    .delete()
    .eq("id", args.customerId)
    .eq("workspace_id", sess.wsId);
  if (delErr) {
    console.error("deleteCustomer: delete failed", delErr);
    return { ok: false as const, error: "Couldn't delete this customer. Please try again." };
  }
  return { ok: true as const };
}

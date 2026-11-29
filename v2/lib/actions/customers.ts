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
import type { CustomerRow, JobRow } from "@/lib/db/types";

/** Lists all customers in the business, alphabetical, with job counts. */
export async function listCustomers() {
  const sess = await requireSess();
  const client = await db();
  const { data: rows, error } = await client
    .from("customers")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("name", { ascending: true });
  if (error) throw dbError("Listing customers", error);
  const { data: allJobs, error: jobsErr } = await client
    .from("jobs")
    .select("customer_id")
    .eq("workspace_id", sess.wsId);
  if (jobsErr) throw dbError("Counting customer jobs", jobsErr);
  const counts = new Map<number, number>();
  for (const j of (allJobs ?? []) as Pick<JobRow, "customer_id">[]) {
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
  if (args.id != null) {
    const client = await createServerSupabaseClient();
    const { error } = await client
      .from("customers")
      .update(values)
      .eq("id", args.id)
      .eq("workspace_id", sess.wsId);
    if (error) throw dbError("Saving the customer", error);
    return { id: args.id };
  }
  const id = await applyCustomerCreate(sess, values);
  return { id };
}

const deleteCustomerRequest = z.object({ customerId: z.number().int() });

/** Deletes a customer that has no jobs. Office only. */
export async function deleteCustomer(input: z.infer<typeof deleteCustomerRequest>) {
  const args = deleteCustomerRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const { data: theirJobs, error } = await client
    .from("jobs")
    .select("id")
    .eq("customer_id", args.customerId)
    .eq("workspace_id", sess.wsId)
    .limit(1);
  if (error) throw dbError("Checking the customer's jobs", error);
  if (theirJobs && theirJobs.length > 0) {
    throw new Error("This customer has jobs on file, so they can't be deleted.");
  }
  const { error: delErr } = await client
    .from("customers")
    .delete()
    .eq("id", args.customerId)
    .eq("workspace_id", sess.wsId);
  if (delErr) throw dbError("Deleting the customer", delErr);
  return { ok: true as const };
}

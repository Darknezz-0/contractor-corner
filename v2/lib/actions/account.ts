"use server";

// Account deletion (Play Store requirement + user right). Owner deleting
// removes the whole business workspace (FK cascade) and their login.
// A non-owner member deletes only their membership and login; business
// records stay with the business. Typed confirmation required.

import { z } from "zod";
import { requireSess } from "@/lib/db/session";
import { adminDb } from "@/lib/db/helpers";

const deleteInput = z.object({ confirm: z.literal("DELETE") });

export async function deleteAccount(input: z.infer<typeof deleteInput>) {
  deleteInput.parse(input);
  const sess = await requireSess();
  const admin = adminDb();
  if (sess.isOwner) {
    const { error } = await admin.from("workspaces").delete().eq("id", sess.wsId);
    if (error) throw new Error(`Deleting your business failed: ${error.message}`);
  } else {
    const { error } = await admin
      .from("memberships")
      .delete()
      .eq("workspace_id", sess.wsId)
      .eq("account_id", sess.accountId);
    if (error) throw new Error(`Removing your access failed: ${error.message}`);
  }
  await admin.from("accounts").delete().eq("id", sess.accountId);
  const { error: authError } = await admin.auth.admin.deleteUser(sess.accountId);
  if (authError) throw new Error(`Deleting your login failed: ${authError.message}`);
  return { deleted: true as const };
}

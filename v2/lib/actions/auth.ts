// Supabase Auth actions — email + password only in this stage.
// No other provider. The auth pages call these; the (auth)/callback
// route handles the email-confirmation / OAuth code exchange.

"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const emailPasswordRequest = z.object({
  email: z.string().email().max(120),
  password: z.string().min(8).max(128),
  displayName: z.string().min(1).max(80).optional(),
});

function authErrorMessage(message: string): string {
  // Keep Supabase's message when it is already plain language; never
  // leak anything that looks like a key or token.
  return message || "Something went wrong signing in — please try again.";
}

/** Creates the Auth user. The `accounts` row is made by createAccount. */
export async function signUp(input: z.infer<typeof emailPasswordRequest>) {
  const args = emailPasswordRequest.parse(input);
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.signUp({
    email: args.email.trim().toLowerCase(),
    password: args.password,
    options: {
      data: { display_name: args.displayName?.trim() ?? "" },
    },
  });
  if (error) throw new Error(authErrorMessage(error.message));
  return { ok: true as const };
}

/** Signs in with email + password, then goes to the app shell. */
export async function signIn(input: z.infer<typeof emailPasswordRequest>) {
  const args = emailPasswordRequest.parse(input);
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: args.email.trim().toLowerCase(),
    password: args.password,
  });
  if (error) throw new Error(authErrorMessage(error.message));
  redirect("/jobs");
}

/** Signs out and returns to the sign-in page. */
export async function signOut() {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();
  redirect("/sign-in");
}

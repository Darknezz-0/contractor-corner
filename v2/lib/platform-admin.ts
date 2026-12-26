// Platform-admin session check for route handlers (Dec 26, 2026).
// Mirrors the allowlist in lib/actions/admin.ts (ADMIN_EMAILS env, else
// Rob's platform addresses). Kept separate because admin.ts is a
// "use server" actions file; route handlers should not import it.

import { getAuthAccount } from "@/lib/db/session";

const DEFAULT_ADMINS = [
  "fieldndesk@gmail.com",
  "robmayberry1980@gmail.com",
  "robmayberry2020@gmail.com",
];

export async function isPlatformAdminSession(): Promise<boolean> {
  try {
    const { userEmail } = await getAuthAccount();
    const allow = (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const admins = allow.length > 0 ? allow : DEFAULT_ADMINS;
    return Boolean(userEmail && admins.includes(userEmail.toLowerCase()));
  } catch {
    return false;
  }
}

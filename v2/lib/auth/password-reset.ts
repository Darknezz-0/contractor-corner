// Pure helpers for the forgot/reset password flow (Rob, Dec 26, 2026).
// Kept separate from the server actions so the copy and validation
// rules are unit-testable without Supabase.

/**
 * Anti-enumeration notice: the exact same message whether or not an
 * account exists for the email, so the form can't be used to probe
 * which addresses have FieldNDesk accounts.
 */
export const RESET_REQUEST_NOTICE =
  "If an account uses that email, a password reset link is on its way. Check your inbox (and spam), tap the newest link, and choose a new password. The link works once and expires in about an hour.";

export const RESET_LINK_EXPIRED =
  "That reset link was already used or has expired. Request a fresh one below — the newest link is the one that works.";

export const MIN_PASSWORD_LENGTH = 8;

/** Returns a friendly error string, or null when the password is OK. */
export function validateNewPassword(
  password: string,
  confirm: string,
): string | null {
  if (!password || password.length < MIN_PASSWORD_LENGTH) {
    return `Use at least ${MIN_PASSWORD_LENGTH} characters for your new password.`;
  }
  if (password.length > 200) {
    return "That password is too long — keep it under 200 characters.";
  }
  if (password !== confirm) {
    return "Those passwords don't match. Type the same new password in both boxes.";
  }
  return null;
}

/** Maps a Supabase updateUser error to plain language. Never raw. */
export function resetErrorMessage(message: string): string {
  const m = (message || "").toLowerCase();
  if (
    m.includes("session") ||
    m.includes("jwt") ||
    m.includes("expired") ||
    m.includes("not authenticated") ||
    m.includes("auth session missing")
  ) {
    return RESET_LINK_EXPIRED;
  }
  if (m.includes("different from the old") || m.includes("same password")) {
    return "That's your current password. Choose a different one.";
  }
  if (m.includes("rate limit") || m.includes("too many")) {
    return "Too many tries just now. Wait a few minutes and try again.";
  }
  if (m.includes("password")) {
    return `That password doesn't meet the requirements — use at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  return "Something went wrong updating your password — request a fresh reset link and try again.";
}

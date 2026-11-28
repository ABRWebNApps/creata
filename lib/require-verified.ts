import type { User } from "@supabase/supabase-js";

/**
 * Email-verification gate for API routes (fix list 6b).
 *
 * Supabase only issues a session for a confirmed address when "Confirm email"
 * is enabled in Auth > Providers > Email, but that is a dashboard setting: this
 * helper enforces the same rule in code so a mis-set project cannot let an
 * unverified account read or write user data.
 *
 * Usage, directly after a route resolves the caller's token:
 *
 *   const { data: { user } } = await client.auth.getUser(token);
 *   if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
 *   if (!isVerified(user)) return NextResponse.json({ error: "Email not verified" }, { status: 403 });
 */
export function isVerified(user: User | null | undefined): user is User {
  if (!user) return false;
  return Boolean(user.email_confirmed_at ?? user.confirmed_at);
}

export const UNVERIFIED_RESPONSE = {
  error: "Email not verified. Confirm your email address to continue.",
  code: "email_not_verified",
} as const;

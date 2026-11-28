import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

/**
 * Social proof feed (fix list: "Social proof popup").
 *
 * This deliberately serves REAL events only. The spec's own caution applies:
 * inventing "[Name] bought Premium" would be deceptive and legally risky, so
 * this endpoint reads actual signups (auth.users) and actual purchases
 * (user_plans.total_purchased) and returns nothing when there is nothing real
 * to show. The client renders nothing in that case.
 *
 * Anonymisation: no email address ever leaves the server. A display name is
 * derived from the email local part and is only included when
 * SOCIAL_PROOF_SHOW_NAMES=true is set, i.e. the operator has decided that
 * first-name social proof is acceptable for the audience and jurisdiction.
 */

const SHOW_NAMES = process.env.SOCIAL_PROOF_SHOW_NAMES === "true";

/** "john.doe@x.com" -> "John D."; returns null when names are switched off. */
function displayName(email: string | null | undefined): string | null {
  if (!SHOW_NAMES || !email) return null;
  const local = email.split("@")[0] ?? "";
  const parts = local.split(/[._\-+]+/).filter(Boolean);
  if (parts.length === 0) return null;
  const first = parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase();
  const surnameInitial = parts.length > 1 ? ` ${parts[1].charAt(0).toUpperCase()}.` : "";
  return first + surnameInitial;
}

type ProofEvent = {
  type: "signup" | "purchase" | "search";
  plan: string | null;
  name: string | null;
  platform?: string | null;
  count?: number | null;
  at: string;
};

export async function GET() {
  try {
    const events: ProofEvent[] = [];

    // Purchases: a paid plan on the row that carries the credits.
    const { data: plans } = await supabaseAdmin
      .from("user_plans")
      .select("user_id, plan, total_purchased, updated_at")
      .gt("total_purchased", 0)
      .order("updated_at", { ascending: false })
      .limit(20);

    // Signups: recent accounts from the auth schema (service role only).
    const { data: usersPage } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });

    const purchasedIds = new Set(((plans as any[]) ?? []).map((p) => p.user_id as string));
    const emailById = new Map<string, string | null>();
    for (const u of (usersPage as any)?.users ?? []) emailById.set(u.id, u.email ?? null);

    for (const plan of (plans as any[]) ?? []) {
      events.push({
        type: "purchase",
        plan: String(plan.plan ?? ""),
        name: displayName(emailById.get(plan.user_id)),
        at: plan.updated_at,
      });
    }

    // Real product activity: searches run by users (logged by app/page.tsx).
    const { data: searchRows } = await supabaseAdmin
      .from("activity_logs")
      .select("user_id, email, action, details, created_at")
      .eq("action", "search")
      .order("created_at", { ascending: false })
      .limit(20);

    for (const row of (searchRows as any[]) ?? []) {
      const d = (row.details ?? {}) as Record<string, unknown>;
      const platform = typeof d.platform === "string" ? d.platform : null;
      const found = typeof d.total_found === "number" ? d.total_found : null;
      events.push({
        type: "search",
        plan: null,
        name: displayName(row.email),
        platform,
        count: found,
        at: row.created_at,
      });
    }

    const signups = ((usersPage as any)?.users ?? [])
      .filter((u: any) => u.email_confirmed_at && !purchasedIds.has(u.id))
      .sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 20);

    for (const u of signups) {
      events.push({ type: "signup", plan: null, name: displayName(u.email), at: u.created_at });
    }

    events.sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());

    return NextResponse.json(
      { events: events.slice(0, 40), showNames: SHOW_NAMES },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } }
    );
  } catch (error) {
    console.error("[social-proof] failed", error);
    // Fail closed: an empty feed means the popup stays hidden.
    return NextResponse.json({ events: [], showNames: SHOW_NAMES }, { status: 200 });
  }
}

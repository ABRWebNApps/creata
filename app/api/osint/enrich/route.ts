import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { enrichLead } from "@/lib/osint/engine";
import { MAX_CRAWL_PER_QUERY } from "@/lib/osint/config";
import { enrichWithProviders } from "@/lib/osint/providers";
import { checkAndDeductCredits } from "@/lib/credit-enforcement";
import { isVerified, UNVERIFIED_RESPONSE } from "@/lib/require-verified";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

function getAuthUser(token: string) {
  const authClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return authClient.auth.getUser(token);
}

// POST /api/osint/enrich, enrich a single lead
export async function POST(request: NextRequest) {
  try {
    // 1. Authenticate
    const token = (request.headers.get("authorization") || "").replace("Bearer ", "").trim();
    if (!token) {
      return NextResponse.json({ error: "Unauthorized: no token" }, { status: 401 });
    }
    const { data: { user }, error: userError } = await getAuthUser(token);
    if (userError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!isVerified(user)) {
      return NextResponse.json(UNVERIFIED_RESPONSE, { status: 403 });
    }

    // 2. Check plan, enrichment only for Pro and Premium
    const adminClient = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: planData, error: planError } = await adminClient
      .from("user_plans")
      .select("plan, status")
      .eq("user_id", user.id)
      .maybeSingle();
    if (planError || !planData) {
      return NextResponse.json({ error: "No plan found for user" }, { status: 403 });
    }
    if (planData.status !== "active") {
      return NextResponse.json({ error: "Account is not active" }, { status: 403 });
    }
    const enrichedPlan = planData.plan === "agency" ? "premium" : planData.plan;
    if (enrichedPlan !== "pro" && enrichedPlan !== "premium") {
      return NextResponse.json({ error: "Upgrade required, enrichment is only available on Pro and Premium plans" }, { status: 403 });
    }

    // 3. Parse request body
    const body = await request.json();
    const { leadId } = body;
    if (!leadId) {
      return NextResponse.json({ error: "Missing leadId" }, { status: 400 });
    }

    // 3. Load lead from DB (security: verify ownership)
    const { data: lead, error: loadError } = await adminClient
      .from("saved_leads")
      .select("id, handle, nickname, platform, profile_url, bio, tags, pain_points, user_id")
      .eq("id", leadId)
      .single();

    if (loadError || !lead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }
    if (lead.user_id !== user.id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Extract contextual keywords from bio + stored tags/pain_points
    const leadKeywords: string[] = [];
    if (lead.bio) {
      const bioLower = lead.bio.toLowerCase();
      const nichePatterns: [RegExp, string][] = [
        [/\b(real\s*estate|property|housing)/i, 'real estate'],
        [/\b(coach|consultant|mentor|advisor)/i, 'consultant'],
        [/\b(marketer|growth|sales|gtm)/i, 'marketing'],
        [/\b(crypto|web3|blockchain)/i, 'crypto'],
        [/\b(fintech|finance|invest|trading)/i, 'finance'],
        [/\b(saas|b2b|enterprise)/i, 'saas'],
        [/\b(health|wellness|fitness|nutrition)/i, 'wellness'],
        [/\b(founder|ceo|owner|entrepreneur)/i, 'entrepreneur'],
        [/\b(developer|engineer|programmer)/i, 'developer'],
        [/\b(designer|artist|photographer)/i, 'creative'],
        [/\b(lawyer|legal|attorney)/i, 'legal'],
        [/\b(agency|freelancer|freelance)/i, 'agency'],
      ];
      for (const [pattern, label] of nichePatterns) {
        if (pattern.test(bioLower)) {
          leadKeywords.push(label);
        }
      }
    }
    // Add tags if present
    if (lead.tags && Array.isArray(lead.tags)) {
      for (const tag of lead.tags) {
        if (typeof tag === 'string' && !leadKeywords.includes(tag.toLowerCase())) {
          leadKeywords.push(tag);
        }
      }
    }
    // Add pain_points keywords if present
    if (lead.pain_points && Array.isArray(lead.pain_points)) {
      for (const pp of lead.pain_points) {
        if (typeof pp === 'string') {
          // Extract key noun phrases from pain points
          const words = pp.split(/\s+/).filter(w => w.length > 3).slice(0, 3);
          for (const w of words) {
            const wl = w.toLowerCase().replace(/[^a-z]/g, '');
            if (wl && !leadKeywords.includes(wl)) leadKeywords.push(wl);
          }
        }
      }
    }

    // 4. Run enrichment
    const result = await enrichLead({
      leadId: lead.id,
      leadNickname: lead.nickname,
      leadHandle: lead.handle,
      leadPlatform: lead.platform,
      leadProfileUrl: lead.profile_url,
      leadBio: lead.bio,
      leadKeywords,
      maxCrawlPerQuery: MAX_CRAWL_PER_QUERY,
    });

    // 4b. Tier-2 paid providers (Apify / Dropleads), fired ONLY when the
    //     free Tier-1 engine found no email. Env-gated; a no-op with no keys.
    let business: unknown = null;
    if (result.emails.length === 0) {
      try {
        const searchName = (lead.nickname || lead.handle || "").trim();
        const parts = searchName.split(/\s+/).filter(Boolean);
        const provider = await enrichWithProviders({
          fullName: searchName || null,
          firstName: parts[0] ?? null,
          lastName: parts.length > 1 ? parts[parts.length - 1] : null,
          title: null,
          country: null,
          knownDomain: null,
        });
        business = provider.business;
        if (provider.emails.length > 0) {
          result.emails.push(...provider.emails);
          const cost = Number(process.env.PROVIDER_EMAIL_CREDIT_COST ?? 3);
          const chk = await checkAndDeductCredits(user.id, cost);
          if (!chk.allowed) {
            console.warn("[osint] provider email found but credit deduction failed:", chk.error);
          }
        }
      } catch (e: unknown) {
        console.warn("[osint] provider tier error:", (e as { message?: string })?.message);
      }
    }

    // 5. Return results. Engine diagnostics are logged server-side only -
    //    raw search/crawl failures must never surface in the customer UI.
    if (result.errors.length > 0) {
      console.warn("[osint] enrich diagnostics:", result.errors.join(" | "));
    }
    return NextResponse.json({
      success: true,
      data: {
        emails: result.emails,
        phones: result.phones,
        aliases: result.aliases,
        business,
        errors: [],
        total_errors: result.errors.length,
      },
    });
  } catch (error: any) {
    console.error("Enrich API error:", error);
    return NextResponse.json({ error: error.message || "Internal error" }, { status: 500 });
  }
}
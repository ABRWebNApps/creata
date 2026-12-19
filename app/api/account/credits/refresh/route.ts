import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase";

export async function POST(request: NextRequest) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
  if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: creditsRemaining, error } = await supabaseAdmin.rpc("refresh_monthly_free_credit", {
    p_user_id: user.id,
  });
  if (error) return NextResponse.json({ error: "Free credits could not be refreshed" }, { status: 503 });

  return NextResponse.json(
    { credits_remaining: creditsRemaining },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

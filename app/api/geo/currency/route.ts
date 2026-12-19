import { NextRequest, NextResponse } from "next/server";
import { getPublicClientIp, lookupSignupGeo } from "@/lib/geo";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const ip = getPublicClientIp(request.headers);
  const geo = await lookupSignupGeo(ip);

  return NextResponse.json(
    { countryCode: geo.countryCode, currency: geo.currency },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";

/** Site-Bolt AI UI is disabled site-wide. Keep the route so clients get a clean response. */
export async function POST() {
  return NextResponse.json(
    { error: "Site-Bolt AI is currently unavailable." },
    { status: 410 }
  );
}

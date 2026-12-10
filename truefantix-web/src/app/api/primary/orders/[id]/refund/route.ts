export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requirePrimaryPilotBuyer } from "@/lib/primary/pilot-auth";
import { refundPaidPrimaryStagingOrder } from "@/lib/primary/staging-real-refund";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const csrf = await enforceOriginAndCsrf(req);
  if (!csrf.ok) return csrf.res;
  const gate = await requirePrimaryPilotBuyer(req);
  if (!gate.ok) return gate.res;
  try {
    const { id } = await context.params;
    const result = await refundPaidPrimaryStagingOrder({ orderId: id, requesterUserId: gate.user.id, buyerUserId: gate.user.id });
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "REFUND_FAILED" }, { status: 409, headers: { "Cache-Control": "private, no-store" } });
  }
}

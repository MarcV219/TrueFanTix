export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePrimaryPilotBuyer } from "@/lib/primary/pilot-auth";
import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { PrimaryEventSeatHoldService } from "@/lib/primary/seat-hold-service";
import { buildBuyerSeatHoldRequest } from "@/lib/primary/buyer-reserved-seat-checkout";

function noStore(response: NextResponse) { response.headers.set("Cache-Control", "private, no-store"); return response; }

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requirePrimaryPilotBuyer(req);
  if (!gate.ok) return gate.res;
  try {
    const { id: eventId } = await context.params;
    const body = await req.json().catch(() => null) as { layoutSnapshotId?: unknown; seatIds?: unknown } | null;
    const selection = buildBuyerSeatHoldRequest({
      layoutSnapshotId: typeof body?.layoutSnapshotId === "string" ? body.layoutSnapshotId : "",
      seatIds: Array.isArray(body?.seatIds) && body.seatIds.every((seatId) => typeof seatId === "string") ? body.seatIds as string[] : [],
    });
    const snapshot = await prisma.primaryEventLayoutSnapshot.findFirst({ where: { id: selection.layoutSnapshotId, eventId, event: { status: "APPROVED", organizer: { status: "APPROVED" } } }, select: { id: true } });
    if (!snapshot) return noStore(NextResponse.json({ ok: false, error: "EVENT_LAYOUT_NOT_FOUND" }, { status: 404 }));
    const holdToken = randomUUID();
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    const hold = await new PrimaryEventSeatHoldService(prisma as never).createExactHold({ eventId, layoutSnapshotId: snapshot.id, seatIds: selection.seatIds, holdToken, expiresAt });
    return noStore(NextResponse.json({ ok: true, hold }));
  } catch (error) {
    const code = error instanceof PrimaryDomainError ? error.code : "SEAT_HOLD_FAILED";
    return noStore(NextResponse.json({ ok: false, error: code }, { status: code === "EXACT_SEAT_UNAVAILABLE" || code === "SEAT_HOLD_CONFLICT" ? 409 : 400 }));
  }
}

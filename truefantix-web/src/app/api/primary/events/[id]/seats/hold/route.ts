export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePrimaryPilotBuyer } from "@/lib/primary/pilot-auth";
import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { PrimaryEventSeatHoldService } from "@/lib/primary/seat-hold-service";
import { buildBuyerBestAvailableSeatHoldRequest, buildBuyerSeatHoldRequest } from "@/lib/primary/buyer-reserved-seat-checkout";

function noStore(response: NextResponse) { response.headers.set("Cache-Control", "private, no-store"); return response; }

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const gate = await requirePrimaryPilotBuyer(req);
  if (!gate.ok) return gate.res;
  try {
    const { id: eventId } = await context.params;
    const body = await req.json().catch(() => null) as { selection?: unknown; layoutSnapshotId?: unknown; seatIds?: unknown; quantity?: unknown } | null;
    const bestAvailable = body?.selection === "BEST_AVAILABLE";
    const exactSelection = body?.selection === undefined;
    const expectedKeys = bestAvailable
      ? ["selection", "layoutSnapshotId", "quantity"]
      : ["layoutSnapshotId", "seatIds"];
    if (!body || (!bestAvailable && !exactSelection) || Object.keys(body).some((key) => !expectedKeys.includes(key))) {
      return noStore(NextResponse.json({ ok: false, error: "INVALID_REQUEST" }, { status: 400 }));
    }
    const bestSelection = bestAvailable
      ? buildBuyerBestAvailableSeatHoldRequest({ layoutSnapshotId: typeof body?.layoutSnapshotId === "string" ? body.layoutSnapshotId : "", quantity: body?.quantity as number })
      : null;
    const exactSeatSelection = bestAvailable
      ? null
      : buildBuyerSeatHoldRequest({
        layoutSnapshotId: typeof body?.layoutSnapshotId === "string" ? body.layoutSnapshotId : "",
        seatIds: Array.isArray(body?.seatIds) && body.seatIds.every((seatId) => typeof seatId === "string") ? body.seatIds as string[] : [],
      });
    const layoutSnapshotId = bestSelection?.layoutSnapshotId ?? exactSeatSelection?.layoutSnapshotId ?? "";
    const snapshot = await prisma.primaryEventLayoutSnapshot.findFirst({ where: { id: layoutSnapshotId, eventId, event: { status: "APPROVED", organizer: { status: "APPROVED" } } }, select: { id: true } });
    if (!snapshot) return noStore(NextResponse.json({ ok: false, error: "EVENT_LAYOUT_NOT_FOUND" }, { status: 404 }));
    const holdToken = randomUUID();
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    const holds = new PrimaryEventSeatHoldService(prisma as never);
    const hold = bestAvailable
      ? await holds.createBestAvailableHold({ eventId, layoutSnapshotId: snapshot.id, quantity: bestSelection!.quantity, holdToken, expiresAt })
      : await holds.createExactHold({ eventId, layoutSnapshotId: snapshot.id, seatIds: exactSeatSelection!.seatIds, holdToken, expiresAt });
    return noStore(NextResponse.json({ ok: true, hold }));
  } catch (error) {
    const code = error instanceof PrimaryDomainError ? error.code : "SEAT_HOLD_FAILED";
    return noStore(NextResponse.json({ ok: false, error: code }, { status: code === "EXACT_SEAT_UNAVAILABLE" || code === "INSUFFICIENT_AVAILABLE_SEATS" || code === "SEAT_HOLD_CONFLICT" ? 409 : 400 }));
  }
}

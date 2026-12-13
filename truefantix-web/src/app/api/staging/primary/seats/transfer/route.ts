export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryEventSeatTransferService } from "@/lib/primary/seat-transfer-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole } from "@/lib/primary/staging-console";

function json(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function value(body: Record<string, unknown>, key: string) {
  return typeof body[key] === "string" ? body[key].trim() : "";
}

/** Staging-only buyer boundary for a lifecycle-linked reserved-seat transfer. */
export async function POST(req: Request) {
  const csrf = await enforceOriginAndCsrf(req);
  if (!csrf.ok) return csrf.res;
  const capability = requirePrimaryStagingConsole();
  const actor = await requirePrimaryStagingActor();
  if (!actor) return json({ ok: false, error: "NOT_AUTHENTICATED" }, { status: 401 });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || Array.isArray(body)) return json({ ok: false, error: "INVALID_REQUEST" }, { status: 400 });
  const eventSeatId = value(body, "eventSeatId");
  const recipientUserId = value(body, "recipientUserId");
  const recipientTicketId = value(body, "recipientTicketId");
  const requestId = value(body, "requestId");
  if (!eventSeatId || !recipientUserId || !recipientTicketId || !requestId || requestId.length > 160) {
    return json({ ok: false, error: "TRANSFER_INPUT_REQUIRED" }, { status: 400 });
  }
  const assignment = await prisma.primaryEventSeatAssignment.findFirst({
    where: { eventSeatId, currentHolderUserId: actor.id },
    select: { organizerId: true, eventId: true, layoutSnapshotId: true },
  });
  if (!assignment) return json({ ok: false, error: "SEAT_TRANSFER_NOT_AUTHORIZED" }, { status: 403 });
  try {
    const result = await new PrimaryEventSeatTransferService(prisma as never, capability).transfer({
      organizerId: assignment.organizerId,
      eventId: assignment.eventId,
      layoutSnapshotId: assignment.layoutSnapshotId,
      eventSeatId,
      actorUserId: actor.id,
      recipientUserId,
      recipientTicketId,
      requestId,
    });
    return json({ ok: true, ...result });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "SEAT_TRANSFER_FAILED" }, { status: 409 });
  }
}

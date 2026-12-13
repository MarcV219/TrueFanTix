export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole, STAGING_ORGANIZER_EMAIL } from "@/lib/primary/staging-console";
import { refundPaidPrimaryStagingOrder } from "@/lib/primary/staging-real-refund";

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const csrf = await enforceOriginAndCsrf(req); if (!csrf.ok) return csrf.res;
  requirePrimaryStagingConsole();
  const actor = await requirePrimaryStagingActor(); if (!actor || actor.email !== STAGING_ORGANIZER_EMAIL) return NextResponse.json({ ok: false, error: "ORGANIZER_SESSION_REQUIRED" }, { status: 401 });
  const { id } = await context.params;
  const order = await prisma.primaryOrder.findUnique({ where: { id }, select: { organizerId: true } }); if (!order) return NextResponse.json({ ok: false, error: "ORDER_NOT_FOUND" }, { status: 404 });
  const membership = await prisma.primaryOrganizerMembership.findFirst({ where: { organizerId: order.organizerId, userId: actor.id, status: "ACTIVE", role: { in: ["OWNER", "FINANCE"] } } });
  if (!membership) return NextResponse.json({ ok: false, error: "REFUND_ROLE_REQUIRED" }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const ticketId = typeof body.ticketId === "string" ? body.ticketId.trim() : "";
  try {
    const result = await refundPaidPrimaryStagingOrder({ orderId: id, requesterUserId: actor.id, authorizedOrganizerId: order.organizerId, ticketIds: ticketId ? [ticketId] : undefined, organizerActor: { id: actor.id, role: actor.role } });
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "REFUND_FAILED" }, { status: 409 }); }
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole, STAGING_ORGANIZER_EMAIL } from "@/lib/primary/staging-console";

const noStore = <T extends NextResponse>(response: T) => { response.headers.set("Cache-Control", "private, no-store"); return response; };
const csv = (value: unknown) => {
  const raw = String(value ?? "");
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
};

export async function GET(req: Request) {
  requirePrimaryStagingConsole();
  const actor = await requirePrimaryStagingActor();
  if (!actor || actor.email !== STAGING_ORGANIZER_EMAIL) return noStore(NextResponse.json({ ok: false }, { status: 401 }));
  const { searchParams } = new URL(req.url);
  const eventId = searchParams.get("eventId") ?? "";
  const kind = searchParams.get("kind") === "sales" ? "sales" : "attendees";
  const membership = await prisma.primaryOrganizerMembership.findFirst({ where: { userId: actor.id, status: "ACTIVE", role: { in: ["OWNER", "FINANCE", "EVENT_MANAGER", "BOX_OFFICE", "READ_ONLY"] }, organizer: { events: { some: { id: eventId } } } } });
  if (!membership) return noStore(NextResponse.json({ ok: false }, { status: 404 }));
  const event = await prisma.primaryEvent.findFirst({ where: { id: eventId, organizerId: membership.organizerId }, include: { orders: { include: { buyer: true, admissionTickets: { include: { scans: { orderBy: { scannedAt: "desc" }, take: 1 } } }, refunds: true } } } });
  if (!event) return noStore(NextResponse.json({ ok: false }, { status: 404 }));
  const lines = kind === "attendees"
    ? [["event", "order", "buyer_name", "buyer_email", "ticket_number", "ticket_status", "last_scan_result", "last_scan_at"], ...event.orders.flatMap((order) => order.admissionTickets.map((ticket) => [event.title, order.id, `${order.buyer.firstName} ${order.buyer.lastName}`, order.buyer.email, ticket.unitNumber, ticket.status, ticket.scans[0]?.result ?? "", ticket.scans[0]?.scannedAt.toISOString() ?? ""]))]
    : [["event", "order", "order_status", "gross_minor", "currency", "refund_status", "refund_minor", "created_at"], ...event.orders.flatMap((order) => order.refunds.length ? order.refunds.map((refund) => [event.title, order.id, order.status, order.grossTotalMinor, order.currency, refund.status, refund.requestedAmountMinor, order.createdAt.toISOString()]) : [[event.title, order.id, order.status, order.grossTotalMinor, order.currency, "", 0, order.createdAt.toISOString()]])];
  const body = lines.map((line) => line.map(csv).join(",")).join("\r\n");
  return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${kind}-${event.id}.csv"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}

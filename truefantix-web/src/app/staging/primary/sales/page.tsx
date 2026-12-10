import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole, STAGING_ORGANIZER_EMAIL } from "@/lib/primary/staging-console";
import { PrimarySalesClient } from "./primary-sales-client";

export const dynamic = "force-dynamic";

export default async function PrimarySalesPage() {
  try { requirePrimaryStagingConsole(); } catch { notFound(); }
  const actor = await requirePrimaryStagingActor(); if (!actor || actor.email !== STAGING_ORGANIZER_EMAIL) notFound();
  const memberships = await prisma.primaryOrganizerMembership.findMany({ where: { userId: actor.id, status: "ACTIVE", role: { in: ["OWNER", "FINANCE", "EVENT_MANAGER", "BOX_OFFICE"] } }, select: { organizerId: true, role: true } });
  const refundableOrganizerIds = new Set(memberships.filter((membership) => ["OWNER", "FINANCE"].includes(membership.role)).map((membership) => membership.organizerId));
  const orders = await prisma.primaryOrder.findMany({ where: { organizerId: { in: memberships.map((membership) => membership.organizerId) } }, include: { event: true, buyer: { select: { firstName: true, lastName: true, email: true } }, admissionTickets: { orderBy: { unitNumber: "asc" } }, refunds: { orderBy: { createdAt: "desc" } } }, orderBy: { createdAt: "desc" }, take: 100 });
  const data = orders.map((order) => ({ id: order.id, eventTitle: order.event.title, buyer: `${order.buyer.firstName} ${order.buyer.lastName}`, buyerEmail: order.buyer.email, status: order.status, totalMinor: order.grossTotalMinor, currency: order.currency, createdAt: order.createdAt.toISOString(), canRefund: refundableOrganizerIds.has(order.organizerId), tickets: order.admissionTickets.map((ticket) => ({ id: ticket.id, unitNumber: ticket.unitNumber, status: ticket.status })), refunds: order.refunds.map((refund) => ({ id: refund.id, status: refund.status, amountMinor: refund.requestedAmountMinor })) }));
  return <PrimarySalesClient initialOrders={data} />;
}

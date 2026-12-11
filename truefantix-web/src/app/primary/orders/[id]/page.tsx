import Link from "next/link";
import QRCode from "qrcode";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getUserIdFromSessionCookie } from "@/lib/auth/session";
import { requirePrimaryPreflight } from "@/lib/primary/config";
import { PrimaryAdmissionService, requirePrimaryAdmissionTestConfig } from "@/lib/primary/admission-service";
import { getPrimaryBuyerSupportLifecycle } from "@/lib/primary/buyer-support-lifecycle";
import { canShowPrimaryManualRefund, getPrimaryBuyerEventException } from "@/lib/primary/buyer-event-exception";
import { StagingRefundButton } from "./staging-refund-button";
import { TicketDisplayCard } from "./ticket-display-card";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function PrimaryOrderPage({ params }: { params: Promise<{ id: string }> }) {
  let capability;
  try { capability = requirePrimaryPreflight(); if (capability.environmentId !== "isolated-preview" || process.env.VERCEL_ENV !== "preview") notFound(); } catch { notFound(); }
  const userId = await getUserIdFromSessionCookie(); if (!userId) notFound(); const { id } = await params;
  const order = await prisma.primaryOrder.findFirst({ where: { id, buyerUserId: userId }, include: { event: { include: { cancellations: { orderBy: { createdAt: "desc" }, take: 1 } } }, lines: true, paymentAttempt: true, refunds: { orderBy: { createdAt: "desc" }, take: 1 }, admissionTickets: { include: { credential: true }, orderBy: { unitNumber: "asc" } } } });
  if (!order) notFound();
  const admission = new PrimaryAdmissionService(prisma, capability, requirePrimaryAdmissionTestConfig(capability));
  const eventException = getPrimaryBuyerEventException(order.event.cancellations[0]?.status);
  const tickets = await Promise.all(order.admissionTickets.map(async (ticket) => {
    if (!ticket.credential || ticket.status === "VOIDED" || eventException?.blocksAdmission) return { ticket, qr: null };
    const token = admission.reconstructToken(ticket.credential);
    return { ticket, qr: await QRCode.toDataURL(token, { margin: 2, width: 320 }) };
  }));
  const latestRefund = order.refunds[0];
  const canRefund = canShowPrimaryManualRefund({ orderStatus: order.status, paymentStatus: order.paymentAttempt?.status, ticketStatuses: tickets.map(({ ticket }) => ticket.status), exception: eventException });
  const support = getPrimaryBuyerSupportLifecycle({ orderStatus: order.status, paymentStatus: order.paymentAttempt?.status, refundStatus: latestRefund?.status, ticketStatuses: tickets.map(({ ticket }) => ticket.status) });
  return <main className="mx-auto min-h-screen max-w-3xl px-5 py-10">
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold">Isolated staging · Stripe test mode</div>
    <div className="mt-6 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-3xl font-bold">Order status</h1><p className="mt-2 text-slate-600">{order.event.title} · {order.event.venueName}</p></div><Link href="/primary/tickets" className="font-semibold text-blue-700 underline">My official tickets</Link></div>
    <div className="mt-4 rounded-xl border border-slate-200 p-4 text-sm"><strong>Receipt</strong><br />Order {order.id}<br />{new Intl.DateTimeFormat("en-CA", { dateStyle: "full", timeStyle: "short", timeZone: order.event.timezone }).format(order.event.startsAtLocal)}<br />Total: {(order.grossTotalMinor / 100).toLocaleString("en-CA", { style: "currency", currency: order.currency })} {order.currency}</div>
    <div className="mt-6 grid gap-3 sm:grid-cols-3">{[["Order", order.status], ["Payment", order.paymentAttempt?.status ?? "NOT_STARTED"], ["Tickets", String(order.admissionTickets.length)]].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-100 p-4"><p className="text-xs text-slate-500">{label}</p><p className="font-bold">{value}</p></div>)}</div>
    {eventException && <section className="mt-6 rounded-2xl border border-amber-300 bg-amber-50 p-5" aria-labelledby="primary-event-exception-heading"><h2 id="primary-event-exception-heading" className="text-xl font-semibold">Event exception</h2><p className="mt-2 text-sm font-semibold">{eventException.title}</p><p className="mt-1 text-sm text-slate-700">{eventException.message}</p></section>}
    {latestRefund && <div className={`mt-6 rounded-xl border p-4 ${latestRefund.status === "SUCCEEDED" ? "border-emerald-200 bg-emerald-50" : "border-amber-300 bg-amber-50"}`}><p className="font-semibold">Refund: {latestRefund.status}</p><p className="text-sm">{(latestRefund.requestedAmountMinor / 100).toLocaleString("en-CA", { style: "currency", currency: latestRefund.currency })} · {latestRefund.finalityReason ?? latestRefund.reason}</p></div>}
    {tickets.length > 0 && <section className="mt-6 rounded-2xl border border-emerald-200 p-5"><h2 className="text-xl font-semibold">Your scannable tickets</h2><p className="mt-1 text-sm text-slate-600">Each QR contains a signed, event-bound credential. Screenshots are accepted by the gate scanner until the ticket is checked in or revoked. Keep it private like a physical ticket.</p><div className="mt-4 grid gap-4 sm:grid-cols-2">{tickets.map(({ ticket, qr }) => <TicketDisplayCard key={ticket.id} label={`${order.lines[0]?.ticketTypeNameSnapshot} #${ticket.unitNumber}`} status={ticket.status} qr={qr} eventTitle={order.event.title} admissionBlocked={eventException?.blocksAdmission ?? false} />)}</div></section>}
    {canRefund && <StagingRefundButton orderId={order.id} />}
    <section className="mt-6 rounded-2xl border border-slate-200 p-5" aria-labelledby="primary-support-heading"><h2 id="primary-support-heading" className="text-xl font-semibold">Ticket transfer and support</h2><p className="mt-2 text-sm font-semibold">Official Primary tickets stay with the purchasing account and cannot be transferred through TrueFanTix.</p><p className="mt-2 text-sm text-slate-700"><strong>{support.title}.</strong> {support.message}</p><p className="mt-3 text-sm text-slate-700">For help, contact the organizer at <a className="font-semibold text-blue-700 underline" href={`mailto:${order.event.contactEmail}`}>{order.event.contactEmail}</a> and include order reference <span className="font-mono text-xs">{order.id}</span>. Do not email a QR image or credential.</p></section>
    <p className="mt-6 text-sm text-slate-500">If the payment was just submitted, refresh after Stripe’s test webhook is delivered.</p>
  </main>;
}

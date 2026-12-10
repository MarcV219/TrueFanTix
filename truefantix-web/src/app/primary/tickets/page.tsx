import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getUserIdFromSessionCookie } from "@/lib/auth/session";
import { requirePrimaryPreflight } from "@/lib/primary/config";

export const dynamic = "force-dynamic";

export default async function PrimaryTicketWalletPage() {
  try { const capability = requirePrimaryPreflight(); if (capability.environmentId !== "isolated-preview" || process.env.VERCEL_ENV !== "preview") notFound(); } catch { notFound(); }
  const userId = await getUserIdFromSessionCookie(); if (!userId) notFound();
  const orders = await prisma.primaryOrder.findMany({ where: { buyerUserId: userId, admissionTickets: { some: {} } }, include: { event: true, lines: true, refunds: { orderBy: { createdAt: "desc" }, take: 1 }, admissionTickets: { orderBy: { unitNumber: "asc" } } }, orderBy: { createdAt: "desc" } });
  return <main className="mx-auto min-h-screen max-w-4xl px-5 py-10">
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm font-semibold">Isolated staging · official Primary tickets</div>
    <div className="mt-6 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-3xl font-bold">My official tickets</h1><p className="mt-2 text-slate-600">Open an order to display its signed gate credentials.</p></div><Link className="font-semibold text-blue-700 underline" href="/tickets?primary=staging">Browse tickets</Link></div>
    <div className="mt-6 space-y-4">{orders.length ? orders.map((order) => {
      const active = order.admissionTickets.filter((ticket) => ticket.status !== "VOIDED").length;
      return <article key={order.id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap justify-between gap-3"><div><h2 className="text-xl font-bold">{order.event.title}</h2><p className="mt-1 text-sm text-slate-600">{order.event.venueName} · {new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeStyle: "short", timeZone: order.event.timezone }).format(order.event.startsAtLocal)}</p><p className="mt-2 text-sm">{order.lines[0]?.ticketTypeNameSnapshot} · {active} active of {order.admissionTickets.length} · {(order.grossTotalMinor / 100).toLocaleString("en-CA", { style: "currency", currency: order.currency })}</p>{order.refunds[0] && <p className="mt-1 text-sm font-semibold text-rose-700">Latest refund: {order.refunds[0].status}</p>}</div><Link href={`/primary/orders/${order.id}`} className="h-fit rounded-lg bg-blue-700 px-4 py-2 font-bold text-white">View tickets</Link></div></article>;
    }) : <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-slate-600">No official tickets have been issued to this account.</div>}</div>
  </main>;
}

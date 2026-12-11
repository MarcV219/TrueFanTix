"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { summarizePrimaryOutboxRecovery } from "@/lib/primary/outbox-recovery";

type Ticket = { id: string; unitNumber: number; status: string; scans: Array<{ result: string; scannedAt: string }> };
type Refund = { id: string; status: string; requestedAmountMinor: number; createdAt: string };
type Order = { id: string; status: string; grossTotalMinor: number; currency: string; createdAt: string; buyer: { email: string; firstName: string; lastName: string }; admissionTickets: Ticket[]; refunds: Refund[] };
type Assignment = { id: string; status: string; membership: { id: string; user: { email: string } } };
type Event = { id: string; title: string; status: string; totalCapacity: number; startsAtLocal: string; ticketTypes: Array<{ id: string; name: string; allocatedQuantity: number; basePriceMinor: number; currency: string; status: string }>; orders: Order[]; assignments: Assignment[] };
type Membership = { id: string; role: string; status: string; user: { email: string; firstName: string; lastName: string }; eventAssignments: Array<{ id: string; status: string; event: { title: string } }> };
type Organizer = { id: string; displayName: string; paymentStatus: string; memberships: Membership[]; invitations: Array<{ id: string; emailNormalized: string; role: string; expiresAt: string }>; events: Event[]; auditEvents: Array<{ id: string; action: string; targetType: string; reason: string | null; createdAt: string }>; outboxMessages: Array<{ id: string; topic: string; status: string; attempts: number; availableAt: string; processingAt: string | null; deliveredAt: string | null; createdAt: string }> };
type ApiState = { ok: boolean; organizers: Array<{ role: string; organizer: Organizer }>; error?: string };

const roles = ["OWNER", "FINANCE", "EVENT_MANAGER", "BOX_OFFICE", "SCANNER", "READ_ONLY"];
const money = (minor: number, currency = "CAD") => (minor / 100).toLocaleString("en-CA", { style: "currency", currency });

export function PrimaryOperationsClient() {
  const [state, setState] = useState<ApiState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("SCANNER");
  const load = useCallback(async () => {
    setError("");
    const response = await fetch("/api/staging/primary/operations", { cache: "no-store" });
    const body = await response.json() as ApiState;
    if (!response.ok || !body.ok) { setError(body.error ?? "Unable to load organizer operations."); return; }
    setState(body);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const entry = state?.organizers[0];
  const organizer = entry?.organizer;
  const orders = useMemo(() => organizer?.events.flatMap((event) => event.orders.map((order) => ({ ...order, event }))) ?? [], [organizer]);
  const totals = useMemo(() => orders.reduce((sum, order) => ({
    gross: sum.gross + (order.status === "PAID" ? order.grossTotalMinor : 0),
    refunded: sum.refunded + order.refunds.filter((refund) => refund.status === "SUCCEEDED").reduce((value, refund) => value + refund.requestedAmountMinor, 0),
    issued: sum.issued + order.admissionTickets.filter((ticket) => ticket.status === "ISSUED").length,
    checked: sum.checked + order.admissionTickets.filter((ticket) => ticket.status === "CHECKED_IN").length,
    voided: sum.voided + order.admissionTickets.filter((ticket) => ticket.status === "VOIDED").length,
  }), { gross: 0, refunded: 0, issued: 0, checked: 0, voided: 0 }), [orders]);
  const matches = useMemo(() => { const needle = query.trim().toLowerCase(); return needle ? orders.filter((order) => [order.id, order.buyer.email, order.buyer.firstName, order.buyer.lastName, order.event.title].some((value) => value.toLowerCase().includes(needle))).slice(0, 20) : []; }, [orders, query]);
  const exceptions = useMemo(() => orders.filter((order) => ["PAYMENT_PROCESSING", "REFUND_PENDING"].includes(order.status) || order.refunds.some((refund) => ["REQUESTED", "PROCESSING", "RECONCILIATION_REQUIRED"].includes(refund.status))), [orders]);
  async function mutate(payload: Record<string, unknown>) {
    setBusy(true); setError("");
    try {
      const csrf = await (await fetch("/api/auth/csrf", { cache: "no-store" })).json() as { csrfToken: string };
      const response = await fetch("/api/staging/primary/operations", { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": csrf.csrfToken }, body: JSON.stringify({ organizerId: organizer?.id, ...payload }) });
      const body = await response.json() as { ok: boolean; error?: string };
      if (!response.ok || !body.ok) throw new Error(body.error ?? "Operation failed.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Operation failed."); }
    finally { setBusy(false); }
  }
  if (!state && !error) return <main className="mx-auto max-w-7xl p-8"><p>Loading organizer operations…</p></main>;
  if (!organizer) return <main className="mx-auto max-w-7xl p-8"><h1 className="text-2xl font-bold">Organizer operations</h1><p className="mt-4 text-rose-700">{error || "No authorized staging organizer was found."}</p></main>;
  return <main className="mx-auto min-h-screen max-w-7xl px-5 py-10">
    <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-wider text-amber-700">Isolated staging · payouts disabled</p><h1 className="text-3xl font-bold">Organizer operations</h1><p className="text-slate-600">{organizer.displayName} · signed in as {entry.role}</p></div><nav className="flex flex-wrap gap-4 text-blue-700 underline"><Link href="/staging/primary/sales">Sales</Link><Link href="/staging/primary/scanner">Scanner</Link><Link href="/staging/primary">Foundation console</Link></nav></div>
    {error && <div role="alert" className="mt-5 rounded-lg bg-rose-50 p-3 font-semibold text-rose-800">{error}</div>}
    <section aria-label="Finance summary" className="mt-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">{[["Gross", money(totals.gross)], ["Refunded", money(totals.refunded)], ["Net before fees/tax", money(totals.gross - totals.refunded)], ["Issued", totals.issued], ["Checked in", totals.checked], ["Voided", totals.voided]].map(([label, value]) => <div key={label} className="rounded-xl bg-slate-100 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-lg font-bold">{value}</p></div>)}</section>
    <div className="mt-7 grid gap-6 lg:grid-cols-2">
      <section className="rounded-2xl border p-5"><h2 className="text-xl font-bold">Events, inventory and exports</h2><div className="mt-4 space-y-4">{organizer.events.map((event) => { const sold = event.orders.flatMap((order) => order.admissionTickets).filter((ticket) => ticket.status !== "VOIDED").length; return <article key={event.id} className="rounded-xl bg-slate-50 p-4"><div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-bold">{event.title}</h3><p className="text-sm text-slate-600">{event.status} · {new Date(event.startsAtLocal).toLocaleString()}<br />Capacity {event.totalCapacity} · active tickets {sold} · available {Math.max(0, event.totalCapacity - sold)}</p></div><div className="flex gap-3 text-sm"><a className="text-blue-700 underline" href={`/api/staging/primary/exports?kind=attendees&eventId=${encodeURIComponent(event.id)}`}>Attendees CSV</a><a className="text-blue-700 underline" href={`/api/staging/primary/exports?kind=sales&eventId=${encodeURIComponent(event.id)}`}>Sales CSV</a></div></div><div className="mt-3 text-sm">{event.ticketTypes.map((ticket) => <p key={ticket.id}>{ticket.name}: {ticket.allocatedQuantity} allocated · {money(ticket.basePriceMinor, ticket.currency)} · {ticket.status}</p>)}</div><div className="mt-3"><label className="text-sm font-semibold" htmlFor={`assignment-${event.id}`}>Assign gate/event staff</label><select id={`assignment-${event.id}`} disabled={busy} defaultValue="" onChange={(e) => { if (e.target.value) void mutate({ action: "assign", eventId: event.id, membershipId: e.target.value }); }} className="ml-2 rounded border p-2"><option value="">Choose staff…</option>{organizer.memberships.filter((member) => member.status === "ACTIVE" && !event.assignments.some((assignment) => assignment.membership.id === member.id && assignment.status === "ACTIVE")).map((member) => <option key={member.id} value={member.id}>{member.user.email} · {member.role}</option>)}</select>{event.assignments.filter((assignment) => assignment.status === "ACTIVE").map((assignment) => <button key={assignment.id} disabled={busy} onClick={() => void mutate({ action: "revokeAssignment", eventId: event.id, assignmentId: assignment.id })} className="ml-2 mt-2 rounded border px-2 py-1 text-xs">Remove {assignment.membership.user.email}</button>)}</div></article>; })}</div></section>
      <section className="rounded-2xl border p-5"><h2 className="text-xl font-bold">Staff and roles</h2><form className="mt-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void mutate({ action: "invite", email: inviteEmail, role: inviteRole }); setInviteEmail(""); }}><input aria-label="Synthetic staff email" required value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="staff@name.example.invalid" className="min-w-64 flex-1 rounded border p-2"/><select aria-label="Role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} className="rounded border p-2">{roles.map((role) => <option key={role}>{role}</option>)}</select><button disabled={busy} className="rounded bg-slate-900 px-4 py-2 font-bold text-white disabled:opacity-50">Invite</button></form><p className="mt-2 text-xs text-slate-500">Staging accepts synthetic <code>.example.invalid</code> addresses only. Invitation tokens are never shown here.</p><div className="mt-4 space-y-3">{organizer.memberships.map((member) => <div key={member.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3"><span className="text-sm"><strong>{member.user.firstName} {member.user.lastName}</strong><br />{member.user.email} · {member.status}</span><select aria-label={`Role for ${member.user.email}`} disabled={busy || member.role === "OWNER"} value={member.role} onChange={(e) => void mutate({ action: "membership", membershipId: member.id, role: e.target.value })} className="rounded border p-2">{roles.map((role) => <option key={role}>{role}</option>)}</select></div>)}</div></section>
      <section className="rounded-2xl border p-5"><h2 className="text-xl font-bold">Support lookup</h2><label className="mt-4 block text-sm font-semibold" htmlFor="support-search">Order ID, buyer, email, or event</label><input id="support-search" value={query} onChange={(e) => setQuery(e.target.value)} className="mt-1 w-full rounded border p-2" placeholder="Search authorized organizer records"/><div className="mt-3 space-y-2">{query && matches.length === 0 && <p className="text-sm text-slate-600">No matching authorized orders.</p>}{matches.map((order) => <div key={order.id} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{order.event.title}</strong> · {order.status}<br />{order.buyer.firstName} {order.buyer.lastName} · {order.buyer.email}<br />Order {order.id} · {money(order.grossTotalMinor, order.currency)} · {order.admissionTickets.length} ticket(s)</div>)}</div></section>
      <section className="rounded-2xl border p-5"><h2 className="text-xl font-bold">Recovery and evidence</h2><p className="mt-2 text-sm text-slate-600">Provider retries remain fail-closed. Ambiguous payment/refund states require reconciliation evidence; this screen never fabricates provider success.</p><h3 className="mt-4 font-bold">Exceptions ({exceptions.length})</h3>{exceptions.length === 0 ? <p className="text-sm text-emerald-700">No stuck orders or refunds detected.</p> : exceptions.map((order) => <p key={order.id} className="mt-2 rounded bg-amber-50 p-2 text-sm">{order.id} · {order.status} · {order.event.title}</p>)}<h3 className="mt-4 font-bold">Outbox ({organizer.outboxMessages.length})</h3><div className="max-h-40 overflow-auto text-xs">{organizer.outboxMessages.map((item) => { const recovery = summarizePrimaryOutboxRecovery(item); return <div key={item.id} className={`border-b py-2 ${recovery.needsReview ? "bg-amber-50" : ""}`}><p>{recovery.label} · {item.topic} · attempts {item.attempts}</p><p className="text-slate-600">{recovery.detail}</p>{item.status === "PENDING" && <p className="text-slate-500">Next eligible delivery: {new Date(item.availableAt).toLocaleString()}</p>}{item.deliveredAt && <p className="text-slate-500">Delivered: {new Date(item.deliveredAt).toLocaleString()}</p>}</div>; })}</div><h3 className="mt-4 font-bold">Audit history</h3><div className="max-h-56 overflow-auto text-xs">{organizer.auditEvents.map((item) => <p key={item.id} className="border-b py-2">{new Date(item.createdAt).toLocaleString()} · {item.action} · {item.targetType}{item.reason ? ` · ${item.reason}` : ""}</p>)}</div></section>
    </div>
  </main>;
}

"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js";
import { apiFetch } from "@/lib/api-fetch";
import { buildBuyerCheckoutBody, isActiveBuyerReservedSeatHold, isBuyerReservedSeatHold, type BuyerReservedSeatHold } from "@/lib/primary/buyer-reserved-seat-checkout";
import { useBuyerSeatSelection } from "@/components/primary/buyer-seat-selection";

export type TicketType = { id: string; name: string; description: string | null; currency: string; basePriceMinor: number; minimumPerOrder: number | null; maximumPerOrder: number | null; available: number };
type Checkout = { orderId: string; expiresAt: string; amountMinor: number; currency: string; clientSecret: string; publishableKey: string };

function formatMoney(amountMinor: number, currency: string) {
  const normalizedCurrency = currency.toUpperCase();
  return `${(amountMinor / 100).toLocaleString("en-CA", { style: "currency", currency: normalizedCurrency })} ${normalizedCurrency}`;
}

function PaymentForm({ checkout }: { checkout: Checkout }) {
  const stripe = useStripe(); const elements = useElements();
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!stripe || !elements) return;
    setBusy(true); setError("");
    const result = await stripe.confirmPayment({ elements, confirmParams: { return_url: `${window.location.origin}/primary/orders/${encodeURIComponent(checkout.orderId)}` } });
    if (result.error) { setError(result.error.message ?? "Payment failed."); setBusy(false); }
  }
  return <form onSubmit={submit} className="mt-5 space-y-4"><PaymentElement /><button disabled={!stripe || busy} className="w-full rounded-lg bg-blue-700 px-4 py-3 font-bold text-white disabled:opacity-50">{busy ? "Processing…" : `Pay ${formatMoney(checkout.amountMinor, checkout.currency)}`}</button>{error && <p role="alert" className="text-sm text-red-700">{error}</p>}<p className="text-xs text-slate-500">Use a Stripe test card such as 4242 4242 4242 4242. No real charge is possible.</p></form>;
}

export function SeatHoldCountdown({ expiresAt, onExpire }: { expiresAt: string; onExpire: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const remainingSeconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
  useEffect(() => {
    if (remainingSeconds === 0) { onExpire(); return; }
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [onExpire, remainingSeconds]);
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = String(remainingSeconds % 60).padStart(2, "0");
  return <p role="status" className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Seat hold expires in {minutes}:{seconds}</p>;
}

export default function PrimaryCheckoutPanel({ eventId, ticketTypes }: { eventId: string; ticketTypes: TicketType[] }) {
  const selection = useBuyerSeatSelection();
  const [ticketTypeId, setTicketTypeId] = useState(ticketTypes[0]?.id ?? ""); const selected = ticketTypes.find((item) => item.id === ticketTypeId);
  const [quantity, setQuantity] = useState(selected?.minimumPerOrder ?? 1); const [checkout, setCheckout] = useState<Checkout | null>(null); const [activeSeatHold, setActiveSeatHold] = useState<BuyerReservedSeatHold | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const checkoutQuantity = selection?.selection?.seatIds.length ?? selection?.bestAvailableSelection?.quantity ?? quantity;
  const stripe = useMemo(() => checkout ? loadStripe(checkout.publishableKey) : null, [checkout]);
  async function reserve() {
    if (!selected) return; setBusy(true); setError("");
    const idempotencyKey = crypto.randomUUID();
    let hold: BuyerReservedSeatHold | undefined;
    const exactSelection = selection?.selection;
    const bestAvailableSelection = selection?.bestAvailableSelection;
    if (exactSelection || bestAvailableSelection) {
      const holdRequest = exactSelection
        ? exactSelection
        : { selection: "BEST_AVAILABLE", layoutSnapshotId: bestAvailableSelection!.layoutSnapshotId, quantity: bestAvailableSelection!.quantity };
      const holdResponse = await apiFetch(`/api/primary/events/${encodeURIComponent(eventId)}/seats/hold`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(holdRequest) });
      const holdBody = await holdResponse.json().catch(() => null);
      if (!holdResponse.ok || !isBuyerReservedSeatHold(holdBody?.hold) || !isActiveBuyerReservedSeatHold(holdBody.hold) || holdBody.hold.layoutSnapshotId !== (exactSelection?.layoutSnapshotId ?? bestAvailableSelection?.layoutSnapshotId) || (exactSelection ? holdBody.hold.seatIds.join("|") !== exactSelection.seatIds.join("|") : holdBody.hold.seatIds.length !== bestAvailableSelection?.quantity)) { setError(holdBody?.error ?? "Selected seats could not be held."); setBusy(false); return; }
      hold = holdBody.hold;
      setActiveSeatHold(hold!);
    }
    const response = await apiFetch(`/api/primary/events/${encodeURIComponent(eventId)}/checkout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(buildBuyerCheckoutBody({ ticketTypeId, quantity: checkoutQuantity, idempotencyKey, hold })) });
    const body = await response.json().catch(() => null);
    if (!response.ok) { setError(body?.error === "STAGING_BUYER_REQUIRED" || body?.error === "NOT_AUTHENTICATED" ? "Open the staging console and choose Use buyer first." : body?.error ?? "Checkout could not start."); setBusy(false); return; }
    setCheckout(body.checkout); setBusy(false);
  }
  function expireSeatHold() {
    setActiveSeatHold(null); setCheckout(null); selection?.clearSeatSelection(); setError("Your seat hold expired. Choose seats again to continue.");
  }
  if (!selected) return <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">No tickets available.</aside>;
  if (checkout && stripe) return <aside className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm"><h2 className="text-xl font-semibold">Test checkout</h2><p className="mt-1 text-xs text-slate-500">Reservation held until {new Date(checkout.expiresAt).toLocaleTimeString()}</p>{activeSeatHold && <SeatHoldCountdown expiresAt={activeSeatHold.expiresAt} onExpire={expireSeatHold} />}<Elements stripe={stripe} options={{ clientSecret: checkout.clientSecret }}><PaymentForm checkout={checkout} /></Elements></aside>;
  const minimum = selected.minimumPerOrder ?? 1; const maximum = Math.min(selected.maximumPerOrder ?? 10, selected.available);
  return <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="text-xl font-semibold">Tickets</h2><label className="mt-4 block text-sm font-semibold">Ticket type<select className="mt-1 w-full rounded-lg border border-slate-300 p-3" value={ticketTypeId} onChange={(event) => { const next = ticketTypes.find((item) => item.id === event.target.value); setTicketTypeId(event.target.value); setQuantity(next?.minimumPerOrder ?? 1); }}>{ticketTypes.map((type) => <option key={type.id} value={type.id}>{type.name} · {formatMoney(type.basePriceMinor, type.currency)}</option>)}</select></label><p className="mt-2 text-xs text-slate-500">{selected.description} · {selected.available} remaining</p>{selection?.selection && <p className="mt-2 rounded-lg bg-blue-50 p-2 text-xs text-blue-900">{selection.selection.seatIds.length} reserved seat(s) selected; checkout quantity follows the selected seats.</p>}{selection?.bestAvailableSelection && <p className="mt-2 rounded-lg bg-blue-50 p-2 text-xs text-blue-900">Best available: {selection.bestAvailableSelection.quantity} reserved seat(s) will be selected and held before checkout.</p>}{activeSeatHold && <SeatHoldCountdown expiresAt={activeSeatHold.expiresAt} onExpire={expireSeatHold} />}<label className="mt-4 block text-sm font-semibold">Quantity<input className="mt-1 w-full rounded-lg border border-slate-300 p-3" type="number" min={minimum} max={maximum} value={checkoutQuantity} disabled={Boolean(selection?.selection || selection?.bestAvailableSelection)} onChange={(event) => setQuantity(Number(event.target.value))} /></label><div className="mt-5 flex justify-between border-t pt-4 font-bold"><span>Total</span><span>{formatMoney(selected.basePriceMinor * checkoutQuantity, selected.currency)}</span></div><button onClick={() => void reserve()} disabled={busy || selected.available < minimum || checkoutQuantity < minimum || checkoutQuantity > maximum} className="mt-4 w-full rounded-lg bg-blue-700 px-4 py-3 font-bold text-white disabled:opacity-50">{busy ? "Preparing…" : selection?.selection ? "Hold selected seats and continue" : selection?.bestAvailableSelection ? "Hold best available seats and continue" : "Reserve and continue"}</button>{error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}<p className="mt-3 text-xs text-slate-500">Face value only for this pilot. Fee and tax policy is not yet approved.</p></aside>;
}

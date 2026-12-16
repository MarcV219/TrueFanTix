"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import VenueLayoutEditor from "@/components/primary/venue-layout-editor";

type Actor = { id: string; email: string; firstName: string | null; lastName: string | null; role: "USER" | "ADMIN" };
type TicketType = {
  id: string; name: string; description: string | null; allocatedQuantity: number; status: "ACTIVE" | "INACTIVE";
  minimumPerOrder: number | null; maximumPerOrder: number | null; currency: string; basePriceMinor: number;
};
type EventRecord = {
  id: string; title: string; description?: string; category: string; status: string; statusReason: string | null;
  venueName: string; venueAddressLine1?: string; venueAddressLine2?: string | null; venueCity?: string; venueRegion?: string;
  venuePostalCode?: string; venueCountry?: string; startsAtLocal: string; endsAtLocal: string; timezone: string;
  accessibilityInfo?: string | null; contactEmail: string; contactPhone?: string | null; draftPolicyText?: string;
  totalCapacity: number; ticketTypes: TicketType[];
};
type Organizer = {
  id: string; displayName: string; legalName: string; status: string; statusReason: string | null; supportEmail: string;
  createdAt: string; memberships: Array<{ id: string; userId: string; role: string; status: string }>; events: EventRecord[];
};
type AuditEvent = {
  id: string; organizerId: string | null; eventId: string | null; actorUserId: string | null; action: string;
  actor?: { email: string } | null; targetType: string; targetId: string; reason: string | null; afterJson?: unknown; createdAt: string;
};
type RefundApproval = { reason: string; fraudReview: string; costBearer: string; evidenceDigest: string; approver: { email: string } };
type RefundSummary = { id: string; status: string; reason: string; requestedAmountMinor: number; currency: string; checkedInApprovals: RefundApproval[] };
type RefundTicket = { id: string; unitNumber: number; status: string; voidReason: string | null; purchaseAllocations?: Array<{ amountMinor: number; currency: string; refundable: boolean; liabilityOwner: string; remainderRank: number; algorithmVersion: number; allocationSetDigest: string; component: { code: string; label: string; kind: string } }>; refundItems: Array<{ refundId: string; requestedMinor: number; refund: { status: string; reason: string; attempts: Array<{ ordinal: number; status: string; expectedAmountMinor: number; currency: string; providerRefundId: string | null; authorizationReason: string; providerEvents: Array<{ providerEventId: string; eventType: string; payloadDigest: string; providerCreatedAt: string }> }>; checkedInApprovals: Array<{ reason: string; fraudReview: string; costBearer: string; evidenceDigest: string; approver: { email: string } }> } }>; revocations: Array<{ cause: string; reason: string; refundId: string | null; cancellationId: string | null }> };
type RefundEvent = { id: string; title: string; status: string; refunds: RefundSummary[]; orders: Array<{ id: string; grossTotalMinor: number; currency: string; admissionTickets: RefundTicket[] }>; cancellations: Array<{ id: string; status: string; activatedAt: string | null; expectedTicketCount: number; expectedAmountMinor: number; processedTicketCount: number; processedAmountMinor: number; snapshotTickets: Array<{ admissionTicketId: string; amountMinor: number; currency: string }>; refundLinks: Array<{ refundId: string }>; obligations: Array<{ id: string; status: string; cause: string; amountMinor: number; currency: string; refundId: string | null; waiverApproval: { reason: string; evidenceDigest: string; approver: { email: string } } | null; cancellationClaims: Array<{ admissionTicketId: string; amountMinor: number; refundItemId: string | null }> }>; batches: Array<{ processedTicketCount: number; processedAmountMinor: number; firstTicketId: string; lastTicketId: string }> }> };
type RefundConsoleState = { generation: number; organizerId: string; events: RefundEvent[]; audit: AuditEvent[] };
type BuyerJourney = { generation: number; event: { id: string; title: string; status: string }; ticketType: { name: string; basePriceMinor: number; currency: string }; reservation: { id: string; status: string; quantity: number } | null; order: { id: string; status: string; grossTotalMinor: number; currency: string } | null; payment: { status: string; providerIntentId: string | null } | null; admission: { id: string; status: string; credentialId: string | null; scans: Array<{ result: string; scannedAt: string }> } | null };
type ConsoleState = { actor: Actor; organizers: Organizer[]; audit: AuditEvent[]; refundConsole: RefundConsoleState | null; buyerJourney: BuyerJourney | null };

const initialEvent = {
  title: "Synthetic Toronto Concert",
  description: "Synthetic staging event used only to verify the organizer workflow.",
  category: "Concert",
  venueName: "Synthetic Hall",
  venueAddressLine1: "1 Test Avenue",
  venueAddressLine2: "",
  venueCity: "Toronto",
  venueRegion: "ON",
  venuePostalCode: "M5V 0A1",
  venueCountry: "CA",
  startsAtLocal: "2027-06-15T19:00",
  endsAtLocal: "2027-06-15T22:00",
  timezone: "America/Toronto",
  accessibilityInfo: "Synthetic accessible entrance information.",
  contactEmail: "organizer@primary-staging.example.invalid",
  contactPhone: "+15550001001",
  draftPolicyText: "Synthetic draft policy for staging verification only.",
  totalCapacity: 100,
};

function csrfToken() {
  const match = document.cookie.split("; ").find((entry) => entry.startsWith("tft_csrf="));
  return match ? decodeURIComponent(match.slice("tft_csrf=".length)) : "";
}

function messageFor(error: unknown) {
  return error instanceof Error ? error.message : "Unexpected staging console error.";
}

function formatMoney(amountMinor: number, currency: string) {
  const normalizedCurrency = currency.toUpperCase();
  const amount = (amountMinor / 100).toLocaleString("en-CA", {
    style: "currency",
    currency: normalizedCurrency,
  });
  return `${amount} ${normalizedCurrency}`;
}

const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 shadow-sm";
const buttonClass = "rounded-lg bg-[#064a93] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50";

export default function PrimaryStagingConsole() {
  const [actor, setActor] = useState<Actor | null>(null);
  const [state, setState] = useState<ConsoleState | null>(null);
  const [username, setUsername] = useState("marc");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState("Loading staging session…");
  const [busy, setBusy] = useState(false);
  const [eventOrganizerId, setEventOrganizerId] = useState("");
  const [eventId, setEventId] = useState("");
  const [eventDraft, setEventDraft] = useState(initialEvent);
  const [ticketEventId, setTicketEventId] = useState("");
  const [reviewReason, setReviewReason] = useState("Reviewed and approved in isolated staging.");
  const [refundReason, setRefundReason] = useState("Supervisor approved after reviewing synthetic admission and policy evidence.");
  const [refundEvidence, setRefundEvidence] = useState("Synthetic case file STF-REFUND-001 reviewed in isolated staging.");
  const [fraudReview, setFraudReview] = useState("No fraud indicators in the deterministic synthetic order history.");
  const [costBearer, setCostBearer] = useState<"ORGANIZER" | "TRUEFANTIX">("ORGANIZER");

  const loadState = useCallback(async () => {
    const response = await fetch("/api/staging/primary/state", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? "Unable to load staging state.");
    setState(body);
    setActor(body.actor);
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const response = await fetch("/api/staging/primary/session", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Staging console unavailable.");
      setActor(body.actor);
      if (body.actor) {
        await loadState();
        setNotice(`Signed in as ${body.actor.email}.`);
      } else {
        setState(null);
        setNotice("Sign in with your staging username and password.");
      }
    } catch (error) {
      setNotice(messageFor(error));
    }
  }, [loadState]);

  useEffect(() => { void loadSession(); }, [loadSession]);

  async function switchPersona(persona: "organizer" | "admin" | "buyer" | "none") {
    setBusy(true);
    try {
      const response = await fetch("/api/staging/primary/session", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": csrfToken(),
          ...(persona === "none" ? {} : {
            "x-primary-staging-username": username,
            "x-primary-staging-password": password,
          }),
        },
        body: JSON.stringify({ persona }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to change staging persona.");
      setPassword("");
      setActor(body.actor);
      if (body.actor) await loadState(); else setState(null);
      setNotice(body.actor ? `Signed in as ${body.actor.email}.` : "Signed out of the staging console.");
      if (persona === "buyer" && body.actor) window.location.assign("/tickets?primary=staging");
    } catch (error) {
      setNotice(messageFor(error));
    } finally {
      setBusy(false);
    }
  }

  async function runAction(payload: Record<string, unknown>, success: string) {
    setBusy(true);
    try {
      const response = await fetch("/api/staging/primary/actions", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
        body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Staging action failed.");
      await loadState();
      setNotice(success);
      return body.result;
    } catch (error) {
      setNotice(messageFor(error));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createOrganizer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    await runAction({ action: "createOrganizer", ...values }, "Synthetic organizer created with an OWNER membership.");
  }

  async function saveEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = await runAction({
      action: eventId ? "editEvent" : "createEvent",
      organizerId: eventOrganizerId,
      ...(eventId ? { eventId } : {}),
      ...eventDraft,
    }, eventId ? "Draft event updated." : "Draft event created.");
    if (result) {
      setEventId("");
      setEventDraft(initialEvent);
    }
  }

  function editEvent(organizerId: string, event: EventRecord) {
    setEventOrganizerId(organizerId);
    setEventId(event.id);
    setEventDraft({
      title: event.title,
      description: event.description ?? "",
      category: event.category,
      venueName: event.venueName,
      venueAddressLine1: event.venueAddressLine1 ?? "",
      venueAddressLine2: event.venueAddressLine2 ?? "",
      venueCity: event.venueCity ?? "",
      venueRegion: event.venueRegion ?? "",
      venuePostalCode: event.venuePostalCode ?? "",
      venueCountry: event.venueCountry ?? "CA",
      startsAtLocal: event.startsAtLocal.slice(0, 16),
      endsAtLocal: event.endsAtLocal.slice(0, 16),
      timezone: event.timezone,
      accessibilityInfo: event.accessibilityInfo ?? "",
      contactEmail: event.contactEmail,
      contactPhone: event.contactPhone ?? "",
      draftPolicyText: event.draftPolicyText ?? "",
      totalCapacity: event.totalCapacity,
    });
    document.getElementById("event-editor")?.scrollIntoView({ behavior: "smooth" });
  }

  async function createTicketType(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const organizer = state?.organizers.find((item) => item.events.some((candidate) => candidate.id === ticketEventId));
    if (!organizer) return setNotice("Choose a draft event first.");
    await runAction({ action: "createTicketType", organizerId: organizer.id, eventId: ticketEventId, ...values }, "Ticket type created.");
  }

  async function createVenueLayout(input: { organizerId: string; layout: unknown }) {
    setBusy(true);
    try {
      const response = await fetch("/api/staging/primary/layouts", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
        body: JSON.stringify(input),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Unable to create layout draft.");
      setNotice("Reserved-seating layout draft created. Publish it separately when it is ready for event binding.");
      return true;
    } catch (error) {
      setNotice(messageFor(error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const ownerOrganizers = state?.organizers.filter((organizer) => organizer.memberships.some((member) => member.userId === actor?.id && member.role === "OWNER")) ?? [];
  const draftEvents = ownerOrganizers.flatMap((organizer) => organizer.events.filter((event) => event.status === "DRAFT"));

  return (
    <main className="mx-auto min-h-screen max-w-6xl space-y-6 bg-slate-50 px-4 py-8 text-slate-950 sm:px-6">
      <header className="rounded-2xl bg-[#0b2e4e] p-6 text-white shadow-lg">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">Isolated staging only</p>
        <h1 className="mt-2 text-3xl font-bold !text-white">Primary ticketing test console</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-200">The fixture console remains synthetic. Real Stripe-test orders, signed QR tickets, gate scans, receipts, sales evidence, and refunds live in the isolated buyer and organizer QA tools.</p>
      </header>

      <section aria-label="Console status" className="rounded-xl border border-cyan-200 bg-cyan-50 p-4 text-sm" role="status">
        {busy ? "Working… " : ""}{notice}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-xl font-semibold">Synthetic access</h2>
        {!actor ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_auto]">
            <label className="text-sm font-medium">Username
              <input className={`${inputClass} mt-1`} name="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} />
            </label>
            <label className="text-sm font-medium">Password
              <input className={`${inputClass} mt-1`} name="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <button className={`${buttonClass} self-end`} disabled={busy || !username || password.length < 12} onClick={() => void switchPersona("organizer")}>Log in as organizer</button>
            <button className={`${buttonClass} self-end`} disabled={busy || !username || password.length < 12} onClick={() => void switchPersona("admin")}>Log in as admin</button>
            <button className={`${buttonClass} self-end`} disabled={busy || !username || password.length < 12} onClick={() => void switchPersona("buyer")}>Log in as buyer</button>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
            <span><strong>{actor.email === "pilot-buyer@primary-staging.example.invalid" ? "Synthetic buyer" : actor.role === "ADMIN" ? "Admin reviewer" : "Organizer owner"}</strong> · {actor.email}</span>
            {actor.email === "organizer@primary-staging.example.invalid" && <><Link className="font-bold text-blue-700 underline" href="/staging/primary/sales">Sales dashboard</Link><Link className="font-bold text-blue-700 underline" href="/staging/primary/scanner">Gate scanner</Link></>}
            {actor.email === "pilot-buyer@primary-staging.example.invalid" && <Link className="font-bold text-blue-700 underline" href="/primary/tickets">My official tickets</Link>}
            <button className={secondaryButtonClass} disabled={busy} onClick={() => void switchPersona("none")}>Sign out</button>
          </div>
        )}
      </section>

      {actor?.email === "organizer@primary-staging.example.invalid" && (
        <>
          <form onSubmit={createOrganizer} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xl font-semibold">1. Create organizer</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-sm">Legal name<input name="legalName" required defaultValue="Synthetic Events Ontario Inc." className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Display name<input name="displayName" required defaultValue="Synthetic Events" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Support email<input name="supportEmail" type="email" required defaultValue="support@primary-staging.example.invalid" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Address<input name="addressLine1" required defaultValue="1 Synthetic Way" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">City<input name="city" required defaultValue="Toronto" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Province<input name="region" required defaultValue="ON" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Postal code<input name="postalCode" required defaultValue="M5V 0A1" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Country<input name="country" required defaultValue="CA" className={`${inputClass} mt-1`} /></label>
            </div>
            <button className={`${buttonClass} mt-4`} disabled={busy}>Create organizer</button>
          </form>

          <form id="event-editor" onSubmit={saveEvent} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xl font-semibold">2. {eventId ? "Edit" : "Create"} draft event</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="text-sm">Approved organizer<select required className={`${inputClass} mt-1`} value={eventOrganizerId} onChange={(event) => setEventOrganizerId(event.target.value)}><option value="">Choose…</option>{ownerOrganizers.filter((item) => item.status === "APPROVED").map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}</select></label>
              {Object.entries(eventDraft).map(([key, value]) => (
                <label className={`text-sm ${["description", "draftPolicyText", "accessibilityInfo"].includes(key) ? "lg:col-span-2" : ""}`} key={key}>
                  {key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase())}
                  <input className={`${inputClass} mt-1`} type={key.includes("AtLocal") ? "datetime-local" : key === "totalCapacity" ? "number" : key.toLowerCase().includes("email") ? "email" : "text"} required={!key.endsWith("Line2") && !["accessibilityInfo", "contactPhone"].includes(key)} value={value} onChange={(event) => setEventDraft((current) => ({ ...current, [key]: key === "totalCapacity" ? Number(event.target.value) : event.target.value }))} />
                </label>
              ))}
            </div>
            <div className="mt-4 flex gap-3"><button className={buttonClass} disabled={busy || !eventOrganizerId}>{eventId ? "Save changes" : "Create draft event"}</button>{eventId && <button type="button" className={secondaryButtonClass} onClick={() => { setEventId(""); setEventDraft(initialEvent); }}>Cancel edit</button>}</div>
          </form>

          <form onSubmit={createTicketType} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-xl font-semibold">3. Add general-admission ticket type</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="text-sm">Draft event<select required className={`${inputClass} mt-1`} value={ticketEventId} onChange={(event) => setTicketEventId(event.target.value)}><option value="">Choose…</option>{draftEvents.map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}</select></label>
              <label className="text-sm">Name<input name="name" required defaultValue="General admission" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Allocation<input name="allocatedQuantity" type="number" min="1" required defaultValue="100" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Price in cents<input name="basePriceMinor" type="number" min="1" required defaultValue="5000" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Currency<input name="currency" required defaultValue="CAD" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Minimum/order<input name="minimumPerOrder" type="number" min="1" defaultValue="1" className={`${inputClass} mt-1`} /></label>
              <label className="text-sm">Maximum/order<input name="maximumPerOrder" type="number" min="1" defaultValue="8" className={`${inputClass} mt-1`} /></label>
              <input type="hidden" name="status" value="ACTIVE" /><input type="hidden" name="description" value="Synthetic staging inventory" />
            </div>
            <button className={`${buttonClass} mt-4`} disabled={busy || !ticketEventId}>Create ticket type</button>
          </form>

          <VenueLayoutEditor organizers={ownerOrganizers} events={ownerOrganizers.flatMap((organizer) => organizer.events.map((event) => ({ id: event.id, title: event.title, organizerId: organizer.id })))} busy={busy} onCreate={createVenueLayout} />
        </>
      )}

      {actor?.email === "pilot-buyer@primary-staging.example.invalid" && (
        <section className="rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-semibold">Primary ticket pilot storefront</h2>
          <p className="mt-2 text-sm text-slate-600">You are using the isolated synthetic buyer. Payments use Stripe test mode only.</p>
          <Link className={`${buttonClass} mt-4 inline-block`} href="/tickets?primary=staging">Browse tickets</Link>
        </section>
      )}

      {actor && state && (
        <section className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-700">Synthetic buyer purchase and admission</p><h2 className="mt-1 text-xl font-semibold">Buyer journey checkpoint</h2><p className="mt-1 text-sm text-slate-600">Advance one durable local step at a time. No Stripe request, email, webhook, payout, or live credential is used.</p></div>{actor.role === "ADMIN" && <button className={secondaryButtonClass} disabled={busy} onClick={() => void runAction({ action: "reseedBuyerJourney" }, "Fresh synthetic buyer journey seeded.")}>{state.buyerJourney ? "Start fresh generation" : "Seed buyer journey"}</button>}</div>
          {!state.buyerJourney ? <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm">An admin reviewer must seed the journey.</p> : <div className="mt-4 space-y-3 text-sm"><p><strong>{state.buyerJourney.event.title}</strong> · {state.buyerJourney.ticketType.name} · {formatMoney(state.buyerJourney.ticketType.basePriceMinor, state.buyerJourney.ticketType.currency)}</p><div className="grid gap-2 sm:grid-cols-5">{[["Reservation", state.buyerJourney.reservation?.status ?? "READY"], ["Order", state.buyerJourney.order?.status ?? "NOT_CREATED"], ["Payment", state.buyerJourney.payment?.status ?? "NOT_STARTED"], ["Ticket", state.buyerJourney.admission ? "ISSUED" : "NOT_ISSUED"], ["Admission", state.buyerJourney.admission?.status ?? "NOT_ADMITTED"]].map(([label, value]) => <div className="rounded-lg bg-emerald-50 p-3" key={label}><span className="text-xs text-slate-600">{label}</span><br /><strong>{value}</strong></div>)}</div>{state.buyerJourney.admission?.credentialId && <p className="text-xs text-slate-500">Opaque synthetic credential: {state.buyerJourney.admission.credentialId} · accepted scans: {state.buyerJourney.admission.scans.filter((scan) => scan.result === "ACCEPTED").length}</p>}{actor.role === "ADMIN" && state.buyerJourney.admission?.status !== "CHECKED_IN" && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "advanceBuyerJourney" }, "Synthetic buyer journey advanced one step.")}>Advance next step</button>}</div>}
        </section>
      )}

      {actor && state && (
        <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-700">Staging-only financial simulation</p><h2 className="mt-1 text-xl font-semibold">Synthetic refund and cancellation console</h2><p className="mt-1 text-sm text-slate-600">Every amount and provider identifier below is synthetic. Immutable prior generations are retained; reseed creates a fresh deterministic generation.</p></div>
            {actor.role === "ADMIN" && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "reseedRefundScenarios" }, "Fresh synthetic refund scenarios seeded.")}>{state.refundConsole ? "Reset / reseed" : "Seed scenarios"}</button>}
          </div>

          {actor.role === "ADMIN" && <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Supervisor reason<input className={`${inputClass} mt-1`} value={refundReason} onChange={(event) => setRefundReason(event.target.value)} /></label>
            <label className="text-sm">Evidence reference<input className={`${inputClass} mt-1`} value={refundEvidence} onChange={(event) => setRefundEvidence(event.target.value)} /></label>
            <label className="text-sm">Fraud review<input className={`${inputClass} mt-1`} value={fraudReview} onChange={(event) => setFraudReview(event.target.value)} /></label>
            <label className="text-sm">Checked-in refund cost bearer<select className={`${inputClass} mt-1`} value={costBearer} onChange={(event) => setCostBearer(event.target.value as "ORGANIZER" | "TRUEFANTIX")}><option value="ORGANIZER">Organizer</option><option value="TRUEFANTIX">TrueFanTix</option></select></label>
          </div>}

          {!state.refundConsole ? <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm">An admin reviewer must seed the isolated scenarios first.</p> : <div className="mt-5 space-y-4">
            <p className="text-sm font-semibold">Active generation {state.refundConsole.generation}</p>
            {state.refundConsole.events.map((scenario) => {
              const order = scenario.orders[0]; const tickets = order?.admissionTickets ?? []; const cancellation = scenario.cancellations[0];
              const isOrdinary = scenario.id.includes("-ordinary-"); const isChecked = scenario.id.includes("-checked-");
              const refund = scenario.refunds[0];
              const checkedApproved = Boolean(refund?.checkedInApprovals.length);
              const waiverApproved = cancellation?.obligations.some((item) => item.status === "WAIVED_WITH_APPROVAL");
              return <article key={scenario.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{scenario.title.replace("Synthetic Refund Console / ", "")}</h3><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{cancellation?.status ?? refund?.status ?? "READY"}</span></div>
                <p className="mt-1 text-xs text-slate-500">{order?.id} · {order ? formatMoney(order.grossTotalMinor, order.currency) : "—"}</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {tickets.map((ticket) => {
                    const ticketRefund = ticket.refundItems[0]?.refund;
                    const approval = ticketRefund?.checkedInApprovals[0];
                    const attempt = ticketRefund?.attempts[0];
                    const refundStatus = ticketRefund?.status ?? (isChecked ? refund?.status : undefined);
                    return <div key={ticket.id} className="rounded-lg bg-slate-50 p-3 text-xs">
                      <strong>Ticket {ticket.unitNumber}</strong> · {ticket.status}<br />
                      <span className="text-slate-600">refund {refundStatus ?? "none"} · revocations {ticket.revocations.length}</span>
                      {(ticket.purchaseAllocations ?? []).length > 0 && <div className="mt-2 border-t border-slate-200 pt-2 text-slate-700"><strong>Immutable purchase allocation:</strong>{ticket.purchaseAllocations!.map((allocation) => <span className="mt-1 block" key={`${allocation.component.code}:${allocation.remainderRank}`}>{allocation.component.label} ({allocation.component.code}) · {formatMoney(allocation.amountMinor, allocation.currency)} · {allocation.refundable ? "refundable" : "non-refundable"} · {allocation.liabilityOwner}<br />v{allocation.algorithmVersion} · digest <span className="break-all font-mono">{allocation.allocationSetDigest}</span></span>)}</div>}
                      {approval && <div className="mt-2 border-t border-slate-200 pt-2 text-slate-700"><strong>Supervisor:</strong> {approval.approver.email} · {approval.costBearer}<br /><strong>Reason:</strong> {approval.reason}<br /><strong>Fraud review:</strong> {approval.fraudReview}<br /><strong>Evidence digest:</strong> <span className="break-all font-mono">{approval.evidenceDigest}</span></div>}
                      {attempt && <div className="mt-2 text-slate-700"><strong>Synthetic provider evidence:</strong> attempt {attempt.ordinal} · {attempt.status} · {formatMoney(attempt.expectedAmountMinor, attempt.currency)} · {attempt.providerRefundId ?? "not attached"}<br /><span>{attempt.authorizationReason}</span>{attempt.providerEvents.map((providerEvent) => <span className="mt-1 block" key={providerEvent.providerEventId}><strong>Completion event:</strong> {providerEvent.eventType} · {providerEvent.providerEventId}<br />Payload digest: <span className="break-all font-mono">{providerEvent.payloadDigest}</span></span>)}</div>}
                      {ticket.revocations.map((revocation) => <div className="mt-2 text-slate-700" key={`${revocation.cause}:${revocation.refundId ?? revocation.cancellationId}`}><strong>Revocation:</strong> {revocation.cause} · {revocation.reason}</div>)}
                    </div>;
                  })}
                </div>
                {cancellation && <div className="mt-3 rounded-lg bg-amber-50 p-3 text-xs"><strong>Admission gate:</strong> blocked from cancellation activation{cancellation.activatedAt ? ` · ${new Date(cancellation.activatedAt).toLocaleString()}` : ""}<br /><strong>Authoritative snapshot:</strong> {cancellation.expectedTicketCount} ticket(s), {formatMoney(cancellation.expectedAmountMinor, "CAD")} · processed {cancellation.processedTicketCount}<div className="mt-2 space-y-1">{cancellation.snapshotTickets.map((snapshot) => <div key={snapshot.admissionTicketId}>Snapshot: {snapshot.admissionTicketId} · {formatMoney(snapshot.amountMinor, snapshot.currency)}</div>)}</div><div className="mt-2 space-y-2">{cancellation.obligations.length ? cancellation.obligations.map((item) => <div className="border-t border-amber-200 pt-2" key={item.id}><strong>{item.cause}:</strong> {item.status} · {formatMoney(item.amountMinor, item.currency)}<br />Refund provenance: {item.refundId ?? "waiver"}{item.cancellationClaims.map((claim) => <span className="block" key={claim.admissionTicketId}>Disposition: {claim.admissionTicketId} · {formatMoney(claim.amountMinor, item.currency)} · {claim.refundItemId ? "refund" : "waiver"}</span>)}{item.waiverApproval && <><br />Waiver: {item.waiverApproval.approver.email} · {item.waiverApproval.reason}<br />Evidence digest: <span className="break-all font-mono">{item.waiverApproval.evidenceDigest}</span></>}</div>) : <div>Obligations: not prepared</div>}</div><div className="mt-2 space-y-1">{cancellation.refundLinks.map((link) => <div key={link.refundId}>Cancellation refund link: {link.refundId}</div>)}{cancellation.batches.map((batch) => <div key={`${batch.firstTicketId}:${batch.lastTicketId}`}>Batch: {batch.firstTicketId} through {batch.lastTicketId} · {batch.processedTicketCount} ticket(s) · {formatMoney(batch.processedAmountMinor, "CAD")}</div>)}</div></div>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {actor.role === "USER" && isOrdinary && !refund && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "refundOrdinary" }, "Ordinary synthetic refund completed.")}>Refund unscanned ticket</button>}
                  {actor.role === "USER" && isChecked && !refund && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "requestCheckedRefund" }, "Checked-in refund requested; supervisor evidence required.")}>Request checked-in refund</button>}
                  {actor.role === "ADMIN" && isChecked && refund?.status === "REQUESTED" && !checkedApproved && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "approveCheckedRefund", reason: refundReason, evidence: refundEvidence, fraudReview, costBearer }, "Checked-in refund approval evidence recorded.")}>Approve checked-in refund</button>}
                  {actor.role === "USER" && isChecked && refund?.status === "REQUESTED" && checkedApproved && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "completeCheckedRefund" }, "Approved checked-in synthetic refund completed.")}>Complete approved refund</button>}
                  {actor.role === "USER" && !isOrdinary && !isChecked && !cancellation && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "activateCancellation" }, "Cancellation activated with authoritative snapshot.")}>Activate cancellation</button>}
                  {actor.role === "USER" && cancellation?.status === "ACTIVE" && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "prepareCancellation" }, "Cancellation refund provenance and obligations prepared.")}>Prepare obligations</button>}
                  {actor.role === "ADMIN" && cancellation?.status === "REFUNDING" && !waiverApproved && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "approveCancellationWaiver", reason: refundReason, evidence: refundEvidence }, "Cancellation waiver approval recorded.")}>Approve checked-in waiver</button>}
                  {actor.role === "USER" && cancellation?.status === "REFUNDING" && waiverApproved && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "completeCancellation" }, "Cancellation resolved with exact synthetic evidence.")}>Complete and resolve</button>}
                </div>
              </article>;
            })}
          </div>}

          {state.refundConsole && <div className="mt-5"><h3 className="font-semibold">Refund audit evidence</h3>{!state.refundConsole.audit.some((entry) => entry.action === "STAGING_REFUND_ACTION_REJECTED") && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">No rejected actions were recorded for active generation {state.refundConsole.generation}. The table below contains successful workflow evidence only.</p>}<div className="mt-2 overflow-x-auto"><table className="w-full min-w-[880px] text-left text-xs"><thead><tr className="border-b"><th className="p-2">Time</th><th className="p-2">Actor</th><th className="p-2">Action</th><th className="p-2">Target</th><th className="p-2">Reason / outcome</th><th className="p-2">Recorded result</th></tr></thead><tbody>{state.refundConsole.audit.map((entry) => <tr key={entry.id} className="border-b border-slate-100"><td className="p-2">{new Date(entry.createdAt).toLocaleString()}</td><td className="p-2">{entry.actor?.email ?? entry.actorUserId ?? "system"}</td><td className="p-2 font-semibold">{entry.action}</td><td className="p-2">{entry.targetType}<br />{entry.targetId}</td><td className="p-2">{entry.reason ?? "—"}</td><td className="max-w-xs break-words p-2 font-mono">{entry.afterJson ? JSON.stringify(entry.afterJson) : "—"}</td></tr>)}</tbody></table></div></div>}
        </section>
      )}

      {actor && state && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-semibold">Workflow state</h2>
          {actor.role === "ADMIN" && <label className="mt-4 block text-sm">Review evidence/reason<input className={`${inputClass} mt-1`} value={reviewReason} onChange={(event) => setReviewReason(event.target.value)} /></label>}
          <div className="mt-4 space-y-4">
            {state.organizers.length === 0 && <p className="text-sm text-slate-600">No visible synthetic organizers yet.</p>}
            {state.organizers.map((organizer) => (
              <article key={organizer.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-semibold">{organizer.displayName}</h3><p className="text-xs text-slate-500">{organizer.id}</p></div><span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{organizer.status}</span></div>
                <p className="mt-2 text-sm">{organizer.legalName} · {organizer.supportEmail} · {organizer.memberships.length} active member(s)</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {actor.role === "USER" && organizer.status === "DRAFT" && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "submitOrganizer", organizerId: organizer.id }, "Organizer submitted for admin review.")}>Submit organizer</button>}
                  {actor.role === "ADMIN" && organizer.status === "SUBMITTED" && <button className={secondaryButtonClass} disabled={busy} onClick={() => void runAction({ action: "reviewOrganizer", organizerId: organizer.id, toStatus: "UNDER_REVIEW", reason: reviewReason }, "Organizer moved to review.")}>Start review</button>}
                  {actor.role === "ADMIN" && organizer.status === "UNDER_REVIEW" && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "reviewOrganizer", organizerId: organizer.id, toStatus: "APPROVED", reason: reviewReason }, "Organizer approved.")}>Approve organizer</button>}
                </div>
                <div className="mt-4 space-y-3">
                  {organizer.events.map((event) => (
                    <div key={event.id} className="rounded-lg bg-slate-50 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2"><strong>{event.title}</strong><span>{event.status}</span></div>
                      <p className="mt-1 text-slate-600">{event.venueName} · {event.totalCapacity} capacity · {event.ticketTypes.length} ticket type(s)</p>
                      {event.ticketTypes.map((ticket) => <p className="mt-1 text-xs" key={ticket.id}>{ticket.name}: {ticket.allocatedQuantity} × {formatMoney(ticket.basePriceMinor, ticket.currency)}</p>)}
                      <div className="mt-2 flex flex-wrap gap-2">
                        {actor.role === "USER" && event.status === "DRAFT" && <><button className={secondaryButtonClass} disabled={busy} onClick={() => editEvent(organizer.id, event)}>Edit draft</button><button className={buttonClass} disabled={busy || event.ticketTypes.filter((ticket) => ticket.status === "ACTIVE").length === 0} onClick={() => void runAction({ action: "submitEvent", organizerId: organizer.id, eventId: event.id }, "Event submitted for admin review.")}>Submit event</button></>}
                        {actor.role === "ADMIN" && event.status === "SUBMITTED" && <button className={secondaryButtonClass} disabled={busy} onClick={() => void runAction({ action: "reviewEvent", organizerId: organizer.id, eventId: event.id, toStatus: "UNDER_REVIEW", reason: reviewReason }, "Event moved to review.")}>Start event review</button>}
                        {actor.role === "ADMIN" && event.status === "UNDER_REVIEW" && <button className={buttonClass} disabled={busy} onClick={() => void runAction({ action: "reviewEvent", organizerId: organizer.id, eventId: event.id, toStatus: "APPROVED", reason: reviewReason }, "Event approved.")}>Approve event</button>}
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {actor && state && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-xl font-semibold">Audit evidence</h2>
          <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[720px] text-left text-xs"><thead><tr className="border-b"><th className="p-2">Time</th><th className="p-2">Action</th><th className="p-2">Target</th><th className="p-2">Actor</th><th className="p-2">Reason</th></tr></thead><tbody>{state.audit.map((entry) => <tr key={entry.id} className="border-b border-slate-100"><td className="p-2">{new Date(entry.createdAt).toLocaleString()}</td><td className="p-2 font-semibold">{entry.action}</td><td className="p-2">{entry.targetType}<br />{entry.targetId}</td><td className="p-2">{entry.actorUserId}</td><td className="p-2">{entry.reason ?? "—"}</td></tr>)}</tbody></table></div>
        </section>
      )}
    </main>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { useBuyerSeatSelection } from "./buyer-seat-selection";

export type BuyerVenueSeat = {
  id: string;
  sectionCode: string;
  rowCode: string;
  label: string;
  accessibility: boolean;
  companionAllowed: boolean;
  isAisle: boolean;
  obstructedView: boolean;
  status: "AVAILABLE" | "HELD" | "SOLD" | "CANCELLED" | "BLOCKED" | "PRODUCTION_KILLED";
};

type Props = { seats: BuyerVenueSeat[] };

/**
 * Staging buyer-side map controls intentionally stop at local selection.
 * Checkout continues to use the existing GA flow until a buyer hold endpoint
 * accepts the selected snapshot-scoped seat IDs.
 */
export default function BuyerVenueMap({ seats }: Props) {
  const selection = useBuyerSeatSelection();
  const [accessibleOnly, setAccessibleOnly] = useState(false);
  const [companionOnly, setCompanionOnly] = useState(false);
  const [aisleOnly, setAisleOnly] = useState(false);
  const [hideObstructed, setHideObstructed] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bestAvailableQuantity, setBestAvailableQuantity] = useState(1);
  useEffect(() => {
    if (selection && !selection.selection) setSelectedIds([]);
  }, [selection, selection?.selection]);
  useEffect(() => {
    const nextSelectedIds = selectedIds.filter((id) => seats.some((seat) => seat.id === id && seat.status === "AVAILABLE"));
    if (nextSelectedIds.length === selectedIds.length) return;
    setSelectedIds(nextSelectedIds);
    selection?.setSeatIds(nextSelectedIds);
  }, [seats, selectedIds, selection]);
  const visibleSeats = useMemo(() => seats.filter((seat) =>
    (showUnavailable || seat.status === "AVAILABLE")
    && (!accessibleOnly || seat.accessibility)
    && (!companionOnly || seat.companionAllowed)
    && (!aisleOnly || seat.isAisle)
    && (!hideObstructed || !seat.obstructedView)), [accessibleOnly, aisleOnly, companionOnly, hideObstructed, seats, showUnavailable]);
  const rows = useMemo(() => {
    const grouped = new Map<string, BuyerVenueSeat[]>();
    for (const seat of visibleSeats) {
      const key = `${seat.sectionCode}:${seat.rowCode}`;
      grouped.set(key, [...(grouped.get(key) ?? []), seat]);
    }
    return [...grouped.entries()];
  }, [visibleSeats]);
  const hasActiveFilters = accessibleOnly || companionOnly || aisleOnly || hideObstructed || showUnavailable;

  if (seats.length === 0) return null;

  function toggleSeat(seat: BuyerVenueSeat) {
    if (seat.status !== "AVAILABLE") return;
    const nextSelectedIds = selectedIds.includes(seat.id) ? selectedIds.filter((id) => id !== seat.id) : [...selectedIds, seat.id];
    setSelectedIds(nextSelectedIds);
    selection?.setSeatIds(nextSelectedIds);
  }

  function clearFilters() {
    setAccessibleOnly(false);
    setCompanionOnly(false);
    setAisleOnly(false);
    setHideObstructed(false);
    setShowUnavailable(false);
  }

  return <section className="mt-6 rounded-2xl border border-blue-200 bg-blue-50/30 p-5" aria-label="Buyer venue map">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-700">Reserved seating</p><h2 className="mt-1 text-xl font-semibold">Choose seats on the venue map</h2></div><p className="text-xs text-slate-600" role="status" aria-label="Selected seats" aria-atomic="true">{selectedIds.length} selected</p></div>
    <p className="mt-2 text-sm text-slate-600">Available seats are selectable. Your selected seats will be held before test checkout begins.</p>
    <p id="unavailable-seat-guidance" className="sr-only">Unavailable seats cannot be selected.</p>
    <fieldset className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <legend className="sr-only">Seat filters</legend>
      <label className="flex items-center gap-2"><input type="checkbox" checked={accessibleOnly} onChange={(event) => setAccessibleOnly(event.target.checked)} />Accessible seats</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={companionOnly} onChange={(event) => setCompanionOnly(event.target.checked)} />Companion seating</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={aisleOnly} onChange={(event) => setAisleOnly(event.target.checked)} />Aisle seats</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={hideObstructed} onChange={(event) => setHideObstructed(event.target.checked)} />Hide obstructed-view seats</label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={showUnavailable} onChange={(event) => setShowUnavailable(event.target.checked)} />Show unavailable</label>
    </fieldset>
    <div className="mt-3 flex flex-wrap items-center gap-3"><p className="text-xs text-slate-600" role="status" aria-label="Visible seats" aria-atomic="true">{visibleSeats.length} seat(s) shown</p><button type="button" className={`text-xs font-semibold ${hasActiveFilters ? "text-blue-800 underline underline-offset-2" : "cursor-default text-slate-500"}`} aria-disabled={!hasActiveFilters} onClick={clearFilters}>Clear seat filters</button></div>
    {rows.length === 0 ? <p className="mt-3 rounded-lg bg-white p-3 text-sm text-slate-600">No seats match these filters.</p> : <div className="mt-4 space-y-3" aria-label="Venue map seats">
      {rows.map(([key, rowSeats]) => <div key={key} className="flex flex-wrap items-center gap-2"><span className="w-16 text-xs font-bold">{rowSeats[0].sectionCode} · {rowSeats[0].rowCode}</span><div className="flex flex-wrap gap-1">{rowSeats.map((seat) => {
        const available = seat.status === "AVAILABLE";
        const selected = selectedIds.includes(seat.id);
        const details = [seat.accessibility ? "accessible" : null, seat.companionAllowed ? "companion allowed" : null, seat.isAisle ? "aisle" : null, seat.obstructedView ? "obstructed view" : null].filter(Boolean).join(", ");
        return <button type="button" key={seat.id} aria-label={`${seat.label} · ${available ? "available" : seat.status.toLowerCase()}${details ? ` · ${details}` : ""}`} aria-describedby={available ? undefined : "unavailable-seat-guidance"} aria-pressed={selected} disabled={!available} onClick={() => toggleSeat(seat)} className={`min-h-8 min-w-8 rounded px-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${selected ? "bg-blue-700 text-white" : available ? seat.accessibility ? "bg-violet-700 text-white" : "bg-white text-slate-900 ring-1 ring-slate-300" : "bg-slate-200 text-slate-600"}`}>{seat.label}</button>;
      })}</div></div>)}
    </div>}
    <fieldset className="mt-5 rounded-xl border border-blue-200 bg-white p-4">
      <legend className="px-1 text-sm font-semibold">Or choose best available</legend>
      <p className="text-xs text-slate-600">This clears any map selection and asks the pilot hold service to select the next available seats at checkout.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2"><label className="text-sm font-medium">Quantity<input aria-label="Best available quantity" className="mt-1 w-24 rounded border border-slate-300 p-2" type="number" min="1" max={seats.filter((seat) => seat.status === "AVAILABLE").length} value={bestAvailableQuantity} onChange={(event) => setBestAvailableQuantity(Math.max(1, Number(event.target.value) || 1))} /></label><button type="button" className="rounded-lg border border-blue-300 bg-white px-3 py-2 text-sm font-semibold text-blue-800" onClick={() => { setSelectedIds([]); selection?.setBestAvailableQuantity(bestAvailableQuantity); }}>Use best available</button>{selection?.bestAvailableSelection && <button type="button" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700" onClick={() => selection.setBestAvailableQuantity(null)}>Clear</button>}</div>
      {selection?.bestAvailableSelection && <p className="mt-3 text-sm text-blue-900" role="status">Best available: {selection.bestAvailableSelection.quantity} seat(s) will be held at checkout.</p>}
    </fieldset>
  </section>;
}

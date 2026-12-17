"use client";

import { FormEvent, useMemo, useRef, useState } from "react";

type OrganizerOption = { id: string; displayName: string; status: string };
type SeatFlags = { accessibility: boolean; companionAllowed: boolean; isAisle: boolean; obstructedView: boolean };
type ReservedSection = { code: string; name: string; kind: "RESERVED_SEATING"; rows: Array<{ code: string; label: string; seats: Array<{ code: string; label: string; accessibility: boolean; companionAllowed: boolean; isAisle: boolean; obstructedView: boolean }> }> };
type GeneralAdmissionSection = { code: string; name: string; kind: "GENERAL_ADMISSION"; gaZone: { code: string; name: string; capacity: number; accessibility: boolean } };
type LayoutSummary = {
  id: string;
  organizerId: string;
  name: string;
  version: number;
  status: "DRAFT" | "PUBLISHED";
  sections?: Array<{
    code: string;
    name: string;
    kind: "RESERVED_SEATING" | "GENERAL_ADMISSION";
    rows: Array<{ code: string; label: string; seats: Array<{ code: string; label: string; accessibility: boolean; companionAllowed: boolean; isAisle: boolean; obstructedView: boolean }> }>;
    gaZones: Array<{ code: string; name: string; capacity: number; accessibility: boolean }>;
  }>;
};
type EventOption = { id: string; title: string; organizerId: string };
type LayoutInput = {
  name: string;
  sections: Array<ReservedSection | GeneralAdmissionSection>;
};

type Props = {
  organizers: OrganizerOption[];
  events?: EventOption[];
  busy?: boolean;
  onCreate: (input: { organizerId: string; layout: LayoutInput }) => Promise<boolean>;
};

const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 shadow-sm";
const buttonClass = "rounded-lg bg-[#064a93] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50";

function savedSeatLabel(seat: { label: string; accessibility: boolean; companionAllowed: boolean; isAisle: boolean; obstructedView: boolean }) {
  const details = [
    seat.accessibility && "accessible",
    seat.companionAllowed && "companion allowed",
    seat.isAisle && "aisle",
    seat.obstructedView && "obstructed view",
  ].filter(Boolean);
  return `Seat ${seat.label}${details.length ? `, ${details.join(", ")}` : ""}`;
}

function layoutCapacitySummary(sections: LayoutSummary["sections"]) {
  if (!sections) return "Chart details unavailable";
  const reservedSeats = (sections ?? []).reduce((total, section) => total + section.rows.reduce((rowTotal, row) => rowTotal + row.seats.length, 0), 0);
  const gaCapacity = (sections ?? []).reduce((total, section) => total + section.gaZones.reduce((zoneTotal, zone) => zoneTotal + zone.capacity, 0), 0);
  return `${reservedSeats} reserved seat${reservedSeats === 1 ? "" : "s"} · ${gaCapacity} GA capacity`;
}

function rowCode(index: number) {
  return String.fromCharCode("A".charCodeAt(0) + index);
}

function defaultSeatFlags(rowIndex: number, seatIndex: number, seatCount: number): SeatFlags {
  return {
    accessibility: rowIndex === 0 && seatIndex === 0,
    companionAllowed: rowIndex === 0 && seatIndex === 1,
    isAisle: seatIndex === 0 || seatIndex === seatCount - 1,
    obstructedView: false,
  };
}

function csrfToken() {
  const match = document.cookie.split("; ").find((entry) => entry.startsWith("tft_csrf="));
  return match ? decodeURIComponent(match.slice("tft_csrf=".length)) : "";
}

export default function VenueLayoutEditor({ organizers, events = [], busy = false, onCreate }: Props) {
  const [organizerId, setOrganizerId] = useState("");
  const [name, setName] = useState("Synthetic Hall reserved floor");
  const [rows, setRows] = useState([8, 8]);
  const [selectedSeat, setSelectedSeat] = useState("A1");
  const [seatFlags, setSeatFlags] = useState<Record<string, SeatFlags>>({});
  const [includeGaZone, setIncludeGaZone] = useState(false);
  const [gaZone, setGaZone] = useState({ code: "GA", name: "General admission", capacity: 100, accessibility: true });
  const [layouts, setLayouts] = useState<LayoutSummary[]>([]);
  const [selectedLayoutId, setSelectedLayoutId] = useState("");
  const [bindEventId, setBindEventId] = useState("");
  const [layoutNotice, setLayoutNotice] = useState("");
  const [layoutLoadState, setLayoutLoadState] = useState<"idle" | "loading" | "ready" | "empty" | "error">("idle");
  const [inspectedSavedSeat, setInspectedSavedSeat] = useState<{ layoutId: string; sectionName: string; rowLabel: string; label: string } | null>(null);
  const layoutLoadRequest = useRef(0);
  const selectedOrganizerName = organizers.find((organizer) => organizer.id === organizerId)?.displayName ?? "this organizer";
  const selectedOrganizerEvents = events.filter((event) => event.organizerId === organizerId);
  const selectedRowIndex = selectedSeat.charCodeAt(0) - "A".charCodeAt(0);
  const selectedSeatIndex = Number(selectedSeat.slice(1)) - 1;
  const selectedFlags = seatFlags[selectedSeat] ?? defaultSeatFlags(selectedRowIndex, selectedSeatIndex, rows[selectedRowIndex] ?? 0);
  const layout = useMemo<LayoutInput>(() => ({
    name,
    sections: [{
      code: "FLOOR",
      name: "Reserved floor",
      kind: "RESERVED_SEATING",
      rows: rows.map((seatCount, index) => ({
        code: rowCode(index),
        label: `Row ${rowCode(index)}`,
        seats: Array.from({ length: seatCount }, (_, seatIndex) => {
          const seatKey = `${rowCode(index)}${seatIndex + 1}`;
          const flags = seatFlags[seatKey] ?? defaultSeatFlags(index, seatIndex, seatCount);
          return ({
          code: String(seatIndex + 1),
          label: seatKey,
          ...flags,
        });
        }),
      })),
    }, ...(includeGaZone ? [{
      code: "GA",
      name: "General admission",
      kind: "GENERAL_ADMISSION" as const,
      gaZone: { ...gaZone },
    }] : [])],
  }), [gaZone, includeGaZone, name, rows, seatFlags]);

  function updateSelectedSeat(update: Partial<SeatFlags>) {
    setSeatFlags((current) => {
      const next = { ...selectedFlags, ...update };
      if (!next.accessibility) next.companionAllowed = false;
      return { ...current, [selectedSeat]: next };
    });
  }

  function changeOrganizer(nextOrganizerId: string) {
    layoutLoadRequest.current += 1;
    setOrganizerId(nextOrganizerId);
    setLayouts([]);
    setSelectedLayoutId("");
    setBindEventId("");
    setLayoutNotice("");
    setLayoutLoadState("idle");
    setInspectedSavedSeat(null);
  }

  function adjustRowSeatCount(rowIndex: number, delta: number) {
    setRows((current) => {
      const next = current.map((count, index) => index === rowIndex ? Math.min(100, Math.max(1, count + delta)) : count);
      const selectedRow = selectedSeat.charCodeAt(0) - "A".charCodeAt(0);
      const selectedNumber = Number(selectedSeat.slice(1));
      if (selectedRow === rowIndex && selectedNumber > next[rowIndex]) setSelectedSeat(`${rowCode(rowIndex)}${next[rowIndex]}`);
      return next;
    });
  }

  function removeLastRow() {
    setRows((current) => {
      const next = current.slice(0, -1);
      const selectedRow = selectedSeat.charCodeAt(0) - "A".charCodeAt(0);
      if (selectedRow >= next.length) {
        const rowIndex = next.length - 1;
        const seatNumber = Math.min(Number(selectedSeat.slice(1)), next[rowIndex]);
        setSelectedSeat(`${rowCode(rowIndex)}${seatNumber}`);
      }
      return next;
    });
  }

  async function loadLayouts() {
    const requestId = ++layoutLoadRequest.current;
    setLayoutLoadState("loading");
    setLayoutNotice("");
    try {
      const response = await fetch("/api/staging/primary/layouts", { cache: "no-store" });
      const body = await response.json();
      if (requestId !== layoutLoadRequest.current) return;
      if (!response.ok) {
        setLayoutLoadState("error");
        return setLayoutNotice(body.error ?? "Unable to load layout drafts.");
      }
      const visible = (body.layouts as LayoutSummary[]).filter((item) => item.organizerId === organizerId);
      setLayouts(visible);
      setInspectedSavedSeat(null);
      setLayoutLoadState(visible.length === 0 ? "empty" : "ready");
      setLayoutNotice(`${visible.length} layout(s) loaded.`);
    } catch {
      if (requestId !== layoutLoadRequest.current) return;
      setLayoutLoadState("error");
      setLayoutNotice("Unable to load layout drafts.");
    }
  }

  async function updateLayout(action: "publish" | "bind") {
    const response = await fetch("/api/staging/primary/layouts", {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-csrf-token": csrfToken() },
      body: JSON.stringify({ action, organizerId, layoutId: selectedLayoutId, ...(action === "bind" ? { eventId: bindEventId } : {}) }),
    });
    const body = await response.json();
    if (!response.ok) return setLayoutNotice(body.error ?? "Unable to update layout.");
    if (action === "publish") setLayouts((current) => current.map((item) => item.id === selectedLayoutId ? { ...item, status: "PUBLISHED" } : item));
    setLayoutNotice(action === "publish" ? "Layout published." : "Layout bound to event inventory.");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await onCreate({ organizerId, layout });
    if (created) {
      setRows([8, 8]);
      setSelectedSeat("A1");
      setSeatFlags({});
      setIncludeGaZone(false);
    }
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-violet-200 bg-white p-5 shadow-sm" aria-label="Venue layout editor">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-violet-700">Reserved seating</p>
      <h2 className="mt-1 text-xl font-semibold">3. Build venue seating chart</h2>
      <p className="mt-1 text-sm text-slate-600">Create a draft only. Publishing and event binding remain separate, reviewable actions.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Approved organizer
          <select required className={`${inputClass} mt-1`} value={organizerId} onChange={(event) => changeOrganizer(event.target.value)}>
            <option value="">Choose…</option>
            {organizers.filter((organizer) => organizer.status === "APPROVED").map((organizer) => <option key={organizer.id} value={organizer.id}>{organizer.displayName}</option>)}
          </select>
        </label>
        <label className="text-sm">Layout name<input required className={`${inputClass} mt-1`} value={name} onChange={(event) => setName(event.target.value)} /></label>
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4" aria-label="Seating chart preview">
        <div className="rounded bg-slate-800 px-3 py-2 text-center text-xs font-bold uppercase tracking-[0.2em] text-white">Stage</div>
        <div className="mt-3 space-y-2">
          {rows.map((seatCount, index) => <div className="flex items-center gap-2" key={rowCode(index)}>
            <span className="w-12 text-xs font-bold">Row {rowCode(index)}</span>
            <div className="flex items-center gap-1" aria-label={`Row ${rowCode(index)} seat count controls`}>
              <button type="button" className="h-6 w-6 rounded border border-slate-300 bg-white text-xs font-bold disabled:opacity-50" aria-label={`Remove seat from row ${rowCode(index)}`} disabled={busy || seatCount <= 1} onClick={() => adjustRowSeatCount(index, -1)}>−</button>
              <span className="w-5 text-center text-xs" aria-label={`Row ${rowCode(index)} seat count`}>{seatCount}</span>
              <button type="button" className="h-6 w-6 rounded border border-slate-300 bg-white text-xs font-bold disabled:opacity-50" aria-label={`Add seat to row ${rowCode(index)}`} disabled={busy || seatCount >= 100} onClick={() => adjustRowSeatCount(index, 1)}>+</button>
            </div>
            <div className="flex flex-wrap gap-1" aria-label={`Row ${rowCode(index)} seats`}>
              {Array.from({ length: seatCount }, (_, seatIndex) => {
                const seatKey = `${rowCode(index)}${seatIndex + 1}`;
                const flags = seatFlags[seatKey] ?? defaultSeatFlags(index, seatIndex, seatCount);
                return <button type="button" aria-pressed={selectedSeat === seatKey} aria-label={`Edit seat ${seatKey}`} className={`h-6 w-6 rounded text-center text-xs leading-6 ${selectedSeat === seatKey ? "ring-2 ring-violet-500" : ""} ${flags.obstructedView ? "bg-amber-200 text-slate-900" : flags.accessibility ? "bg-violet-700 text-white" : "bg-white ring-1 ring-slate-300"}`} key={seatIndex} onClick={() => setSelectedSeat(seatKey)}>{seatIndex + 1}</button>;
              })}
            </div>
          </div>)}
        </div>
      </div>
      <p aria-live="polite" aria-atomic="true" className="mt-2 text-xs text-slate-600">{rows.length} row(s) · {rows.reduce((total, count) => total + count, 0)} seats · purple indicates accessible; amber indicates obstructed view.</p>
      <fieldset className="mt-4 grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">Seat {selectedSeat} settings</legend>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedFlags.accessibility} onChange={(event) => updateSelectedSeat({ accessibility: event.target.checked })} />Accessible</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedFlags.companionAllowed} disabled={!selectedFlags.accessibility} onChange={(event) => updateSelectedSeat({ companionAllowed: event.target.checked })} />Companion allowed</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedFlags.isAisle} onChange={(event) => updateSelectedSeat({ isAisle: event.target.checked })} />Aisle seat</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selectedFlags.obstructedView} onChange={(event) => updateSelectedSeat({ obstructedView: event.target.checked })} />Obstructed view</label>
        {!selectedFlags.accessibility && <p className="sm:col-span-2 text-xs text-slate-600">Companion seating requires an accessible seat.</p>}
      </fieldset>
      <fieldset className="mt-4 grid gap-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">General-admission zone</legend>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={includeGaZone} onChange={(event) => setIncludeGaZone(event.target.checked)} />Include a general-admission zone in this draft</label>
        {includeGaZone && <>
          <label className="text-sm">Zone code<input required className={`${inputClass} mt-1`} value={gaZone.code} onChange={(event) => setGaZone((current) => ({ ...current, code: event.target.value }))} /></label>
          <label className="text-sm">Zone name<input required className={`${inputClass} mt-1`} value={gaZone.name} onChange={(event) => setGaZone((current) => ({ ...current, name: event.target.value }))} /></label>
          <label className="text-sm">Capacity<input required min="1" max="100000" type="number" className={`${inputClass} mt-1`} value={gaZone.capacity} onChange={(event) => setGaZone((current) => ({ ...current, capacity: Number(event.target.value) }))} /></label>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={gaZone.accessibility} onChange={(event) => setGaZone((current) => ({ ...current, accessibility: event.target.checked }))} />Accessible zone</label>
        </>}
      </fieldset>
      <section className="mt-4 rounded-xl border border-blue-200 bg-blue-50/40 p-4" aria-label="Layout publishing and event binding">
        <h3 className="text-sm font-semibold">Publish and bind layout</h3>
        <p className="mt-1 text-xs text-slate-600">Load only your isolated staging drafts, publish a selected draft, then bind a published layout to an event.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Layout draft<select className={`${inputClass} mt-1`} value={selectedLayoutId} onChange={(event) => setSelectedLayoutId(event.target.value)}><option value="">Choose…</option>{layouts.map((item) => <option key={item.id} value={item.id}>{item.name} v{item.version} · {item.status}</option>)}</select></label>
          <label className="text-sm">Event to bind<select className={`${inputClass} mt-1`} value={bindEventId} onChange={(event) => setBindEventId(event.target.value)}><option value="">Choose…</option>{selectedOrganizerEvents.map((event) => <option key={event.id} value={event.id}>{event.title}</option>)}</select></label>
        </div>
        <div className="mt-3 flex flex-wrap gap-2"><button type="button" className={secondaryButtonClass} disabled={busy || !organizerId} onClick={() => void loadLayouts()}>Load layout drafts</button><button type="button" className={secondaryButtonClass} disabled={busy || !selectedLayoutId || layouts.find((item) => item.id === selectedLayoutId)?.status !== "DRAFT"} onClick={() => void updateLayout("publish")}>Publish layout</button><button type="button" className={buttonClass} disabled={busy || !selectedLayoutId || !bindEventId || layouts.find((item) => item.id === selectedLayoutId)?.status !== "PUBLISHED"} onClick={() => void updateLayout("bind")}>Bind layout to event</button></div>
        {layoutLoadState === "loading" && <p role="status" className="mt-2 text-xs text-slate-600">Loading organizer layouts…</p>}
        {layoutLoadState === "empty" && <p role="status" aria-live="polite" aria-atomic="true" className="mt-2 text-xs text-slate-600">No versioned layouts found for {selectedOrganizerName}. Create a draft to get started.</p>}
        {layoutLoadState === "error" && <p role="alert" className="mt-2 text-xs text-rose-700">{layoutNotice}</p>}
        {layoutLoadState !== "error" && layoutLoadState !== "empty" && layoutLoadState !== "loading" && layoutNotice && <p role="status" className="mt-2 text-xs text-slate-600">{layoutNotice}</p>}
        {layoutLoadState === "ready" && <div className="mt-4 space-y-3" aria-label="Loaded venue layout charts">
          {layouts.map((item) => <article key={item.id} className="rounded-lg border border-slate-200 bg-white p-3" aria-label={`${item.name} version ${item.version} layout`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="text-sm font-semibold">{item.name} · v{item.version}</h4><span className="text-xs font-medium text-slate-600">{item.status}</span></div>
            <p className="mt-1 text-xs text-slate-600" aria-label={`${item.name} capacity summary`}>{layoutCapacitySummary(item.sections)}</p>
            {inspectedSavedSeat?.layoutId === item.id && <p role="status" aria-live="polite" className="mt-2 rounded bg-violet-50 p-2 text-xs text-violet-950">Selected {inspectedSavedSeat.label} in {inspectedSavedSeat.sectionName}, {inspectedSavedSeat.rowLabel}.</p>}
            <div className="mt-2 space-y-2 text-xs text-slate-700">
              {(item.sections ?? []).map((section) => <section key={section.code} aria-label={`${section.name} section`}>
                <p className="font-semibold">{section.name} · {section.kind === "RESERVED_SEATING" ? "Reserved seating" : "General admission"}</p>
                {section.rows.map((row) => <div key={row.code} className="mt-1 flex flex-wrap items-center gap-1"><span>Row {row.label}: </span>{row.seats.length === 0 ? "No seats" : row.seats.map((seat, index) => <button type="button" key={seat.code} aria-label={savedSeatLabel(seat)} aria-pressed={inspectedSavedSeat?.layoutId === item.id && inspectedSavedSeat.label === savedSeatLabel(seat)} onClick={() => setInspectedSavedSeat({ layoutId: item.id, sectionName: section.name, rowLabel: row.label, label: savedSeatLabel(seat) })} className={`rounded px-1 py-0.5 underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-700 ${seat.obstructedView ? "bg-amber-200 text-slate-900" : seat.accessibility ? "bg-violet-700 text-white" : "bg-slate-100"}`}>{index > 0 && ", "}{seat.label}</button>)}</div>)}
                {section.gaZones.map((zone) => <p key={zone.code} className="mt-1">{zone.name}: {zone.capacity} capacity{zone.accessibility ? " · accessible" : ""}</p>)}
              </section>)}
            </div>
          </article>)}
        </div>}
      </section>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={secondaryButtonClass} disabled={busy || rows.length >= 26} onClick={() => setRows((current) => [...current, 8])}>Add row</button>
        <button type="button" className={secondaryButtonClass} disabled={busy || rows.length <= 1} onClick={removeLastRow}>Remove last row</button>
        <button className={buttonClass} disabled={busy || !organizerId || !name.trim()}>Create layout draft</button>
      </div>
    </form>
  );
}

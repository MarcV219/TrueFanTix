"use client";

import { FormEvent, useMemo, useState } from "react";

type OrganizerOption = { id: string; displayName: string; status: string };
type LayoutInput = {
  name: string;
  sections: Array<{ code: string; name: string; kind: "RESERVED_SEATING"; rows: Array<{ code: string; label: string; seats: Array<{ code: string; label: string; accessibility: boolean; companionAllowed: boolean; isAisle: boolean; obstructedView: boolean }> }> }>;
};

type Props = {
  organizers: OrganizerOption[];
  busy?: boolean;
  onCreate: (input: { organizerId: string; layout: LayoutInput }) => Promise<boolean>;
};

const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950 shadow-sm";
const buttonClass = "rounded-lg bg-[#064a93] px-3 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButtonClass = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 disabled:opacity-50";

function rowCode(index: number) {
  return String.fromCharCode("A".charCodeAt(0) + index);
}

export default function VenueLayoutEditor({ organizers, busy = false, onCreate }: Props) {
  const [organizerId, setOrganizerId] = useState("");
  const [name, setName] = useState("Synthetic Hall reserved floor");
  const [rows, setRows] = useState([8, 8]);
  const layout = useMemo<LayoutInput>(() => ({
    name,
    sections: [{
      code: "FLOOR",
      name: "Reserved floor",
      kind: "RESERVED_SEATING",
      rows: rows.map((seatCount, index) => ({
        code: rowCode(index),
        label: `Row ${rowCode(index)}`,
        seats: Array.from({ length: seatCount }, (_, seatIndex) => ({
          code: String(seatIndex + 1),
          label: `${rowCode(index)}${seatIndex + 1}`,
          accessibility: index === 0 && seatIndex === 0,
          companionAllowed: index === 0 && seatIndex === 1,
          isAisle: seatIndex === 0 || seatIndex === seatCount - 1,
          obstructedView: false,
        })),
      })),
    }],
  }), [name, rows]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await onCreate({ organizerId, layout });
    if (created) setRows([8, 8]);
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-violet-200 bg-white p-5 shadow-sm" aria-label="Venue layout editor">
      <p className="text-xs font-bold uppercase tracking-[0.16em] text-violet-700">Reserved seating</p>
      <h2 className="mt-1 text-xl font-semibold">3. Build venue seating chart</h2>
      <p className="mt-1 text-sm text-slate-600">Create a draft only. Publishing and event binding remain separate, reviewable actions.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Approved organizer
          <select required className={`${inputClass} mt-1`} value={organizerId} onChange={(event) => setOrganizerId(event.target.value)}>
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
            <div className="flex flex-wrap gap-1" aria-label={`Row ${rowCode(index)} seats`}>
              {Array.from({ length: seatCount }, (_, seatIndex) => <span className={`h-6 w-6 rounded text-center text-xs leading-6 ${index === 0 && seatIndex === 0 ? "bg-violet-700 text-white" : "bg-white ring-1 ring-slate-300"}`} key={seatIndex}>{seatIndex + 1}</span>)}
            </div>
          </div>)}
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-600">{rows.length} row(s) · {rows.reduce((total, count) => total + count, 0)} seats · purple seat is the accessible anchor.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={secondaryButtonClass} disabled={busy || rows.length >= 26} onClick={() => setRows((current) => [...current, 8])}>Add row</button>
        <button type="button" className={secondaryButtonClass} disabled={busy || rows.length <= 1} onClick={() => setRows((current) => current.slice(0, -1))}>Remove last row</button>
        <button className={buttonClass} disabled={busy || !organizerId || !name.trim()}>Create layout draft</button>
      </div>
    </form>
  );
}

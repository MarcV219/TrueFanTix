"use client";

import Image from "next/image";
import { useRef } from "react";

export function TicketDisplayCard({ label, status, qr, eventTitle, admissionBlocked = false }: { label: string; status: string; qr: string | null; eventTitle: string; admissionBlocked?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = !admissionBlocked && status !== "VOIDED" && !!qr;
  const unavailableMessage = admissionBlocked ? "ADMISSION TEMPORARILY UNAVAILABLE" : "TICKET REVOKED";
  return <article className={`rounded-xl border p-4 ${active ? "border-emerald-200 bg-white" : "border-rose-200 bg-rose-50"}`}><strong>{label}</strong><p className="mt-1 text-sm">Status: <span className="font-bold">{status}</span></p>{active ? <><Image className="mx-auto mt-3 h-auto max-w-full print:block" src={qr} alt={`Signed admission QR for ${label}`} width={320} height={320} unoptimized /><button type="button" onClick={() => dialog.current?.showModal()} className="mt-2 w-full rounded-lg border border-blue-700 px-3 py-2 font-bold text-blue-700 print:hidden">Enlarge for scanning</button><dialog ref={dialog} className="m-auto max-h-screen max-w-screen rounded-2xl bg-white p-4 backdrop:bg-black/80"><div className="flex min-h-[80vh] flex-col items-center justify-center bg-white p-3" style={{ filter: "brightness(1.15)" }}><p className="text-center text-xl font-black text-black">{eventTitle}<br />{label}</p><Image className="mt-4 h-auto max-h-[70vh] max-w-full" src={qr} alt={`Enlarged signed admission QR for ${label}`} width={720} height={720} unoptimized /><button type="button" onClick={() => dialog.current?.close()} className="mt-4 rounded-lg bg-slate-900 px-5 py-3 font-bold text-white">Close ticket</button></div></dialog></> : <div className="mt-4 rounded-lg bg-rose-100 p-8 text-center font-bold text-rose-800">{unavailableMessage}</div>}</article>;
}

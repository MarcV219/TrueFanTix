"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

type EventRow = { id: string; organizerId: string; title: string; venueName: string; startsAt: string; timezone: string; organizerName: string; enabled: boolean; issued: number; scans: number };
type History = { id: string; eventTitle: string; result: string; scannedAt: string };

const resultStyle: Record<string, string> = { ACCEPTED: "bg-emerald-600 text-white", DUPLICATE: "bg-amber-400 text-black", WRONG_EVENT: "bg-orange-600 text-white", VOIDED: "bg-rose-700 text-white", INVALID_CREDENTIAL: "bg-rose-700 text-white", UNKNOWN_CREDENTIAL: "bg-rose-700 text-white", UNAUTHORIZED_OPERATOR: "bg-rose-700 text-white" };

export function PrimaryScannerClient() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [eventId, setEventId] = useState("");
  const [token, setToken] = useState("");
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameRef = useRef<number | null>(null);
  const scanningRef = useRef(false);
  const lastCodeRef = useRef("");

  const stopCamera = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    lastCodeRef.current = "";
    setCameraActive(false);
  }, []);

  const csrf = useCallback(async () => {
    const response = await fetch("/api/auth/csrf", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok || !body.csrfToken) throw new Error("CSRF_UNAVAILABLE");
    return body.csrfToken as string;
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/staging/primary/scans", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok || !body.ok) throw new Error(body.error ?? "SCANNER_LOAD_FAILED");
      setEvents(body.events);
      setHistory(body.history);
      setEventId((current) => current || body.events[0]?.id || "");
    } catch (error) {
      setResult(error instanceof Error ? error.message : "SCANNER_LOAD_FAILED");
    }
  }, []);

  useEffect(() => { void load(); return stopCamera; }, [load, stopCamera]);

  async function post(body: Record<string, unknown>) {
    const response = await fetch("/api/staging/primary/scans", { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": await csrf() }, body: JSON.stringify(body) });
    const payload = await response.json().catch(() => ({ ok: false, error: "SCANNER_RESPONSE_INVALID" }));
    if (!response.ok || !payload.ok) throw new Error(payload.error ?? "SCANNER_REQUEST_FAILED");
    return payload;
  }

  async function enable() {
    setBusy(true);
    try { await post({ action: "enable", eventId }); setResult("SCANNER_ENABLED"); await load(); }
    catch (error) { setResult(error instanceof Error ? error.message : "SCANNER_ENABLE_FAILED"); }
    finally { setBusy(false); }
  }

  const submit = useCallback(async (value: string) => {
    if (!eventId || !value.trim() || scanningRef.current) return;
    scanningRef.current = true;
    setBusy(true);
    try { const body = await post({ action: "scan", eventId, token: value.trim() }); setResult(body.result); setToken(""); await load(); }
    catch (error) { setResult(error instanceof Error ? error.message : "SCAN_FAILED"); }
    finally { setBusy(false); scanningRef.current = false; }
  }, [eventId, load]);

  async function startCamera() {
    setResult(null);
    if (!("BarcodeDetector" in window)) { setResult("CAMERA_SCANNER_UNSUPPORTED_USE_MANUAL"); return; }
    stopCamera();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) { videoRef.current.srcObject = stream; await videoRef.current.play(); }
      const Detector = (window as unknown as { BarcodeDetector: new (options: { formats: string[] }) => { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
      const detector = new Detector({ formats: ["qr_code"] });
      const detect = async () => {
        if (!videoRef.current || !streamRef.current) return;
        try {
          const codes = await detector.detect(videoRef.current);
          const raw = codes[0]?.rawValue ?? "";
          if (!raw) lastCodeRef.current = "";
          else if (raw !== lastCodeRef.current) { lastCodeRef.current = raw; await submit(raw); }
        } catch { /* keep the camera loop alive after a transient decode failure */ }
        if (streamRef.current) frameRef.current = requestAnimationFrame(() => void detect());
      };
      void detect();
    } catch (error) {
      stopCamera();
      setResult(error instanceof Error && error.name === "NotAllowedError" ? "CAMERA_PERMISSION_DENIED_USE_MANUAL" : "CAMERA_START_FAILED_USE_MANUAL");
    }
  }

  const selected = events.find((event) => event.id === eventId);
  return <main className="mx-auto min-h-screen max-w-3xl px-4 py-8"><div className="rounded-xl bg-slate-950 p-4 text-white"><p className="text-xs font-bold uppercase tracking-wider text-amber-300">Isolated staging gate</p><h1 className="mt-1 text-3xl font-bold">Official ticket scanner</h1></div><div className="mt-5"><label className="font-bold" htmlFor="scan-event">Event</label><select id="scan-event" value={eventId} onChange={(event) => { stopCamera(); setEventId(event.target.value); setResult(null); }} className="mt-2 w-full rounded-lg border p-3">{events.map((event) => <option key={event.id} value={event.id}>{event.title} · {event.venueName}</option>)}</select></div>{events.length === 0 && <div role="status" className="mt-4 rounded-lg bg-amber-50 p-4 font-semibold">No approved events are available for this organizer account.</div>}{selected && !selected.enabled && <button disabled={busy} onClick={() => void enable()} className="mt-4 rounded-lg bg-amber-500 px-4 py-3 font-bold">Enable my gate assignment</button>}<div className="mt-5 overflow-hidden rounded-2xl bg-black"><video ref={videoRef} playsInline muted aria-label="Gate scanner camera" className="aspect-[4/3] w-full object-cover" /></div><div className="mt-3 flex gap-2"><button disabled={busy || !selected?.enabled || cameraActive} onClick={() => void startCamera()} className="flex-1 rounded-lg bg-blue-700 px-4 py-3 font-bold text-white disabled:opacity-50">Start camera scanner</button>{cameraActive && <button onClick={stopCamera} className="rounded-lg border border-slate-700 px-4 py-3 font-bold">Stop camera</button>}</div><div className="my-5 flex items-center gap-3 text-xs text-slate-500"><span className="h-px flex-1 bg-slate-300" />Manual fallback<span className="h-px flex-1 bg-slate-300" /></div><label className="font-bold" htmlFor="manual-token">Signed credential token</label><textarea id="manual-token" value={token} onChange={(event) => setToken(event.target.value)} rows={4} className="mt-2 w-full rounded-lg border p-3" placeholder="Paste the QR credential only if the camera cannot scan it." /><button disabled={busy || !selected?.enabled || !token.trim()} onClick={() => void submit(token)} className="mt-2 rounded-lg bg-slate-800 px-4 py-3 font-bold text-white disabled:opacity-50">Validate credential</button>{result && <div role="status" aria-live="assertive" className={`mt-5 rounded-2xl p-6 text-center text-2xl font-black ${resultStyle[result] ?? "bg-slate-200 text-slate-900"}`}>{result.replaceAll("_", " ")}</div>}<section className="mt-8"><div className="flex justify-between"><h2 className="text-xl font-bold">Recent scans</h2><Link href="/staging/primary" className="text-blue-700 underline">Organizer console</Link></div><div className="mt-3 space-y-2">{history.map((item) => <div key={item.id} className="flex justify-between rounded-lg border p-3 text-sm"><span>{item.eventTitle}<br /><span className="text-slate-500">{new Date(item.scannedAt).toLocaleString()}</span></span><strong>{item.result}</strong></div>)}</div></section></main>;
}

"use client";

import { useState } from "react";

export function StagingRefundButton({ orderId }: { orderId: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  async function refund() {
    if (!window.confirm("Refund this entire Stripe test order and revoke every ticket?")) return;
    setState("busy"); setMessage("");
    const csrfResponse = await fetch("/api/auth/csrf", { cache: "no-store" });
    const csrfBody = await csrfResponse.json().catch(() => ({}));
    if (!csrfResponse.ok || !csrfBody.csrfToken) { setState("error"); setMessage("Could not establish a secure refund session."); return; }
    const response = await fetch(`/api/primary/orders/${encodeURIComponent(orderId)}/refund`, { method: "POST", headers: { "Content-Type": "application/json", "x-csrf-token": csrfBody.csrfToken }, body: "{}" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.ok) { setState("error"); setMessage(body.error ?? "Refund failed."); return; }
    setState("done"); setMessage("Test refund succeeded. Tickets are revoked and inventory is restored."); window.location.reload();
  }
  return <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4"><p className="font-semibold">Staging QA refund</p><p className="mt-1 text-sm text-slate-600">Issues one full Stripe test refund and permanently revokes every ticket in this order.</p><button type="button" disabled={state === "busy" || state === "done"} onClick={() => void refund()} className="mt-3 rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{state === "busy" ? "Refunding…" : "Refund full test order"}</button>{message && <p className={`mt-2 text-sm ${state === "error" ? "text-rose-700" : "text-emerald-700"}`}>{message}</p>}</div>;
}

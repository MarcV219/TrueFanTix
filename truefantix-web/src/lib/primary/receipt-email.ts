import { sendEmail, type EmailSendResult } from "@/lib/email";
import { prisma } from "@/lib/prisma";
import { isPrimaryStagingSyntheticEmail } from "./staging-console";

function escape(value: string) { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!)); }

export async function sendPrimaryOrderReceipt(orderId: string): Promise<EmailSendResult & { suppressed?: boolean }> {
  const order = await prisma.primaryOrder.findUnique({ where: { id: orderId }, include: { buyer: true, event: true, lines: true, admissionTickets: true } });
  if (!order || order.status !== "PAID" || !order.admissionTickets.length) return { ok: false, provider: "CONSOLE", error: "RECEIPT_ORDER_NOT_READY", providerResult: "NOT_READY" };
  // Reserved .invalid personas prove the template and trigger without sending
  // synthetic QA mail into a real inbox or polluting provider reputation.
  if (isPrimaryStagingSyntheticEmail(order.buyer.email)) return { ok: true, provider: "CONSOLE", providerResult: "SYNTHETIC_RECIPIENT_SUPPRESSED", suppressed: true };
  const origin = (process.env.PRIMARY_STAGING_PUBLIC_ORIGIN
    || (process.env.VERCEL_ENV === "preview" ? "https://truefantix-staging-preview.vercel.app" : undefined)
    || process.env.NEXT_PUBLIC_APP_URL
    || process.env.APP_ORIGIN
    || "https://truefantix.com").replace(/\/$/, "");
  const walletUrl = `${origin}/primary/tickets`;
  const total = (order.grossTotalMinor / 100).toLocaleString("en-CA", { style: "currency", currency: order.currency });
  const when = new Intl.DateTimeFormat("en-CA", { dateStyle: "full", timeStyle: "short", timeZone: order.event.timezone }).format(order.event.startsAtLocal);
  const text = `Hi ${order.buyer.firstName},\n\nYour ${order.admissionTickets.length} official ticket(s) for ${order.event.title} are ready.\n${when}\n${order.event.venueName}\nTotal: ${total} ${order.currency}\nOrder: ${order.id}\n\nOpen your authenticated TrueFanTix wallet to display the signed QR tickets: ${walletUrl}\n\nFor security, QR credentials are not attached to email.`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto"><h1 style="color:#064a93">Your official tickets are ready</h1><p>Hi ${escape(order.buyer.firstName)},</p><p>Your <strong>${order.admissionTickets.length} official ticket(s)</strong> for <strong>${escape(order.event.title)}</strong> are ready.</p><div style="background:#f1f5f9;padding:16px;border-radius:10px"><p>${escape(when)}<br>${escape(order.event.venueName)}<br>Total: <strong>${escape(total)} ${escape(order.currency)}</strong><br>Order: ${escape(order.id)}</p></div><p><a href="${escape(walletUrl)}" style="display:inline-block;background:#064a93;color:white;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Open My Tickets</a></p><p style="color:#64748b;font-size:13px">For security, QR credentials are available only after signing in and are not attached to email.</p></div>`;
  return sendEmail({ to: order.buyer.email, subject: `Your official tickets for ${order.event.title}`, text, html, idempotencyKey: `primary-order-receipt:${order.id}` });
}

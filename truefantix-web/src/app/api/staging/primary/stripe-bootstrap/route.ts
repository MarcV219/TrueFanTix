export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import Stripe from "stripe";
import { requirePrimaryStagingConsole } from "@/lib/primary/staging-console";

function matches(left: string | null, right: string) {
  const supplied = Buffer.from(left ?? "");
  const expected = Buffer.from(right);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function POST(req: Request) {
  try {
    requirePrimaryStagingConsole();
    const bootstrapToken = process.env.PRIMARY_STRIPE_BOOTSTRAP_TOKEN?.trim() ?? "";
    const secretKey = process.env.PRIMARY_STRIPE_SECRET_KEY?.trim() ?? "";
    const bypassSecret = process.env.PRIMARY_STRIPE_WEBHOOK_BYPASS_SECRET?.trim() ?? "";
    if (
      process.env.VERCEL_ENV !== "preview"
      || bootstrapToken.length < 32
      || !matches(req.headers.get("x-primary-stripe-bootstrap-token"), bootstrapToken)
      || !secretKey.startsWith("sk_test_")
      || !bypassSecret
    ) {
      return NextResponse.json({ ok: false }, { status: 404 });
    }

    const stripe = new Stripe(secretKey);
    const webhookUrl = new URL("/api/webhooks/stripe-primary", "https://truefantix-staging-preview.vercel.app");
    webhookUrl.searchParams.set("x-vercel-protection-bypass", bypassSecret);
    const existing = await stripe.webhookEndpoints.list({ limit: 100 });
    const stale = existing.data.filter((endpoint) => endpoint.url.includes("/api/webhooks/stripe-primary"));
    for (const endpoint of stale) await stripe.webhookEndpoints.del(endpoint.id);
    const endpoint = await stripe.webhookEndpoints.create({
      url: webhookUrl.toString(),
      enabled_events: [
        "payment_intent.processing",
        "payment_intent.succeeded",
        "payment_intent.payment_failed",
        "payment_intent.canceled",
      ],
      description: "TrueFanTix isolated primary-ticketing Preview",
    });
    if (!endpoint.secret) throw new Error("Stripe did not return a webhook signing secret.");
    return NextResponse.json({ ok: true, webhookSecret: endpoint.secret });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
}

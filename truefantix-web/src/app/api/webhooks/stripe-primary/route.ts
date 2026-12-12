export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePrimaryPreflight } from "@/lib/primary/config";
import { PrimaryOrderService } from "@/lib/primary/order-service";
import { PrimaryPaymentService, requirePrimaryStripeTestConfig, StripeTestModeAdapter } from "@/lib/primary/payment-service";
import { createPrimaryAdmissionInternalCapability, PrimaryAdmissionService, requirePrimaryAdmissionTestConfig } from "@/lib/primary/admission-service";
import { PrimaryEventSeatAdmissionLifecycleService } from "@/lib/primary/seat-admission-lifecycle-service";
import { PrimaryEventSeatPaymentService } from "@/lib/primary/seat-payment-service";
import { PrimarySeatPurchaseFinalizationService } from "@/lib/primary/seat-purchase-finalization-service";
import { sendPrimaryOrderReceipt } from "@/lib/primary/receipt-email";
import Stripe from "stripe";
import { handlePrimaryRefundStripeEvent } from "@/lib/primary/staging-real-refund";

function boundSeatIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.some((seatId) => typeof seatId !== "string" || !seatId.trim()) || new Set(value).size !== value.length) return null;
  return value;
}

export async function POST(req: Request) {
  try {
    const capability = requirePrimaryPreflight();
    if (capability.environmentId !== "isolated-preview" || process.env.VERCEL_ENV !== "preview") return NextResponse.json({ ok: false }, { status: 404 });
    const stripeConfig = requirePrimaryStripeTestConfig(capability);
    const admissionConfig = requirePrimaryAdmissionTestConfig(capability);
    const signature = req.headers.get("stripe-signature");
    if (!signature) return NextResponse.json({ ok: false }, { status: 400 });
    const rawBody = await req.text();
    const stripeEvent = new Stripe(stripeConfig.secretKey).webhooks.constructEvent(rawBody, signature, stripeConfig.webhookSecret);
    if (["refund.created", "refund.updated", "charge.refunded"].includes(stripeEvent.type)) {
      await handlePrimaryRefundStripeEvent(stripeEvent);
      return NextResponse.json({ received: true });
    }
    const orderService = new PrimaryOrderService(prisma, capability);
    const paymentService = new PrimaryPaymentService(prisma, capability, stripeConfig, new StripeTestModeAdapter(stripeConfig), orderService);
    const providerEvent = await paymentService.handleWebhook(rawBody, signature);
    const attempt = await prisma.primaryPaymentAttempt.findUnique({ where: { id: providerEvent.attemptId }, include: { seatHoldBinding: true } });
    if (attempt?.status === "SUCCEEDED") {
      const admission = new PrimaryAdmissionService(prisma, capability, admissionConfig);
      const internalCapability = createPrimaryAdmissionInternalCapability(capability);
      if (attempt.seatHoldBinding) {
        const seatIds = boundSeatIds(attempt.seatHoldBinding.seatIds);
        if (!seatIds) return NextResponse.json({ received: false }, { status: 400 });
        const finalization = new PrimarySeatPurchaseFinalizationService(
          new PrimaryEventSeatPaymentService(prisma, capability),
          admission,
          new PrimaryEventSeatAdmissionLifecycleService(prisma, capability),
        );
        await finalization.finalize({
          internalCapability,
          actorUserId: attempt.buyerUserId,
          organizerId: attempt.organizerId,
          eventId: attempt.eventId,
          layoutSnapshotId: attempt.seatHoldBinding.layoutSnapshotId,
          orderId: attempt.orderId,
          paymentAttemptId: attempt.id,
          seatIds,
          holdToken: attempt.seatHoldBinding.holdToken,
          requestId: `payment:${attempt.id}`,
        });
      } else {
        await admission.issue({ internalCapability, organizerId: attempt.organizerId, eventId: attempt.eventId, orderId: attempt.orderId, idempotencyKey: `payment:${attempt.id}:issue` });
      }
      await sendPrimaryOrderReceipt(attempt.orderId).catch((error) => console.error("[PRIMARY_RECEIPT]", error));
    }
    return NextResponse.json({ received: true });
  } catch {
    return NextResponse.json({ received: false }, { status: 400 });
  }
}

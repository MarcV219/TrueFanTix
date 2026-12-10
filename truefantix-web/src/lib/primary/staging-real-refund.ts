import { createHash } from "node:crypto";
import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { requirePrimaryPreflight } from "./config";
import { requirePrimaryStripeTestConfig } from "./payment-service";
import { PrimaryDomainError } from "./organizer-service";

const POLICY_ID = "primary-refund-policy-v1";
const REASON = "Buyer-requested isolated staging QA refund.";

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function assertStagingBoundary() {
  const capability = requirePrimaryPreflight();
  if (capability.environmentId !== "isolated-preview" || process.env.VERCEL_ENV !== "preview") {
    throw new PrimaryDomainError("STAGING_REAL_REFUND_FORBIDDEN");
  }
  return { capability, stripeConfig: requirePrimaryStripeTestConfig(capability) };
}

export async function refundPaidPrimaryStagingOrder(input: { orderId: string; buyerUserId: string }) {
  const { stripeConfig } = assertStagingBoundary();
  const requestKey = `staging-real-refund:${input.orderId}`;

  const staged = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PrimaryOrder" WHERE id=${input.orderId} FOR UPDATE`;
    const order = await tx.primaryOrder.findFirst({
      where: { id: input.orderId, buyerUserId: input.buyerUserId },
      include: {
        paymentAttempt: true,
        admissionTickets: { include: { credential: true }, orderBy: { unitNumber: "asc" } },
        refunds: { where: { requestKey }, include: { attempts: { orderBy: { ordinal: "asc" } } } },
      },
    });
    if (!order) throw new PrimaryDomainError("ORDER_NOT_FOUND");
    const existing = order.refunds[0];
    if (existing) return { order, refund: existing, attempt: existing.attempts[0] };
    if (order.status !== "PAID" || order.paymentAttempt?.status !== "SUCCEEDED" || !order.paymentAttempt.providerIntentId) throw new PrimaryDomainError("ORDER_NOT_REFUNDABLE");
    if (!order.admissionTickets.length || order.admissionTickets.some((ticket) => ticket.status !== "ISSUED" || !ticket.credential)) throw new PrimaryDomainError("ORDER_TICKETS_NOT_REFUNDABLE");

    await tx.$queryRaw`SELECT materialize_primary_purchase_allocations(${order.id})`;
    const allocations = await tx.primaryPurchaseAllocation.findMany({
      where: { orderId: order.id, admissionTicketId: { in: order.admissionTickets.map((ticket) => ticket.id) }, refundable: true },
      orderBy: [{ admissionTicketId: "asc" }, { orderComponentId: "asc" }],
    });
    const requestedAmountMinor = allocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0);
    if (requestedAmountMinor !== order.grossTotalMinor) throw new PrimaryDomainError("REFUND_ALLOCATION_MISMATCH");
    const command = { orderId: order.id, paymentAttemptId: order.paymentAttempt.id, ticketIds: order.admissionTickets.map((ticket) => ticket.id), requestedAmountMinor, currency: order.currency, reason: REASON };
    const refund = await tx.primaryRefund.create({ data: { organizerId: order.organizerId, eventId: order.eventId, orderId: order.id, paymentAttemptId: order.paymentAttempt.id, requestedByUserId: input.buyerUserId, policyVersionId: POLICY_ID, requestKey, commandDigest: digest(command), reason: REASON, requestedAmountMinor, currency: order.currency } });
    for (const ticket of order.admissionTickets) {
      const ticketAllocations = allocations.filter((allocation) => allocation.admissionTicketId === ticket.id);
      const requestedMinor = ticketAllocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0);
      const item = await tx.primaryRefundItem.create({ data: { refundId: refund.id, admissionTicketId: ticket.id, requestedMinor, currency: order.currency } });
      for (const allocation of ticketAllocations) await tx.primaryRefundAllocation.create({ data: { refundId: refund.id, refundItemId: item.id, admissionTicketId: ticket.id, purchaseAllocationId: allocation.id, amountMinor: allocation.amountMinor, currency: allocation.currency } });
    }
    await tx.primaryRefund.update({ where: { id: refund.id }, data: { status: "PROVIDER_PENDING" } });
    const authorization = { refundId: refund.id, providerIntentId: order.paymentAttempt.providerIntentId, amount: requestedAmountMinor, currency: order.currency };
    const attempt = await tx.primaryRefundProviderAttempt.create({ data: { refundId: refund.id, ordinal: 1, providerKey: `primary:${refund.id}:1`, expectedAmountMinor: requestedAmountMinor, currency: order.currency, authorizationKey: `${requestKey}:authorize`, authorizationDigest: digest(authorization), authorizedByUserId: input.buyerUserId, authorizationReason: REASON } });
    return { order, refund: { ...refund, status: "PROVIDER_PENDING" as const }, attempt };
  }, { isolationLevel: "Serializable" });

  if (staged.refund.status === "SUCCEEDED") return { refundId: staged.refund.id, status: staged.refund.status };
  if (!staged.attempt || staged.attempt.status === "SUCCEEDED") return { refundId: staged.refund.id, status: staged.refund.status };
  if (staged.attempt.status !== "NOT_SENT") throw new PrimaryDomainError("REFUND_RECONCILIATION_REQUIRED");

  const stripe = new Stripe(stripeConfig.secretKey);
  let provider: Stripe.Refund;
  try {
    provider = await stripe.refunds.create({ payment_intent: staged.order.paymentAttempt!.providerIntentId!, amount: staged.refund.requestedAmountMinor, metadata: { primaryOrderId: staged.order.id, primaryRefundId: staged.refund.id } }, { idempotencyKey: staged.attempt.providerKey });
  } catch (error) {
    await prisma.$transaction(async (tx) => {
      await tx.primaryRefundProviderAttempt.updateMany({ where: { id: staged.attempt!.id, status: "NOT_SENT" }, data: { status: "SEND_UNCERTAIN" } });
      await tx.primaryRefund.updateMany({ where: { id: staged.refund.id, status: "PROVIDER_PENDING" }, data: { status: "RECONCILIATION_REQUIRED", finalityReason: "Stripe refund request outcome is uncertain." } });
    });
    throw error;
  }

  const payload = { id: provider.id, status: provider.status, amount: provider.amount, currency: provider.currency, payment_intent: provider.payment_intent };
  if (provider.status !== "succeeded") {
    await prisma.$transaction(async (tx) => {
      await tx.primaryRefundProviderEvent.create({ data: { attemptId: staged.attempt!.id, providerEventId: `refund-response:${provider.id}`, payloadDigest: digest(payload), eventType: `refund.${provider.status ?? "pending"}`, providerCreatedAt: new Date(provider.created * 1000) } });
      await tx.primaryRefundProviderAttempt.update({ where: { id: staged.attempt!.id }, data: { status: "PROVIDER_ATTACHED", providerRefundId: provider.id } });
      await tx.primaryRefund.update({ where: { id: staged.refund.id }, data: { status: "RECONCILIATION_REQUIRED", finalityReason: `Stripe refund status: ${provider.status ?? "pending"}` } });
    });
    return { refundId: staged.refund.id, status: "RECONCILIATION_REQUIRED" as const };
  }

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PrimaryOrder" WHERE id=${staged.order.id} FOR UPDATE`;
    const current = await tx.primaryRefund.findUniqueOrThrow({ where: { id: staged.refund.id } });
    if (current.status === "SUCCEEDED") return;
    await tx.primaryRefundProviderEvent.create({ data: { attemptId: staged.attempt!.id, providerEventId: `refund-response:${provider.id}`, payloadDigest: digest(payload), eventType: "refund.succeeded", providerCreatedAt: new Date(provider.created * 1000) } });
    await tx.primaryRefundProviderAttempt.update({ where: { id: staged.attempt!.id }, data: { status: "SUCCEEDED", providerRefundId: provider.id, terminalEvidenceHash: digest(payload) } });
    await tx.primaryRefund.update({ where: { id: staged.refund.id }, data: { status: "SUCCEEDED", finalityReason: "Stripe test refund succeeded." } });
    const tickets = await tx.primaryAdmissionTicket.findMany({ where: { orderId: staged.order.id }, include: { credential: true } });
    for (const ticket of tickets) {
      if (!ticket.credential) throw new PrimaryDomainError("REFUND_CREDENTIAL_MISSING");
      await tx.primaryAdmissionRevocation.create({ data: { organizerId: ticket.organizerId, eventId: ticket.eventId, admissionTicketId: ticket.id, credentialId: ticket.credential.id, refundId: staged.refund.id, policyVersionId: POLICY_ID, actorUserId: input.buyerUserId, cause: "REFUND", reason: REASON, idempotencyKey: `${requestKey}:revoke:${ticket.id}`, effectiveAt: new Date() } });
      await tx.primaryAdmissionTicket.update({ where: { id: ticket.id }, data: { status: "VOIDED", voidedAt: new Date(), voidReason: REASON } });
    }
    await tx.primaryInventoryReservation.update({ where: { id: staged.order.reservationId }, data: { status: "RELEASED", paymentCommittedAt: null, reconciliationAfter: null, releasedAt: new Date() } });
  }, { isolationLevel: "Serializable" });
  return { refundId: staged.refund.id, status: "SUCCEEDED" as const };
}

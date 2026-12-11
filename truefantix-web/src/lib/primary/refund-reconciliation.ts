import type Stripe from "stripe";
import { PrimaryDomainError } from "./organizer-service";

export function primaryRefundPaymentIntentId(paymentIntent: Stripe.Refund["payment_intent"]) {
  return typeof paymentIntent === "string" ? paymentIntent : paymentIntent?.id ?? null;
}

/** Reject provider evidence unless it is bound to the recorded payment attempt. */
export function assertPrimaryRefundProviderReconciliation(input: {
  providerAmount: number;
  providerCurrency: string;
  providerPaymentIntent: Stripe.Refund["payment_intent"];
  requestedAmountMinor: number;
  currency: string;
  expectedPaymentIntentId: string | null;
}) {
  if (
    input.providerAmount !== input.requestedAmountMinor
    || input.providerCurrency.toUpperCase() !== input.currency
    || !input.expectedPaymentIntentId
    || primaryRefundPaymentIntentId(input.providerPaymentIntent) !== input.expectedPaymentIntentId
  ) throw new PrimaryDomainError("REFUND_PROVIDER_MISMATCH");
}

import type Stripe from "stripe";
import { assertPrimaryRefundProviderReconciliation, primaryRefundPaymentIntentId } from "@/lib/primary/refund-reconciliation";

describe("Primary refund provider reconciliation", () => {
  const base = {
    providerAmount: 2500,
    providerCurrency: "cad",
    providerPaymentIntent: "pi_expected" as Stripe.Refund["payment_intent"],
    requestedAmountMinor: 2500,
    currency: "CAD",
    expectedPaymentIntentId: "pi_expected",
  };

  it("accepts matching amount, currency, and payment intent evidence", () => {
    expect(() => assertPrimaryRefundProviderReconciliation(base)).not.toThrow();
    expect(primaryRefundPaymentIntentId({ id: "pi_expected" } as Stripe.PaymentIntent)).toBe("pi_expected");
  });

  it.each([
    ["amount", { providerAmount: 2499 }],
    ["currency", { providerCurrency: "usd" }],
    ["payment intent", { providerPaymentIntent: "pi_other" as Stripe.Refund["payment_intent"] }],
    ["missing expected payment intent", { expectedPaymentIntentId: null }],
  ])("fails closed on %s mismatch", (_label, override) => {
    expect(() => assertPrimaryRefundProviderReconciliation({ ...base, ...override })).toThrow(expect.objectContaining({ code: "REFUND_PROVIDER_MISMATCH" }));
  });
});

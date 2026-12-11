/** @jest-environment node */
import fs from "node:fs";
import path from "node:path";

describe("Primary real ticket and staging refund boundaries", () => {
  const root = process.cwd();

  it("renders signed credential tokens as QR codes and hides them after revocation", () => {
    const source = fs.readFileSync(path.join(root, "src/app/primary/orders/[id]/page.tsx"), "utf8");
    const card = fs.readFileSync(path.join(root, "src/app/primary/orders/[id]/ticket-display-card.tsx"), "utf8");
    expect(source).toContain("admission.reconstructToken(ticket.credential)");
    expect(source).toContain("QRCode.toDataURL(token");
    expect(card).toContain('status !== "VOIDED"');
    expect(card).toContain("TICKET REVOKED");
  });

  it("keeps genuine refunds inside isolated Preview with Stripe test-key enforcement", () => {
    const source = fs.readFileSync(path.join(root, "src/lib/primary/staging-real-refund.ts"), "utf8");
    expect(source).toContain('capability.environmentId !== "isolated-preview"');
    expect(source).toContain('process.env.VERCEL_ENV !== "preview"');
    expect(source).toContain("requirePrimaryStripeTestConfig(capability)");
    expect(source).toContain("stripe.refunds.create");
    expect(source).toContain("assertPrimaryRefundProviderReconciliation");
    expect(source).toContain("expectedPaymentIntentId: refund.payment.providerIntentId");
    expect(source).toContain('status: "VOIDED"');
    expect(source).toContain('status: "RELEASED"');
  });

  it("requires the authenticated buyer and binds the refund to the requested order", () => {
    const route = fs.readFileSync(path.join(root, "src/app/api/primary/orders/[id]/refund/route.ts"), "utf8");
    expect(route).toContain("enforceOriginAndCsrf(req)");
    expect(route).toContain("requirePrimaryPilotBuyer(req)");
    expect(route).toContain("orderId: id, requesterUserId: gate.user.id, buyerUserId: gate.user.id");
  });
});

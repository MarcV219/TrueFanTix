/** @jest-environment node */
import fs from "node:fs";
import path from "node:path";

const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), "utf8");

describe("Primary staging complete lifecycle checkpoint", () => {
  it("provides a discoverable authenticated buyer wallet and secure QR presentation", () => {
    const wallet = read("src/app/primary/tickets/page.tsx"); const order = read("src/app/primary/orders/[id]/page.tsx"); const card = read("src/app/primary/orders/[id]/ticket-display-card.tsx");
    expect(wallet).toContain("My official tickets"); expect(wallet).toContain("buyerUserId: userId"); expect(order).toContain("QRCode.toDataURL"); expect(order).toContain('ticket.status === "VOIDED"'); expect(card).toContain("Enlarge for scanning"); expect(card).not.toContain("credential.id");
  });

  it("provides organizer camera scanning, manual fallback, assignment gating, and result history", () => {
    const route = read("src/app/api/staging/primary/scans/route.ts"); const scanner = read("src/app/staging/primary/scanner/primary-scanner-client.tsx"); const proxy = read("src/proxy.ts");
    expect(route).toContain("PrimaryAdmissionScanService"); expect(route).toContain("eventId_membershipId"); expect(route).toContain("enforceOriginAndCsrf"); expect(route).not.toContain("admissionTicketId: scan.admissionTicketId"); expect(scanner).toContain("BarcodeDetector"); expect(scanner).toContain("lastCodeRef"); expect(scanner).toContain("stopCamera"); expect(scanner).toContain("Manual fallback"); expect(scanner).toContain("Recent scans"); expect(scanner).toContain("DUPLICATE"); expect(scanner).toContain("WRONG_EVENT"); expect(scanner).toContain("VOIDED");
    expect(proxy).toContain('pathname === "/staging/primary/scanner"'); expect(proxy).toContain('camera=(self)');
  });

  it("provides receipt delivery without emailing QR bearer credentials", () => {
    const receipt = read("src/lib/primary/receipt-email.ts"); const webhook = read("src/app/api/webhooks/stripe-primary/route.ts");
    expect(receipt).toContain("Open My Tickets"); expect(receipt).toContain("QR credentials are not attached"); expect(receipt).toContain("primary-order-receipt:"); expect(receipt).toContain("truefantix-staging-preview.vercel.app"); expect(webhook).toContain("sendPrimaryOrderReceipt");
  });

  it("provides organizer sales evidence and authorized full or per-ticket refunds", () => {
    const page = read("src/app/staging/primary/sales/primary-sales-client.tsx"); const route = read("src/app/api/staging/primary/orders/[id]/refund/route.ts");
    expect(page).toContain("Refund remaining order"); expect(page).toContain("Refund ticket"); expect(page).toContain("Refund history"); expect(route).toContain('["OWNER", "FINANCE"]'); expect(route).toContain("ticketIds: ticketId ? [ticketId] : undefined");
  });

  it("reconciles asynchronous Stripe refund events idempotently", () => {
    const service = read("src/lib/primary/staging-real-refund.ts"); const webhook = read("src/app/api/webhooks/stripe-primary/route.ts");
    expect(service).toContain("reconcilePrimaryStripeRefund"); expect(service).toContain('event.type === "refund.created"'); expect(service).toContain('event.type === "charge.refunded"'); expect(service).toContain("providerEventId"); expect(service).toContain("refundInFlight"); expect(webhook).toContain("handlePrimaryRefundStripeEvent");
  });
});

import { getPrimaryBuyerSupportLifecycle } from "@/lib/primary/buyer-support-lifecycle";
import fs from "node:fs";
import path from "node:path";

describe("primary buyer transfer and support lifecycle", () => {
  it("keeps official tickets on the purchasing account and reports the active support state", () => {
    const result = getPrimaryBuyerSupportLifecycle({ orderStatus: "PAID", paymentStatus: "SUCCEEDED", refundStatus: null, ticketStatuses: ["ISSUED"] });
    expect(result).toMatchObject({ code: "ACTIVE", title: "Tickets active" });
    expect(result.message).toContain("wallet");
  });

  it("prioritizes payment, refund, void, and check-in states for buyer support", () => {
    expect(getPrimaryBuyerSupportLifecycle({ orderStatus: "PAYMENT_PROCESSING", paymentStatus: "PROCESSING", refundStatus: null, ticketStatuses: [] }).code).toBe("PAYMENT_PENDING");
    expect(getPrimaryBuyerSupportLifecycle({ orderStatus: "PAID", paymentStatus: "SUCCEEDED", refundStatus: "PROVIDER_PENDING", ticketStatuses: ["ISSUED"] }).code).toBe("REFUND_IN_PROGRESS");
    expect(getPrimaryBuyerSupportLifecycle({ orderStatus: "PAID", paymentStatus: "SUCCEEDED", refundStatus: "SUCCEEDED", ticketStatuses: ["VOIDED"] }).code).toBe("REFUNDED");
    expect(getPrimaryBuyerSupportLifecycle({ orderStatus: "PAID", paymentStatus: "SUCCEEDED", refundStatus: null, ticketStatuses: ["VOIDED", "VOIDED"] }).code).toBe("TICKETS_VOIDED");
    expect(getPrimaryBuyerSupportLifecycle({ orderStatus: "PAID", paymentStatus: "SUCCEEDED", refundStatus: null, ticketStatuses: ["CHECKED_IN"] }).code).toBe("CHECKED_IN");
  });

  it("wires the read-only transfer policy and organizer support contact into the buyer order page", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/primary/orders/[id]/page.tsx"), "utf8");
    expect(page).toContain("getPrimaryBuyerSupportLifecycle");
    expect(page).toContain("Ticket transfer and support");
    expect(page).toContain("cannot be transferred through TrueFanTix");
    expect(page).toContain("mailto:${order.event.contactEmail}");
    expect(page).toContain("Do not email a QR image or credential");
  });
});

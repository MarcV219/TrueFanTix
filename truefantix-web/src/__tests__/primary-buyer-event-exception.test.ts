import fs from "node:fs";
import path from "node:path";
import { canShowPrimaryManualRefund, getPrimaryBuyerEventException } from "@/lib/primary/buyer-event-exception";

describe("primary buyer event exception lifecycle", () => {
  it("projects only the existing cancellation states and blocks manual refunds for unresolved active exceptions", () => {
    expect(getPrimaryBuyerEventException(null)).toBeNull();
    expect(getPrimaryBuyerEventException("POSTPONED")).toBeNull();
    expect(getPrimaryBuyerEventException("REQUESTED")).toMatchObject({ code: "CANCELLATION_REQUESTED", blocksManualRefund: false });
    expect(getPrimaryBuyerEventException("ACTIVE")).toMatchObject({ code: "CANCELLATION_ACTIVE", blocksManualRefund: true });
    expect(getPrimaryBuyerEventException("REFUNDING")).toMatchObject({ code: "CANCELLATION_REFUNDING", blocksManualRefund: true });
    expect(getPrimaryBuyerEventException("RECONCILIATION_REQUIRED")).toMatchObject({ code: "CANCELLATION_RECONCILIATION_REQUIRED", blocksManualRefund: true });
    expect(getPrimaryBuyerEventException("RESOLVED")).toMatchObject({ code: "CANCELLATION_RESOLVED", blocksManualRefund: false });
  });

  it.each(["ACTIVE", "REFUNDING", "RECONCILIATION_REQUIRED"])("hides the manual refund control for %s", (status) => {
    expect(canShowPrimaryManualRefund({
      orderStatus: "PAID",
      paymentStatus: "SUCCEEDED",
      ticketStatuses: ["ISSUED"],
      exception: getPrimaryBuyerEventException(status),
    })).toBe(false);
  });

  it("allows only eligible paid orders when a modeled cancellation does not block refunds", () => {
    expect(canShowPrimaryManualRefund({
      orderStatus: "PAID",
      paymentStatus: "SUCCEEDED",
      ticketStatuses: ["ISSUED"],
      exception: getPrimaryBuyerEventException("REQUESTED"),
    })).toBe(true);
    expect(canShowPrimaryManualRefund({
      orderStatus: "PAID",
      paymentStatus: "SUCCEEDED",
      ticketStatuses: ["VOIDED"],
      exception: getPrimaryBuyerEventException("RESOLVED"),
    })).toBe(false);
  });

  it("documents postponement and reschedule as an unsupported domain gap", () => {
    const projection = fs.readFileSync(path.join(process.cwd(), "src/lib/primary/buyer-event-exception.ts"), "utf8");
    expect(getPrimaryBuyerEventException("POSTPONED")).toBeNull();
    expect(getPrimaryBuyerEventException("RESCHEDULED")).toBeNull();
    expect(projection).toContain("postponement or reschedule workflow must be modeled in the Primary domain");
  });

  it("wires the latest owned-event cancellation into the buyer order without adding a mutation path", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/primary/orders/[id]/page.tsx"), "utf8");
    expect(page).toContain("getPrimaryBuyerEventException");
    expect(page).toContain("canShowPrimaryManualRefund");
    expect(page).toContain("cancellations: { orderBy: { createdAt: \"desc\" }, take: 1 }");
    expect(page).toContain("Event exception");
    expect(page).not.toContain("/api/primary/events/");
  });
});

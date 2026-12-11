import fs from "node:fs";
import path from "node:path";
import { getPrimaryBuyerEventException } from "@/lib/primary/buyer-event-exception";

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

  it("wires the latest owned-event cancellation into the buyer order without adding a mutation path", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/primary/orders/[id]/page.tsx"), "utf8");
    expect(page).toContain("getPrimaryBuyerEventException");
    expect(page).toContain("cancellations: { orderBy: { createdAt: \"desc\" }, take: 1 }");
    expect(page).toContain("Event exception");
    expect(page).toContain("!eventException?.blocksManualRefund");
    expect(page).not.toContain("/api/primary/events/");
  });
});

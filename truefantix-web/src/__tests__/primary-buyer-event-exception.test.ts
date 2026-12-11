import fs from "node:fs";
import path from "node:path";
import { canShowPrimaryManualRefund, getPrimaryBuyerEventException } from "@/lib/primary/buyer-event-exception";

describe("primary buyer event exception lifecycle", () => {
  it("projects only the existing cancellation states and blocks manual refunds for unresolved active exceptions", () => {
    expect(getPrimaryBuyerEventException(null)).toBeNull();
    expect(getPrimaryBuyerEventException("POSTPONED")).toBeNull();
    expect(getPrimaryBuyerEventException("REQUESTED")).toMatchObject({ code: "CANCELLATION_REQUESTED", blocksAdmission: false, blocksManualRefund: false });
    expect(getPrimaryBuyerEventException("ACTIVE")).toMatchObject({ code: "CANCELLATION_ACTIVE", blocksAdmission: true, blocksManualRefund: true });
    expect(getPrimaryBuyerEventException("REFUNDING")).toMatchObject({ code: "CANCELLATION_REFUNDING", blocksAdmission: true, blocksManualRefund: true });
    expect(getPrimaryBuyerEventException("RECONCILIATION_REQUIRED")).toMatchObject({ code: "CANCELLATION_RECONCILIATION_REQUIRED", blocksAdmission: true, blocksManualRefund: true });
    expect(getPrimaryBuyerEventException("RESOLVED")).toMatchObject({ code: "CANCELLATION_RESOLVED", blocksAdmission: false, blocksManualRefund: false });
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
    expect(page).toContain("eventException?.blocksAdmission");
    expect(page).toContain('ticket.status === "VOIDED" || eventException?.blocksAdmission');
    expect(page).toContain("cancellations: { orderBy: { createdAt: \"desc\" }, take: 1 }");
    expect(page).toContain("Event exception");
    expect(page).not.toContain("/api/primary/events/");
  });

  it("does not render a QR or revocation claim while admission is temporarily blocked", () => {
    const card = fs.readFileSync(path.join(process.cwd(), "src/app/primary/orders/[id]/ticket-display-card.tsx"), "utf8");
    expect(card).toContain("!admissionBlocked && status !== \"VOIDED\" && !!qr");
    expect(card).toContain("ADMISSION TEMPORARILY UNAVAILABLE");
    expect(card).toContain("TICKET REVOKED");
  });

  it("suppresses every signed credential before reconstructing it for an admission-blocking exception", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/primary/orders/[id]/page.tsx"), "utf8");
    const exceptionProjection = page.indexOf("const eventException = getPrimaryBuyerEventException");
    const ticketProjection = page.indexOf("const tickets = await Promise.all");
    const credentialGuard = page.indexOf('if (!ticket.credential || ticket.status === "VOIDED" || eventException?.blocksAdmission) return { ticket, qr: null };');
    const reconstruction = page.indexOf("admission.reconstructToken(ticket.credential)");
    expect(exceptionProjection).toBeGreaterThanOrEqual(0);
    expect(ticketProjection).toBeGreaterThan(exceptionProjection);
    expect(credentialGuard).toBeGreaterThan(ticketProjection);
    expect(reconstruction).toBeGreaterThan(credentialGuard);
    expect(page.match(/admission\.reconstructToken\(ticket\.credential\)/g)).toHaveLength(1);
  });
});

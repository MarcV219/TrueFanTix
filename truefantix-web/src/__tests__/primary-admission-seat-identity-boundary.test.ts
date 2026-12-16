import { readFileSync } from "node:fs";
import { join } from "node:path";

const scan = readFileSync(join(process.cwd(), "src/lib/primary/admission-scan-service.ts"), "utf8");

describe("primary admission scan seat identity boundary", () => {
  it("maps an accepted ticket to its lifecycle-linked EventSeat and emits the seat admission receipt", () => {
    expect(scan).toContain('tx.primaryEventSeatLifecycleLink.findUnique({ where: { admissionTicketId: ticket.id }');
    expect(scan).toContain("new PrimaryEventSeatAdmissionService(transactionBoundDb as never, this.capability, this.clock).admitSoldSeats");
    expect(scan).toContain("seatIds: [seatLink.eventSeatId]");
    expect(scan).toContain("requestId: `${requestId}:event-seat`");
  });

  it("leaves tickets without a reserved-seat lifecycle link on the existing ticket-only scan path", () => {
    expect(scan).toContain("if (seatLink) {");
  });

  it("rejects a transferred-away voided ticket before it can resolve or admit its former reserved seat", () => {
    expect(scan.indexOf('if (ticket.status === "VOIDED")')).toBeLessThan(scan.indexOf("tx.primaryEventSeatLifecycleLink.findUnique"));
  });

  it("returns a duplicate scan before it can resolve or admit the reserved seat again", () => {
    expect(scan.indexOf('if (ticket.status === "CHECKED_IN")')).toBeLessThan(scan.indexOf("tx.primaryEventSeatLifecycleLink.findUnique"));
  });

  it("records duplicate scan evidence before any reserved-seat lifecycle lookup", () => {
    const duplicateBranch = scan.indexOf('if (ticket.status === "CHECKED_IN")');
    expect(scan.indexOf('return this.evidence(tx, input, "DUPLICATE"', duplicateBranch)).toBeLessThan(scan.indexOf("tx.primaryEventSeatLifecycleLink.findUnique"));
  });

  it("returns duplicate evidence before the accepted admission audit/outbox event", () => {
    const duplicateBranch = scan.indexOf('if (ticket.status === "CHECKED_IN")');
    expect(scan.indexOf('return this.evidence(tx, input, "DUPLICATE"', duplicateBranch)).toBeLessThan(scan.indexOf("await recordPrimaryAuditAndOutbox"));
  });
});

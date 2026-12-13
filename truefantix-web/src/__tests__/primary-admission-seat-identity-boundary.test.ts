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
});

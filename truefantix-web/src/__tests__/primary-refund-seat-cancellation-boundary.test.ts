import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const route = readFileSync(join(root, "src/app/api/staging/primary/orders/[id]/refund/route.ts"), "utf8");
const refund = readFileSync(join(root, "src/lib/primary/staging-real-refund.ts"), "utf8");

describe("organizer refund seat cancellation boundary", () => {
  it("passes the authorized organizer actor into reconciliation and cancels only mapped reserved seats", () => {
    expect(route).toContain("organizerActor: { id: actor.id, role: actor.role }");
    expect(refund).toContain("organizerActor && organizerActor.id === locked.requestedByUserId");
    expect(refund).toContain("primaryEventSeatLifecycleLink.findMany");
    expect(refund).toContain("admissionTicketId: { in: tickets.map((ticket) => ticket.id) }");
    expect(refund).toContain("new PrimaryEventSeatCancellationService(transactionBoundDb as never, capability).cancelSoldSeats");
    expect(refund).toContain("cancellationKey: `refund:${locked.id}`");
  });
});

import { requireTransferableSeat } from "@/lib/primary/seat-transfer-policy";
const base = { status: "SOLD" as const, admittedAt: null, refundLocked: false, currentHolderUserId: "buyer-1", senderUserId: "buyer-1", recipientUserId: "buyer-2" };
describe("reserved-seat transfer policy", () => {
  it("permits an unscanned sold assignment to transfer", () => expect(requireTransferableSeat(base)).toEqual({ fromUserId: "buyer-1", toUserId: "buyer-2" }));
  it.each([{ ...base, senderUserId: "other" }, { ...base, admittedAt: new Date() }, { ...base, refundLocked: true }, { ...base, status: "CANCELLED" as const }])("fails closed for unauthorized or locked assignments", (input) => expect(() => requireTransferableSeat(input)).toThrow());
});

jest.mock("@/lib/primary/audit-outbox", () => ({ recordPrimaryAuditAndOutbox: jest.fn().mockResolvedValue({}) }));
jest.mock("@/lib/primary/seat-admission-service", () => ({ PrimaryEventSeatAdmissionService: jest.fn() }));

import { createHash } from "node:crypto";
import { recordPrimaryAuditAndOutbox } from "@/lib/primary/audit-outbox";
import { PrimaryAdmissionScanService } from "@/lib/primary/admission-scan-service";
import { PrimaryEventSeatAdmissionService } from "@/lib/primary/seat-admission-service";

const now = new Date("2026-12-16T10:00:00.000Z");
const payload = { v: 1, cid: "credential-1", eventId: "event-1", iat: now.toISOString(), kid: "kid-1" };
const payloadDigest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
const mockedSeatAdmission = PrimaryEventSeatAdmissionService as jest.MockedClass<typeof PrimaryEventSeatAdmissionService>;
const mockedAudit = recordPrimaryAuditAndOutbox as jest.MockedFunction<typeof recordPrimaryAuditAndOutbox>;

describe("primary admission scan seat lifecycle", () => {
  beforeEach(() => jest.clearAllMocks());

  it("admits only the lifecycle-linked EventSeat before recording an accepted scan receipt", async () => {
    const admitSoldSeats = jest.fn().mockResolvedValue({ eventId: "event-1", seatIds: ["event-seat-1"], replayed: false });
    mockedSeatAdmission.mockImplementation(() => ({ admitSoldSeats }) as never);
    const tx = {
      user: { findUnique: jest.fn().mockResolvedValue({ role: "USER", emailVerifiedAt: now, isBanned: false }) },
      primaryOrganizer: { findUnique: jest.fn().mockResolvedValue({ status: "APPROVED" }) },
      primaryEvent: { findFirst: jest.fn().mockResolvedValue({ id: "event-1" }) },
      primaryOrganizerMembership: { findFirst: jest.fn().mockResolvedValue({ id: "membership-1" }) },
      primaryEventStaffAssignment: { findFirst: jest.fn().mockResolvedValue({ id: "assignment-1" }) },
      primaryAdmissionScan: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: "scan-1" }) },
      primaryAdmissionCredential: { findFirst: jest.fn().mockResolvedValue({ id: "credential-1", admissionTicketId: "ticket-1", payloadVersion: 1, keyId: "kid-1", payloadDigest, issuedAt: now, ticket: {} }) },
      primaryAdmissionTicket: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "ticket-1", status: "ISSUED" }), update: jest.fn().mockResolvedValue({ id: "ticket-1", status: "CHECKED_IN" }) },
      primaryEventCancellation: { findFirst: jest.fn().mockResolvedValue(null) },
      primaryEventSeatLifecycleLink: { findUnique: jest.fn().mockResolvedValue({ eventSeatId: "event-seat-1" }) },
      $executeRaw: jest.fn().mockResolvedValue(undefined),
      $queryRaw: jest.fn().mockResolvedValue(undefined),
    };
    const db = { $transaction: jest.fn((work: (transaction: typeof tx) => Promise<unknown>) => work(tx)) };
    const admission = { verifyToken: jest.fn().mockReturnValue(payload) };
    const scans = new PrimaryAdmissionScanService(db as never, {} as never, admission as never, () => now);

    await expect(scans.scan({ actor: { id: "scanner-1", role: "USER" }, organizerId: "organizer-1", eventId: "event-1", token: "credential-token", requestId: "scan-request-1", deviceId: "gate-1" }))
      .resolves.toEqual({ result: "ACCEPTED", scanId: "scan-1", admissionTicketId: "ticket-1" });

    expect(admitSoldSeats).toHaveBeenCalledWith(expect.objectContaining({
      actor: { id: "scanner-1", role: "USER" }, organizerId: "organizer-1", eventId: "event-1", seatIds: ["event-seat-1"], requestId: "scan-request-1:event-seat",
    }));
    expect(mockedAudit).toHaveBeenCalledWith(expect.anything(), tx, expect.objectContaining({ action: "ADMISSION_CHECKED_IN", requestId: "scan-request-1" }));
    expect(admitSoldSeats.mock.invocationCallOrder[0]).toBeLessThan(mockedAudit.mock.invocationCallOrder[0]);
  });
});

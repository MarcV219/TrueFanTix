/** @jest-environment node */

import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole } from "@/lib/primary/staging-console";
import { refundPaidPrimaryStagingOrder } from "@/lib/primary/staging-real-refund";
import { POST } from "@/app/api/staging/primary/orders/[id]/refund/route";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    primaryOrder: { findUnique: jest.fn() },
    primaryOrganizerMembership: { findFirst: jest.fn() },
  },
}));
jest.mock("@/lib/security/csrf", () => ({ enforceOriginAndCsrf: jest.fn() }));
jest.mock("@/lib/primary/staging-console", () => ({
  STAGING_ORGANIZER_EMAIL: "organizer@primary-staging.example.invalid",
  requirePrimaryStagingActor: jest.fn(),
  requirePrimaryStagingConsole: jest.fn(),
}));
jest.mock("@/lib/primary/staging-real-refund", () => ({ refundPaidPrimaryStagingOrder: jest.fn() }));

const mockedCsrf = enforceOriginAndCsrf as jest.MockedFunction<typeof enforceOriginAndCsrf>;
const mockedActor = requirePrimaryStagingActor as jest.MockedFunction<typeof requirePrimaryStagingActor>;
const mockedConsole = requirePrimaryStagingConsole as jest.MockedFunction<typeof requirePrimaryStagingConsole>;
const findOrder = prisma.primaryOrder.findUnique as jest.Mock;
const findMembership = prisma.primaryOrganizerMembership.findFirst as jest.Mock;
const refundOrder = refundPaidPrimaryStagingOrder as jest.MockedFunction<typeof refundPaidPrimaryStagingOrder>;

const actor = {
  id: "organizer-user",
  email: "organizer@primary-staging.example.invalid",
  firstName: "Staging",
  lastName: "Organizer",
  role: "USER" as const,
};
const context = { params: Promise.resolve({ id: "foreign-order" }) };

function request() {
  return new Request("http://localhost/api/staging/primary/orders/foreign-order/refund", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticketId: "foreign-seat-ticket" }),
  });
}

describe("primary staging reserved-seat cancellation boundary", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCsrf.mockResolvedValue({ ok: true });
    mockedConsole.mockReturnValue({ environmentId: "isolated-preview" } as never);
    mockedActor.mockResolvedValue(actor as never);
    findOrder.mockResolvedValue({ organizerId: "foreign-organizer" });
    findMembership.mockResolvedValue(null);
  });

  it("rejects a cross-organizer order before invoking refund-backed seat cancellation", async () => {
    const response = await POST(request(), context);

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "REFUND_ROLE_REQUIRED" });
    expect(findOrder).toHaveBeenCalledWith({ where: { id: "foreign-order" }, select: { organizerId: true } });
    expect(findMembership).toHaveBeenCalledWith({
      where: {
        organizerId: "foreign-organizer",
        userId: "organizer-user",
        status: "ACTIVE",
        role: { in: ["OWNER", "FINANCE"] },
      },
    });
    expect(refundOrder).not.toHaveBeenCalled();
  });
});

/** @jest-environment node */

import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryAdmissionService, requirePrimaryAdmissionTestConfig } from "@/lib/primary/admission-service";
import { PrimaryAdmissionScanService } from "@/lib/primary/admission-scan-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole } from "@/lib/primary/staging-console";
import { POST } from "@/app/api/staging/primary/scans/route";

jest.mock("@/lib/prisma", () => ({
  prisma: { primaryOrganizerMembership: { findFirst: jest.fn() } },
}));
jest.mock("@/lib/security/csrf", () => ({ enforceOriginAndCsrf: jest.fn() }));
jest.mock("@/lib/primary/staging-console", () => ({
  STAGING_ORGANIZER_EMAIL: "organizer@primary-staging.example.invalid",
  requirePrimaryStagingActor: jest.fn(),
  requirePrimaryStagingConsole: jest.fn(),
}));
jest.mock("@/lib/primary/admission-service", () => ({
  PrimaryAdmissionService: jest.fn(),
  requirePrimaryAdmissionTestConfig: jest.fn(),
}));
jest.mock("@/lib/primary/admission-scan-service", () => ({ PrimaryAdmissionScanService: jest.fn() }));

const mockedCsrf = enforceOriginAndCsrf as jest.MockedFunction<typeof enforceOriginAndCsrf>;
const mockedActor = requirePrimaryStagingActor as jest.MockedFunction<typeof requirePrimaryStagingActor>;
const mockedConsole = requirePrimaryStagingConsole as jest.MockedFunction<typeof requirePrimaryStagingConsole>;
const mockedAdmission = PrimaryAdmissionService as jest.MockedClass<typeof PrimaryAdmissionService>;
const mockedScans = PrimaryAdmissionScanService as jest.MockedClass<typeof PrimaryAdmissionScanService>;
const findMembership = prisma.primaryOrganizerMembership.findFirst as jest.Mock;

const actor = {
  id: "organizer-user",
  email: "organizer@primary-staging.example.invalid",
  firstName: "Staging",
  lastName: "Organizer",
  role: "USER" as const,
};

function request(eventId = "foreign-event") {
  return new Request("http://localhost/api/staging/primary/scans", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ eventId, token: "signed-admission-token" }),
  });
}

describe("primary staging scan organizer scope boundary", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCsrf.mockResolvedValue({ ok: true });
    mockedConsole.mockReturnValue({ environmentId: "isolated-preview" } as never);
    mockedActor.mockResolvedValue(actor as never);
    findMembership.mockResolvedValue(null);
  });

  it("rejects a cross-organizer event before constructing admission or scan services", async () => {
    const response = await POST(request());

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "SCANNER_SCOPE_REQUIRED" });
    expect(findMembership).toHaveBeenCalledWith({
      where: {
        userId: "organizer-user",
        status: "ACTIVE",
        role: { in: ["OWNER", "EVENT_MANAGER", "BOX_OFFICE", "SCANNER"] },
        organizer: { events: { some: { id: "foreign-event" } } },
      },
    });
    expect(requirePrimaryAdmissionTestConfig).not.toHaveBeenCalled();
    expect(mockedAdmission).not.toHaveBeenCalled();
    expect(mockedScans).not.toHaveBeenCalled();
  });
});

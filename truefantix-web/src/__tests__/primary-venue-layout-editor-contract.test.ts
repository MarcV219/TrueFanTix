/** @jest-environment node */

import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryAccessError } from "@/lib/primary/authorization";
import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole } from "@/lib/primary/staging-console";
import { normalizeVenueLayoutImport, PrimaryVenueLayoutService } from "@/lib/primary/venue-layout-service";
import { POST } from "@/app/api/staging/primary/layouts/route";

jest.mock("@/lib/prisma", () => ({ prisma: {} }));

jest.mock("@/lib/security/csrf", () => ({
  enforceOriginAndCsrf: jest.fn(),
}));

jest.mock("@/lib/primary/staging-console", () => ({
  ...jest.requireActual("@/lib/primary/staging-console"),
  requirePrimaryStagingActor: jest.fn(),
  requirePrimaryStagingConsole: jest.fn(),
}));

jest.mock("@/lib/primary/venue-layout-service", () => ({
  ...jest.requireActual("@/lib/primary/venue-layout-service"),
  PrimaryVenueLayoutService: jest.fn(),
}));

const mockedCsrf = enforceOriginAndCsrf as jest.MockedFunction<typeof enforceOriginAndCsrf>;
const mockedActor = requirePrimaryStagingActor as jest.MockedFunction<typeof requirePrimaryStagingActor>;
const mockedConsole = requirePrimaryStagingConsole as jest.MockedFunction<typeof requirePrimaryStagingConsole>;
const mockedVenueLayoutService = PrimaryVenueLayoutService as jest.MockedClass<typeof PrimaryVenueLayoutService>;

const actor = {
  id: "organizer-user",
  email: "organizer@primary-staging.example.invalid",
  firstName: "Staging",
  lastName: "Organizer",
  role: "USER" as const,
  emailVerifiedAt: new Date(),
  phoneVerifiedAt: new Date(),
  isBanned: false,
};

const smallVenue = {
  name: "Small Hall",
  sections: [{
    code: "ORCH",
    name: "Orchestra",
    kind: "RESERVED_SEATING" as const,
    rows: [{ code: "A", seats: [{ code: "1" }] }],
  }],
};

function draftRequest() {
  return new Request("http://localhost/api/staging/primary/layouts", {
    method: "POST",
    headers: { "content-type": "application/json", "x-csrf-token": "valid-token" },
    body: JSON.stringify({ organizerId: "organizer-1", layout: smallVenue }),
  });
}

describe("small-venue layout editor contract", () => {
  const mockCreateDraft = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockedConsole.mockReturnValue({ environmentId: "isolated-preview" } as never);
    mockedCsrf.mockResolvedValue({ ok: true });
    mockedActor.mockResolvedValue(actor);
    mockCreateDraft.mockResolvedValue({ id: "layout-1", organizerId: "organizer-1" });
    mockedVenueLayoutService.mockImplementation(() => ({ createDraft: mockCreateDraft }) as never);
  });

  it("rejects malformed section, row, and seat dimensions", () => {
    expect(() => normalizeVenueLayoutImport({
      name: "Too many sections",
      sections: Array.from({ length: 25 }, (_, index) => ({
        code: `S${index}`,
        name: `Section ${index}`,
        kind: "GENERAL_ADMISSION" as const,
        gaZone: { code: `GA${index}`, name: `Zone ${index}`, capacity: 1 },
      })),
    })).toThrow(new PrimaryDomainError("INVALID_LAYOUT_SECTIONS"));
    expect(() => normalizeVenueLayoutImport({
      name: "Too many rows",
      sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: Array.from({ length: 101 }, (_, index) => ({ code: `R${index}`, seats: [{ code: "1" }] })) }],
    })).toThrow(new PrimaryDomainError("TOO_MANY_ROWS"));
    expect(() => normalizeVenueLayoutImport({
      name: "Too many seats",
      sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: Array.from({ length: 201 }, (_, index) => ({ code: `${index}` })) }] }],
    })).toThrow(new PrimaryDomainError("INVALID_ROW_SEATS"));
  });

  it("rejects duplicate IDs and incompatible reserved-seat or GA-zone references", () => {
    expect(() => normalizeVenueLayoutImport({
      name: "Duplicate sections",
      sections: [
        { code: "ORCH", name: "One", kind: "GENERAL_ADMISSION", gaZone: { code: "GA1", name: "One", capacity: 1 } },
        { code: "orch", name: "Two", kind: "GENERAL_ADMISSION", gaZone: { code: "GA2", name: "Two", capacity: 1 } },
      ],
    })).toThrow(new PrimaryDomainError("DUPLICATE_SECTION_CODE"));
    expect(() => normalizeVenueLayoutImport({
      name: "Reserved with GA",
      sections: [{ code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }] }], gaZone: { code: "GA", name: "Not allowed", capacity: 1 } }],
    })).toThrow(new PrimaryDomainError("INVALID_RESERVED_SECTION"));
    expect(() => normalizeVenueLayoutImport({
      name: "GA with seats",
      sections: [{ code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", rows: [{ code: "A", seats: [{ code: "1" }] }], gaZone: { code: "GA", name: "Lawn", capacity: 50 } }],
    })).toThrow(new PrimaryDomainError("INVALID_GA_SECTION"));
  });

  it("gives equivalent editor imports the same canonical hash", () => {
    const ordered = normalizeVenueLayoutImport({ name: "Small Hall", sections: [
      { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "Lawn", capacity: 50 } },
      { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "1" }, { code: "2" }, { code: "10" }] }] },
    ] });
    const reordered = normalizeVenueLayoutImport({ name: "Small Hall", sections: [
      { code: "ORCH", name: "Orchestra", kind: "RESERVED_SEATING", rows: [{ code: "A", seats: [{ code: "10" }, { code: "2" }, { code: "1" }] }] },
      { code: "LAWN", name: "Lawn", kind: "GENERAL_ADMISSION", gaZone: { code: "GA", name: "Lawn", capacity: 50 } },
    ] });

    expect(reordered).toEqual(ordered);
    expect(reordered.configurationHash).toBe(ordered.configurationHash);
  });

  it("returns the route's organizer-scoped refusal without persisting a foreign draft", async () => {
    mockedActor.mockResolvedValue({ ...actor, id: "foreign-user" });
    mockCreateDraft.mockRejectedValue(new PrimaryAccessError("NOT_FOUND", 404));

    const response = await POST(draftRequest());

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ ok: false, error: "NOT_FOUND" });
    expect(mockCreateDraft).toHaveBeenCalledWith(expect.objectContaining({
      organizerId: "organizer-1",
      actor: { id: "foreign-user", role: "USER" },
    }));
  });

  it("accepts an authorized organizer editor request with its scoped layout", async () => {
    const response = await POST(draftRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true, result: { id: "layout-1", organizerId: "organizer-1" } });
    expect(mockedVenueLayoutService).toHaveBeenCalledWith(prisma, { environmentId: "isolated-preview" });
    expect(mockCreateDraft).toHaveBeenCalledWith(expect.objectContaining({
      organizerId: "organizer-1",
      actor: { id: "organizer-user", role: "USER" },
      layout: smallVenue,
    }));
  });
});

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryAccessError } from "@/lib/primary/authorization";
import { PrimaryDomainError } from "@/lib/primary/organizer-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole, PrimaryStagingConsoleUnavailableError } from "@/lib/primary/staging-console";
import { PrimaryVenueLayoutService, type VenueLayoutImport } from "@/lib/primary/venue-layout-service";
import { PrimaryEventLayoutService } from "@/lib/primary/event-layout-service";

const noStore = <T extends NextResponse>(response: T) => { response.headers.set("Cache-Control", "private, no-store"); return response; };
const error = (status: number, code: string) => noStore(NextResponse.json({ ok: false, error: code }, { status }));
const nonBlankString = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

export async function POST(req: Request) {
  try {
    const capability = requirePrimaryStagingConsole();
    const csrf = await enforceOriginAndCsrf(req); if (!csrf.ok) return noStore(csrf.res);
    const actor = await requirePrimaryStagingActor(); if (!actor) return error(401, "NOT_AUTHENTICATED");
    const body = await req.json().catch(() => null) as { organizerId?: unknown; layout?: unknown } | null;
    if (!body || !nonBlankString(body.organizerId) || !body.layout || typeof body.layout !== "object" || Array.isArray(body.layout) || Object.keys(body).some((key) => key !== "organizerId" && key !== "layout")) return error(400, "INVALID_REQUEST");
    const result = await new PrimaryVenueLayoutService(prisma, capability).createDraft({ actor: { id: actor.id, role: actor.role }, organizerId: body.organizerId, requestId: `staging-layout:${randomUUID()}`, layout: body.layout as VenueLayoutImport });
    return noStore(NextResponse.json({ ok: true, result }));
  } catch (cause) {
    if (cause instanceof PrimaryStagingConsoleUnavailableError) return error(404, "NOT_FOUND");
    if (cause instanceof PrimaryAccessError) return error(cause.status, cause.code);
    if (cause instanceof PrimaryDomainError) return error(409, cause.code);
    return error(500, "STAGING_LAYOUT_FAILED");
  }
}

export async function GET() {
  try {
    requirePrimaryStagingConsole(); const actor = await requirePrimaryStagingActor(); if (!actor) return error(401, "NOT_AUTHENTICATED");
    const layouts = await prisma.primaryVenueLayout.findMany({ where: { organizer: { memberships: { some: { userId: actor.id, status: "ACTIVE" } } } }, orderBy: [{ createdAt: "desc" }], take: 30, select: { id: true, organizerId: true, name: true, version: true, status: true, configurationHash: true, configurationJson: true, createdAt: true, sections: { orderBy: { sortOrder: "asc" }, select: { code: true, name: true, kind: true, rows: { orderBy: { sortOrder: "asc" }, select: { code: true, label: true, seats: { orderBy: { sortOrder: "asc" }, select: { code: true, label: true, accessibility: true, companionAllowed: true, isAisle: true, obstructedView: true } } } }, gaZones: { select: { code: true, name: true, capacity: true, accessibility: true } } } } } });
    return noStore(NextResponse.json({ ok: true, layouts }));
  } catch (cause) { if (cause instanceof PrimaryStagingConsoleUnavailableError) return error(404, "NOT_FOUND"); return error(500, "STAGING_LAYOUT_FAILED"); }
}

export async function PATCH(req: Request) {
  try {
    const capability = requirePrimaryStagingConsole();
    const csrf = await enforceOriginAndCsrf(req); if (!csrf.ok) return noStore(csrf.res);
    const actor = await requirePrimaryStagingActor(); if (!actor) return error(401, "NOT_AUTHENTICATED");
    const body = await req.json().catch(() => null) as { action?: unknown; organizerId?: unknown; layoutId?: unknown; eventId?: unknown } | null;
    if (!body || typeof body.action !== "string" || !nonBlankString(body.organizerId) || !nonBlankString(body.layoutId)
      || (body.eventId !== undefined && !nonBlankString(body.eventId))
      || Object.keys(body).some((key) => !["action", "organizerId", "layoutId", "eventId"].includes(key))) return error(400, "INVALID_REQUEST");
    const requestId = `staging-layout:${randomUUID()}`;
    if (body.action === "publish" && body.eventId === undefined) {
      const result = await new PrimaryVenueLayoutService(prisma, capability).publishDraft({ actor: { id: actor.id, role: actor.role }, organizerId: body.organizerId, layoutId: body.layoutId, requestId });
      return noStore(NextResponse.json({ ok: true, result }));
    }
    if (body.action === "bind" && nonBlankString(body.eventId)) {
      const result = await new PrimaryEventLayoutService(prisma, capability).bindAndMaterialize({ actor: { id: actor.id, role: actor.role }, organizerId: body.organizerId, eventId: body.eventId, venueLayoutId: body.layoutId, requestId });
      return noStore(NextResponse.json({ ok: true, result }));
    }
    return error(400, "INVALID_REQUEST");
  } catch (cause) {
    if (cause instanceof PrimaryStagingConsoleUnavailableError) return error(404, "NOT_FOUND");
    if (cause instanceof PrimaryAccessError) return error(cause.status, cause.code);
    if (cause instanceof PrimaryDomainError) return error(409, cause.code);
    return error(500, "STAGING_LAYOUT_FAILED");
  }
}

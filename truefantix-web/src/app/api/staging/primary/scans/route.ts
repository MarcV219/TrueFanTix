export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryAdmissionService, requirePrimaryAdmissionTestConfig } from "@/lib/primary/admission-service";
import { PrimaryAdmissionScanService } from "@/lib/primary/admission-scan-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole, STAGING_ORGANIZER_EMAIL } from "@/lib/primary/staging-console";

async function gate() {
  const capability = requirePrimaryStagingConsole();
  const actor = await requirePrimaryStagingActor();
  if (!actor || actor.email !== STAGING_ORGANIZER_EMAIL) return null;
  return { capability, actor };
}

export async function GET() {
  const access = await gate();
  if (!access) return NextResponse.json({ ok: false, error: "ORGANIZER_SESSION_REQUIRED" }, { status: 401 });
  const memberships = await prisma.primaryOrganizerMembership.findMany({ where: { userId: access.actor.id, status: "ACTIVE", role: { in: ["OWNER", "EVENT_MANAGER", "BOX_OFFICE", "SCANNER"] } }, select: { id: true, organizerId: true } });
  const events = await prisma.primaryEvent.findMany({ where: { organizerId: { in: memberships.map((item) => item.organizerId) }, status: "APPROVED" }, include: { organizer: { select: { displayName: true } }, assignments: { where: { membershipId: { in: memberships.map((item) => item.id) }, status: "ACTIVE" }, select: { id: true } }, orders: { select: { _count: { select: { admissionTickets: true } } } }, _count: { select: { admissionScans: true } } }, orderBy: { startsAtLocal: "asc" } });
  const scans = await prisma.primaryAdmissionScan.findMany({ where: { operatorUserId: access.actor.id }, include: { event: { select: { title: true } } }, orderBy: { scannedAt: "desc" }, take: 30 });
  return NextResponse.json({ ok: true, events: events.map((event) => ({ id: event.id, organizerId: event.organizerId, title: event.title, venueName: event.venueName, startsAt: event.startsAtLocal, timezone: event.timezone, organizerName: event.organizer.displayName, enabled: event.assignments.length > 0, issued: event.orders.reduce((sum, order) => sum + order._count.admissionTickets, 0), scans: event._count.admissionScans })), history: scans.map((scan) => ({ id: scan.id, eventTitle: scan.event.title, result: scan.result, scannedAt: scan.scannedAt, admissionTicketId: scan.admissionTicketId })) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request) {
  const csrf = await enforceOriginAndCsrf(req); if (!csrf.ok) return csrf.res;
  const access = await gate();
  if (!access) return NextResponse.json({ ok: false, error: "ORGANIZER_SESSION_REQUIRED" }, { status: 401 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
  const membership = await prisma.primaryOrganizerMembership.findFirst({ where: { userId: access.actor.id, status: "ACTIVE", role: { in: ["OWNER", "EVENT_MANAGER", "BOX_OFFICE", "SCANNER"] }, organizer: { events: { some: { id: eventId } } } } });
  if (!membership) return NextResponse.json({ ok: false, error: "SCANNER_SCOPE_REQUIRED" }, { status: 403 });
  if (body.action === "enable") {
    await prisma.primaryEventStaffAssignment.upsert({ where: { eventId_membershipId: { eventId, membershipId: membership.id } }, create: { eventId, organizerId: membership.organizerId, membershipId: membership.id, assignedByUserId: access.actor.id }, update: { status: "ACTIVE", revokedAt: null, revokedByUserId: null, revocationReason: null, assignedByUserId: access.actor.id, assignedAt: new Date() } });
    return NextResponse.json({ ok: true, enabled: true });
  }
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token || token.length > 4096) return NextResponse.json({ ok: false, error: "INVALID_CREDENTIAL" }, { status: 400 });
  const admission = new PrimaryAdmissionService(prisma, access.capability, requirePrimaryAdmissionTestConfig(access.capability));
  const scanner = new PrimaryAdmissionScanService(prisma, access.capability, admission);
  const result = await scanner.scan({ actor: { id: access.actor.id, role: access.actor.role }, organizerId: membership.organizerId, eventId, token, requestId: `staging-gate:${randomUUID()}`, deviceId: "staging-mobile-web" });
  return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "private, no-store" } });
}

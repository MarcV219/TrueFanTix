export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { randomUUID } from "node:crypto";
import type { PrimaryMembershipRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enforceOriginAndCsrf } from "@/lib/security/csrf";
import { PrimaryOrganizerService } from "@/lib/primary/organizer-service";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole, STAGING_ORGANIZER_EMAIL } from "@/lib/primary/staging-console";

const roles: PrimaryMembershipRole[] = ["OWNER", "FINANCE", "EVENT_MANAGER", "BOX_OFFICE", "SCANNER", "READ_ONLY"];
const noStore = <T extends NextResponse>(response: T) => { response.headers.set("Cache-Control", "private, no-store"); return response; };

async function access() {
  const capability = requirePrimaryStagingConsole();
  const actor = await requirePrimaryStagingActor();
  if (!actor || actor.email !== STAGING_ORGANIZER_EMAIL) return null;
  return { capability, actor };
}

function pepper() {
  const value = process.env.PRIMARY_INVITATION_PEPPER ?? process.env.SESSION_SECRET ?? "";
  if (value.length < 32) throw new Error("STAGING_INVITATION_PEPPER_REQUIRED");
  return value;
}

export async function GET() {
  const current = await access();
  if (!current) return noStore(NextResponse.json({ ok: false, error: "ORGANIZER_SESSION_REQUIRED" }, { status: 401 }));
  const memberships = await prisma.primaryOrganizerMembership.findMany({
    where: { userId: current.actor.id, status: "ACTIVE" },
    include: { organizer: { include: {
      memberships: { include: { user: { select: { email: true, firstName: true, lastName: true } }, eventAssignments: { include: { event: { select: { title: true } } } } }, orderBy: { createdAt: "asc" } },
      invitations: { where: { acceptedAt: null, revokedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, emailNormalized: true, role: true, expiresAt: true, createdAt: true } },
      events: { include: { ticketTypes: true, orders: { include: { buyer: { select: { email: true, firstName: true, lastName: true } }, admissionTickets: { include: { scans: { orderBy: { scannedAt: "desc" }, take: 1 } } }, refunds: true } }, assignments: { include: { membership: { include: { user: { select: { email: true } } } } } } }, orderBy: { startsAtLocal: "asc" } },
      auditEvents: { orderBy: { createdAt: "desc" }, take: 50, select: { id: true, action: true, targetType: true, reason: true, createdAt: true } },
      outboxMessages: { orderBy: { createdAt: "desc" }, take: 50, select: { id: true, topic: true, status: true, attempts: true, availableAt: true, processingAt: true, deliveredAt: true, createdAt: true } },
    } } },
  });
  return noStore(NextResponse.json({ ok: true, organizers: memberships.map((entry) => ({ role: entry.role, organizer: entry.organizer })) }));
}

export async function POST(req: Request) {
  const csrf = await enforceOriginAndCsrf(req); if (!csrf.ok) return noStore(csrf.res);
  const current = await access();
  if (!current) return noStore(NextResponse.json({ ok: false, error: "ORGANIZER_SESSION_REQUIRED" }, { status: 401 }));
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "";
  const organizerId = typeof body.organizerId === "string" ? body.organizerId : "";
  const service = new PrimaryOrganizerService(prisma, current.capability, pepper());
  const base = { actor: { id: current.actor.id, role: current.actor.role }, organizerId, requestId: `staging-operations:${randomUUID()}` };
  try {
    if (action === "invite") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const role = typeof body.role === "string" && roles.includes(body.role as PrimaryMembershipRole) ? body.role as PrimaryMembershipRole : null;
      if (!email.endsWith(".example.invalid") || !role) throw new Error("STAGING_SYNTHETIC_INVITEE_REQUIRED");
      const result = await service.invite({ ...base, email, role, expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000) });
      // The one-time token belongs in the delivery channel, never in organizer-facing JSON.
      return noStore(NextResponse.json({ ok: true, invitationId: result.invitation.id }));
    }
    if (action === "membership") {
      const membershipId = typeof body.membershipId === "string" ? body.membershipId : "";
      const role = typeof body.role === "string" && roles.includes(body.role as PrimaryMembershipRole) ? body.role as PrimaryMembershipRole : undefined;
      const revoke = body.revoke === true;
      await service.changeMembership({ ...base, membershipId, role, revoke, reason: "Isolated staging organizer operations update." });
      return noStore(NextResponse.json({ ok: true }));
    }
    if (action === "assign") {
      const eventId = typeof body.eventId === "string" ? body.eventId : "";
      const membershipId = typeof body.membershipId === "string" ? body.membershipId : "";
      await service.assignEvent({ ...base, eventId, membershipId });
      return noStore(NextResponse.json({ ok: true }));
    }
    if (action === "revokeAssignment") {
      const eventId = typeof body.eventId === "string" ? body.eventId : "";
      const assignmentId = typeof body.assignmentId === "string" ? body.assignmentId : "";
      await service.revokeEventAssignment({ ...base, eventId, assignmentId, reason: "Isolated staging assignment revocation." });
      return noStore(NextResponse.json({ ok: true }));
    }
    return noStore(NextResponse.json({ ok: false, error: "UNKNOWN_ACTION" }, { status: 400 }));
  } catch (error) {
    return noStore(NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "OPERATIONS_ACTION_FAILED" }, { status: 409 }));
  }
}

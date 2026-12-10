export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  PrimaryStagingConsoleUnavailableError,
  requirePrimaryStagingActor,
  requirePrimaryStagingConsole,
  STAGING_BUYER_EMAIL,
} from "@/lib/primary/staging-console";

function json(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function GET() {
  try {
    requirePrimaryStagingConsole();
    const actor = await requirePrimaryStagingActor();
    if (!actor || actor.email !== STAGING_BUYER_EMAIL) {
      return json({ ok: false, error: "BUYER_SESSION_REQUIRED" }, { status: 401 });
    }

    const events = await prisma.primaryEvent.findMany({
      where: {
        status: "APPROVED",
        organizer: { status: "APPROVED" },
        ticketTypes: { some: { status: "ACTIVE" } },
        startsAtLocal: { gt: new Date() },
        NOT: [
          { title: { startsWith: "Synthetic Refund Console /" } },
          { title: { startsWith: "Synthetic Buyer Journey /" } },
        ],
      },
      include: {
        organizer: { select: { displayName: true } },
        ticketTypes: { where: { status: "ACTIVE" }, orderBy: { basePriceMinor: "asc" } },
        reservations: {
          where: { OR: [{ status: "PAYMENT_COMMITTED" }, { status: "HELD", expiresAt: { gt: new Date() } }] },
          select: { ticketTypeId: true, quantity: true },
        },
      },
      orderBy: [
        { startsAtLocal: "asc" },
        { approvedAt: "desc" },
        { submittedAt: "desc" },
        { updatedAt: "desc" },
        { createdAt: "desc" },
      ],
      take: 100,
    });

    // This preserved QA fixture was recreated without a revision link. Its
    // approved "Updated" copy is the canonical buyer-facing record.
    const orderedEvents = [...events].sort((left, right) => {
      const canonical = (event: (typeof events)[number]) => Number(
        event.title === "Synthetic Toronto Concert"
        && event.venueName === "Synthetic Hall Updated",
      );
      return canonical(right) - canonical(left);
    });

    const seen = new Set<string>();
    const catalog = orderedEvents.filter((event) => {
      // A staging event may have an older approved copy after the organizer
      // recreates it to test an edit. Treat those copies as one public event;
      // the ordering above keeps the canonical approved record.
      const key = [event.title, event.startsAtLocal.toISOString(), event.organizer.displayName, event.venueCity, event.venueRegion]
        .map((value) => value.trim().toLowerCase())
        .join("|");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map((event) => ({
      id: event.id,
      title: event.title,
      category: event.category,
      organizerName: event.organizer.displayName,
      startsAt: event.startsAtLocal.toISOString(),
      timezone: event.timezone,
      venueName: event.venueName,
      venueCity: event.venueCity,
      venueRegion: event.venueRegion,
      minimumPriceMinor: event.ticketTypes[0].basePriceMinor,
      currency: event.ticketTypes[0].currency.toUpperCase(),
      availableQuantity: event.ticketTypes.reduce((total, ticketType) => {
        const reserved = event.reservations
          .filter((reservation) => reservation.ticketTypeId === ticketType.id)
          .reduce((sum, reservation) => sum + reservation.quantity, 0);
        return total + Math.max(0, ticketType.allocatedQuantity - reserved);
      }, 0),
    }));

    return json({ ok: true, actor, events: catalog });
  } catch (error) {
    if (error instanceof PrimaryStagingConsoleUnavailableError) {
      return json({ ok: false, error: "NOT_FOUND" }, { status: 404 });
    }
    throw error;
  }
}

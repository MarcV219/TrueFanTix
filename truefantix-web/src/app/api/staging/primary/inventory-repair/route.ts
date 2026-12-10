export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { requirePrimaryStagingConsole } from "@/lib/primary/staging-console";

const EVENT_TITLE = "Synthetic Toronto Concert";

function matches(left: string | null, right: string) {
  const supplied = Buffer.from(left ?? "");
  const expected = Buffer.from(right);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function GET(req: Request) {
  try {
    requirePrimaryStagingConsole();
    const token = process.env.PRIMARY_STAGING_CONSOLE_ACCESS_TOKEN?.trim() ?? "";
    if (process.env.VERCEL_ENV !== "preview" || token.length < 32 || !matches(req.headers.get("x-staging-repair-token"), token)) {
      return NextResponse.json({ ok: false }, { status: 404 });
    }

    const event = await prisma.primaryEvent.findFirst({
      where: { title: EVENT_TITLE },
      select: {
        id: true,
        totalCapacity: true,
        reservations: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            quantity: true,
            status: true,
            expiresAt: true,
            paymentCommittedAt: true,
            reconciliationAfter: true,
            createdAt: true,
            order: {
              select: {
                id: true,
                status: true,
                paymentAttempt: { select: { status: true, providerIntentId: true, terminalAt: true } },
                _count: { select: { admissionTickets: true } },
              },
            },
          },
        },
      },
    });
    if (!event) return NextResponse.json({ ok: false, code: "EVENT_NOT_FOUND" }, { status: 404 });

    const stripeKey = process.env.PRIMARY_STRIPE_SECRET_KEY?.trim() ?? "";
    const stripe = stripeKey.startsWith("sk_test_") ? new Stripe(stripeKey) : null;
    const reservations = await Promise.all(event.reservations.map(async (reservation) => {
      const intentId = reservation.order?.paymentAttempt?.providerIntentId;
      let providerStatus: string | null = null;
      if (stripe && intentId) {
        try {
          providerStatus = (await stripe.paymentIntents.retrieve(intentId)).status;
        } catch {
          providerStatus = "NOT_FOUND";
        }
      }
      return {
        ...reservation,
        order: reservation.order ? {
          id: reservation.order.id,
          status: reservation.order.status,
          ticketCount: reservation.order._count.admissionTickets,
          payment: reservation.order.paymentAttempt ? {
            status: reservation.order.paymentAttempt.status,
            terminalAt: reservation.order.paymentAttempt.terminalAt,
            providerStatus,
          } : null,
        } : null,
      };
    }));

    return NextResponse.json({ ok: true, event: { id: event.id, totalCapacity: event.totalCapacity }, reservations });
  } catch (error) {
    return NextResponse.json({ ok: false, code: error instanceof Error ? error.message : "UNKNOWN" }, { status: 400 });
  }
}

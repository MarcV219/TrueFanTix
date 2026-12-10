import { notFound } from "next/navigation";
import { requirePrimaryStagingActor, requirePrimaryStagingConsole, STAGING_ORGANIZER_EMAIL } from "@/lib/primary/staging-console";
import { PrimaryScannerClient } from "./primary-scanner-client";

export const dynamic = "force-dynamic";

export default async function PrimaryScannerPage() {
  try { requirePrimaryStagingConsole(); } catch { notFound(); }
  const actor = await requirePrimaryStagingActor(); if (!actor || actor.email !== STAGING_ORGANIZER_EMAIL) notFound();
  return <PrimaryScannerClient />;
}

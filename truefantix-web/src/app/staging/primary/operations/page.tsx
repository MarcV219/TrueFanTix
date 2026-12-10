import { notFound } from "next/navigation";
import { getPrimaryStagingConsoleGate } from "@/lib/primary/staging-console";
import { PrimaryOperationsClient } from "./primary-operations-client";

export const dynamic = "force-dynamic";

export default function PrimaryOperationsPage() {
  if (!getPrimaryStagingConsoleGate().ready) notFound();
  return <PrimaryOperationsClient />;
}

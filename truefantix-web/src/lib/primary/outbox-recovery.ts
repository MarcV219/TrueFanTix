export type PrimaryOutboxRecoverySummary = {
  label: string;
  detail: string;
  needsReview: boolean;
};

/**
 * Provides an operator-safe delivery state without exposing outbox payloads or
 * raw provider errors. It is descriptive only: it never retries or changes a
 * delivery record.
 */
export function summarizePrimaryOutboxRecovery(input: {
  status: string;
  attempts: number;
  availableAt: string | Date;
  processingAt?: string | Date | null;
  deliveredAt?: string | Date | null;
}): PrimaryOutboxRecoverySummary {
  if (input.status === "DELIVERED") return { label: "Delivered", detail: "Delivery completion is recorded.", needsReview: false };
  if (input.status === "PROCESSING") return { label: "Processing", detail: "A delivery worker owns this message. Do not replay it manually.", needsReview: false };
  if (input.status === "PENDING" && input.attempts > 0) return { label: "Retry scheduled", detail: `Delivery has ${input.attempts} recorded attempt${input.attempts === 1 ? "" : "s"}; wait for the scheduled retry before investigation.`, needsReview: false };
  if (input.status === "PENDING") return { label: "Queued", detail: "Awaiting its first delivery attempt.", needsReview: false };
  return { label: "Manual recovery review required", detail: "Delivery is not confirmed. Preserve the audit trail and reconcile provider evidence before any retry decision.", needsReview: true };
}

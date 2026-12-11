export type PrimaryBuyerEventException = {
  code: "CANCELLATION_REQUESTED" | "CANCELLATION_ACTIVE" | "CANCELLATION_REFUNDING" | "CANCELLATION_RECONCILIATION_REQUIRED" | "CANCELLATION_RESOLVED";
  title: string;
  message: string;
  blocksAdmission: boolean;
  blocksManualRefund: boolean;
};

/**
 * Evaluates whether the existing buyer refund control can be displayed.
 *
 * This guard only evaluates the modeled cancellation lifecycle. A
 * postponement or reschedule workflow must be modeled in the Primary domain
 * before it can define buyer refund behavior.
 */
export function canShowPrimaryManualRefund(input: {
  orderStatus: string;
  paymentStatus: string | null | undefined;
  ticketStatuses: readonly string[];
  exception: PrimaryBuyerEventException | null;
}): boolean {
  return input.orderStatus === "PAID"
    && input.paymentStatus === "SUCCEEDED"
    && input.ticketStatuses.some((status) => status === "ISSUED")
    && !input.exception?.blocksManualRefund;
}

/**
 * Buyer-facing, read-only projection of the existing Primary cancellation
 * lifecycle. Postponement and reschedule are deliberately absent because the
 * Primary domain does not model either exception yet.
 */
export function getPrimaryBuyerEventException(status: string | null | undefined): PrimaryBuyerEventException | null {
  switch (status) {
    case "REQUESTED":
      return {
        code: "CANCELLATION_REQUESTED",
        title: "Cancellation review requested",
        message: "The organizer has requested a cancellation review. Your current ticket and refund statuses remain the source of truth while the review is pending.",
        blocksAdmission: false,
        blocksManualRefund: false,
      };
    case "ACTIVE":
      return {
        code: "CANCELLATION_ACTIVE",
        title: "Event cancellation active",
        message: "Entry is unavailable while the cancellation is active. The organizer is preparing the recorded cancellation outcome.",
        blocksAdmission: true,
        blocksManualRefund: true,
      };
    case "REFUNDING":
      return {
        code: "CANCELLATION_REFUNDING",
        title: "Cancellation refund processing",
        message: "Cancellation refunds are being processed. Do not rely on the ticket for entry while this exception is unresolved.",
        blocksAdmission: true,
        blocksManualRefund: true,
      };
    case "RECONCILIATION_REQUIRED":
      return {
        code: "CANCELLATION_RECONCILIATION_REQUIRED",
        title: "Cancellation needs reconciliation",
        message: "The recorded cancellation outcome needs organizer reconciliation. Contact the organizer with the order reference for support.",
        blocksAdmission: true,
        blocksManualRefund: true,
      };
    case "RESOLVED":
      return {
        code: "CANCELLATION_RESOLVED",
        title: "Cancellation resolved",
        message: "The cancellation workflow is resolved. Review the latest refund and ticket status on this order for the recorded outcome.",
        blocksAdmission: false,
        blocksManualRefund: false,
      };
    default:
      return null;
  }
}

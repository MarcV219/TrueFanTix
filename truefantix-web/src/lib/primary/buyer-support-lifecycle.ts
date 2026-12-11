export type PrimaryBuyerSupportLifecycle = {
  code: "PAYMENT_PENDING" | "REFUND_IN_PROGRESS" | "REFUNDED" | "TICKETS_VOIDED" | "CHECKED_IN" | "ACTIVE";
  title: string;
  message: string;
};

type Input = {
  orderStatus: string;
  paymentStatus: string | null | undefined;
  refundStatus: string | null | undefined;
  ticketStatuses: readonly string[];
};

/**
 * Keep the buyer's support path read-only and explicit: official Primary
 * admission credentials stay with the purchasing account and are never
 * converted into a secondary-market transfer workflow.
 */
export function getPrimaryBuyerSupportLifecycle(input: Input): PrimaryBuyerSupportLifecycle {
  if (input.orderStatus !== "PAID" || input.paymentStatus !== "SUCCEEDED") {
    return {
      code: "PAYMENT_PENDING",
      title: "Payment still processing",
      message: "Wait for the payment status to complete before relying on this order. If it remains unresolved, contact the organizer with the order reference.",
    };
  }

  if (input.refundStatus === "REQUESTED" || input.refundStatus === "PROVIDER_PENDING" || input.refundStatus === "RECONCILIATION_REQUIRED") {
    return {
      code: "REFUND_IN_PROGRESS",
      title: "Refund review in progress",
      message: "A refund is being processed or reconciled. Keep the order reference and contact the organizer if its status does not change.",
    };
  }

  if (input.refundStatus === "SUCCEEDED") {
    return {
      code: "REFUNDED",
      title: "Refund completed",
      message: "The refund is recorded for this order. Any related official admission credential is not valid for entry.",
    };
  }

  if (input.ticketStatuses.length > 0 && input.ticketStatuses.every((status) => status === "VOIDED")) {
    return {
      code: "TICKETS_VOIDED",
      title: "Tickets voided",
      message: "These official tickets are no longer valid for entry. Contact the organizer with the order reference if you need help understanding the recorded outcome.",
    };
  }

  if (input.ticketStatuses.length > 0 && input.ticketStatuses.every((status) => status === "CHECKED_IN")) {
    return {
      code: "CHECKED_IN",
      title: "Tickets checked in",
      message: "All tickets on this order have been checked in. Contact the organizer with the order reference for any post-event support question.",
    };
  }

  return {
    code: "ACTIVE",
    title: "Tickets active",
    message: "Your official tickets remain available in this wallet until they are checked in or voided.",
  };
}

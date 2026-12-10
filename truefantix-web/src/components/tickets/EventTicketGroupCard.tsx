"use client";

import React from "react";
import Link from "next/link";

import { formatMoney } from "@/lib/ticketsView";
import type { TicketCardView } from "@/lib/ticketsView";

const DEFAULT_IMAGE = "/default.jpg";

function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return count === 1 ? singular : pluralForm;
}

function sectionLabel(ticket: TicketCardView) {
  return ticket.section?.trim() || (ticket.row?.toLowerCase().includes("general admission") ? "General Admission" : "Section not specified");
}

function priceSummary(tickets: TicketCardView[]) {
  const byCurrency = new Map<string, number[]>();
  for (const ticket of tickets) {
    const prices = byCurrency.get(ticket.currency) ?? [];
    prices.push(ticket.price);
    byCurrency.set(ticket.currency, prices);
  }

  return Array.from(byCurrency, ([currency, prices]) => {
    const low = Math.min(...prices);
    const high = Math.max(...prices);
    return low === high
      ? `From ${formatMoney(low, currency)} ${currency}`
      : `${formatMoney(low, currency)}–${formatMoney(high, currency)} ${currency}`;
  }).join(" • ");
}

export default function EventTicketGroupCard<T extends TicketCardView>({
  tickets,
  officialOffer,
  selectedTicketIds = [],
  onToggleTicket,
  onViewTicket,
  reasons = [],
}: {
  tickets: T[];
  officialOffer?: {
    id: string;
    organizerName: string;
    availableQuantity: number;
    minimumPriceMinor: number;
    currency: string;
  };
  selectedTicketIds?: string[];
  onToggleTicket?: (ticket: T) => void;
  onViewTicket?: () => void;
  reasons?: string[];
}) {
  const [expanded, setExpanded] = React.useState(false);
  const lead = tickets[0];
  if (!lead) return null;
  const resaleTickets = tickets.filter((ticket) => !ticket.id.startsWith("primary:"));

  const venueLocation = [lead.venueAddress, lead.city, lead.province, lead.country].filter(Boolean).join(", ");
  const sectionCounts = Array.from(
    resaleTickets.reduce((counts, ticket) => {
      const section = sectionLabel(ticket);
      counts.set(section, (counts.get(section) ?? 0) + 1);
      return counts;
    }, new Map<string, number>())
  ).sort((a, b) => b[1] - a[1]);
  const selectedCount = resaleTickets.filter((ticket) => selectedTicketIds.includes(ticket.id)).length;
  const totalAvailable = resaleTickets.length + (officialOffer?.availableQuantity ?? 0);
  const resaleCurrencies = new Set(resaleTickets.map((ticket) => ticket.currency));
  const combinedPriceSummary = officialOffer
    ? resaleCurrencies.size === 0 || (resaleCurrencies.size === 1 && resaleCurrencies.has(officialOffer.currency))
      ? `From ${formatMoney(Math.min(officialOffer.minimumPriceMinor / 100, ...resaleTickets.map((ticket) => ticket.price)), officialOffer.currency)} ${officialOffer.currency}`
      : `Official from ${formatMoney(officialOffer.minimumPriceMinor / 100, officialOffer.currency)} ${officialOffer.currency} • Resale ${priceSummary(resaleTickets)}`
    : priceSummary(resaleTickets);
  const image = String(lead.dynamicImage || lead.image || lead.placeholderImage || DEFAULT_IMAGE);
  const imageSrc = image.startsWith("http://") || image.startsWith("https://") ? image : `${image}?v=2`;

  return (
    <article className="relative flex h-full flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-lg transition hover:shadow-xl dark:border-gray-700 dark:bg-gray-800">
      {lead.isSoldOut ? (
        <div className="absolute z-10 w-full border-b border-amber-700 bg-amber-500 px-3 py-2 text-center text-sm font-extrabold tracking-wide text-white shadow-sm">
          Box office sold out <span aria-hidden="true">•</span> Resale tickets available
        </div>
      ) : null}

      <div className="relative">
        <img
          src={imageSrc}
          alt={lead.title}
          className="h-48 w-full object-cover"
          onError={(event) => {
            (event.target as HTMLImageElement).src = lead.placeholderImage || DEFAULT_IMAGE;
          }}
        />
        <span className="absolute right-2 top-2 rounded bg-gray-800 px-2 py-1 text-xs font-semibold text-white">
          {lead.eventTypeLabel}
        </span>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="min-h-[7.5rem]">
          <h3 className="text-lg font-bold text-gray-900 dark:text-white">{lead.title}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-300">{lead.date}</p>
          <p className="text-sm text-gray-500">{lead.venue}</p>
          {venueLocation ? <p className="text-xs text-gray-500">{venueLocation}</p> : null}
        </div>

        <div className="mb-4 min-h-[8.5rem] rounded-lg bg-blue-50 p-3 ring-1 ring-blue-100 dark:bg-blue-950/40 dark:ring-blue-900">
          <p className="font-extrabold text-[#064a93] dark:text-blue-300">
            {totalAvailable} {plural(totalAvailable, "ticket")} available
          </p>
          <p className="mt-1 text-sm font-bold text-gray-900 dark:text-white">
            {combinedPriceSummary}
          </p>
          <div className="mt-2 flex flex-wrap gap-2 text-xs font-bold">
            {officialOffer ? <span className="rounded-full bg-blue-700 px-2.5 py-1 text-white">Official tickets</span> : null}
            {resaleTickets.length ? <span className="rounded-full bg-slate-200 px-2.5 py-1 text-slate-800 dark:bg-slate-700 dark:text-white">Fan resale</span> : null}
          </div>
          <div className="mt-2 space-y-1 text-sm text-gray-700 dark:text-gray-300">
            {sectionCounts.slice(0, 3).map(([section, count]) => (
              <p key={section}>
                {section}: {count} {plural(count, "ticket")}
              </p>
            ))}
            {sectionCounts.length > 3 ? <p>+ {sectionCounts.length - 3} more sections</p> : null}
          </div>
        </div>

        <div className="mt-auto">
          {reasons.length ? (
            <div className="mb-3 flex min-h-7 flex-wrap gap-2">
              {Array.from(new Set(reasons)).slice(0, 2).map((reason) => (
                <span
                  key={reason}
                  className={
                    reason === "Below face value"
                      ? "rounded-full bg-emerald-600 px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide text-white shadow-sm ring-2 ring-emerald-200 dark:bg-emerald-500 dark:ring-emerald-800"
                      : "rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-[#064a93] ring-1 ring-blue-100 dark:bg-white/10 dark:text-white dark:ring-white/15"
                  }
                >
                  {reason === "Below face value" ? "↓ Below face value" : reason}
                </span>
              ))}
            </div>
          ) : null}

        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="w-full rounded-lg bg-[#064a93] px-4 py-2.5 font-bold text-white transition hover:bg-blue-900"
          aria-expanded={expanded}
        >
          {expanded ? "Hide tickets" : `View Tickets (${totalAvailable})`}
        </button>

        {selectedCount ? (
          <p className="mt-2 text-center text-sm font-bold text-[#064a93] dark:text-blue-300">
            {selectedCount} selected from this event
          </p>
        ) : null}

        {expanded ? (
          <div className="mt-4 space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700">
            <p className="text-sm font-bold text-gray-900 dark:text-white">Ticket options</p>
            {officialOffer ? (
              <div className="rounded-lg border border-blue-300 bg-blue-50 p-3 dark:border-blue-800 dark:bg-blue-950/40">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-gray-900 dark:text-white">Official ticket</p>
                    <p className="text-xs text-gray-600 dark:text-gray-300">Sold by {officialOffer.organizerName} · {officialOffer.availableQuantity} available</p>
                  </div>
                  <p className="shrink-0 font-extrabold text-gray-900 dark:text-white">From {formatMoney(officialOffer.minimumPriceMinor / 100, officialOffer.currency)} {officialOffer.currency}</p>
                </div>
                <Link href={`/primary/events/${encodeURIComponent(officialOffer.id)}`} className="mt-3 block w-full rounded-md bg-[#064a93] px-3 py-2 text-center text-sm font-bold text-white hover:bg-blue-900">
                  View official tickets
                </Link>
              </div>
            ) : null}
            {resaleTickets.length ? <p className="text-sm font-bold text-gray-900 dark:text-white">Fan resale · lowest price first</p> : null}
            {resaleTickets.map((ticket) => {
              const selected = selectedTicketIds.includes(ticket.id);
              const seatDetails = [
                ticket.section ? `Section ${ticket.section}` : null,
                ticket.row ? `Row ${ticket.row}` : null,
                ticket.seat ? `Seat ${ticket.seat}` : null,
              ].filter(Boolean).join(" • ") || "Seat details not specified";

              return (
                <div key={ticket.id} className={`rounded-lg border p-3 ${selected ? "border-blue-600 bg-blue-50 dark:bg-blue-950/40" : "border-gray-200 dark:border-gray-700"}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-gray-900 dark:text-white">{seatDetails}</p>
                      <p className="text-xs text-gray-500">{ticket.priceTag}</p>
                      <p className="mt-1 text-xs font-medium text-gray-600 dark:text-gray-300">
                        Seller: {ticket.sellerName}
                      </p>
                    </div>
                    <p className="shrink-0 font-extrabold text-gray-900 dark:text-white">
                      {formatMoney(ticket.price, ticket.currency)} {ticket.currency}
                    </p>
                  </div>
                  <div className="mt-3 flex gap-2">
                    {onToggleTicket ? (
                      <button
                        type="button"
                        onClick={() => onToggleTicket(ticket)}
                        className={`flex-1 rounded-md border px-3 py-2 text-sm font-bold transition ${
                          selected
                            ? "border-[#064a93] bg-[#064a93] text-white"
                            : "border-gray-300 text-gray-900 hover:bg-gray-50 dark:border-gray-600 dark:text-white dark:hover:bg-gray-700"
                        }`}
                      >
                        {selected ? "Selected" : "Select"}
                      </button>
                    ) : null}
                    <Link
                      href={`/tickets/${ticket.id}`}
                      onClick={onViewTicket}
                      className="flex-1 rounded-md border border-[#064a93] px-3 py-2 text-center text-sm font-bold text-[#064a93] hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40"
                    >
                      View details
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
        </div>
      </div>
    </article>
  );
}

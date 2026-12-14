"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

type Selection = { layoutSnapshotId: string; seatIds: string[] };
type BestAvailableSelection = { layoutSnapshotId: string; quantity: number };
type ContextValue = { selection: Selection | null; bestAvailableSelection: BestAvailableSelection | null; setSeatIds: (seatIds: string[]) => void; setBestAvailableQuantity: (quantity: number | null) => void };
const BuyerSeatSelectionContext = createContext<ContextValue | null>(null);

export function BuyerSeatSelectionProvider({ layoutSnapshotId, children }: { layoutSnapshotId: string | null; children: ReactNode }) {
  const [seatIds, setSeatIds] = useState<string[]>([]);
  const [bestAvailableQuantity, setBestAvailableQuantity] = useState<number | null>(null);
  const value = useMemo<ContextValue>(() => ({
    selection: layoutSnapshotId && seatIds.length ? { layoutSnapshotId, seatIds } : null,
    bestAvailableSelection: layoutSnapshotId && bestAvailableQuantity ? { layoutSnapshotId, quantity: bestAvailableQuantity } : null,
    setSeatIds: (nextSeatIds) => { setSeatIds(nextSeatIds); if (nextSeatIds.length) setBestAvailableQuantity(null); },
    setBestAvailableQuantity: (quantity) => { setBestAvailableQuantity(quantity && Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null); if (quantity) setSeatIds([]); },
  }), [bestAvailableQuantity, layoutSnapshotId, seatIds]);
  return <BuyerSeatSelectionContext.Provider value={value}>{children}</BuyerSeatSelectionContext.Provider>;
}

export function useBuyerSeatSelection() {
  return useContext(BuyerSeatSelectionContext);
}

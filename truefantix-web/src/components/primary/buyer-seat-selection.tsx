"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

type Selection = { layoutSnapshotId: string; seatIds: string[] };
type ContextValue = { selection: Selection | null; setSeatIds: (seatIds: string[]) => void };
const BuyerSeatSelectionContext = createContext<ContextValue | null>(null);

export function BuyerSeatSelectionProvider({ layoutSnapshotId, children }: { layoutSnapshotId: string | null; children: ReactNode }) {
  const [seatIds, setSeatIds] = useState<string[]>([]);
  const value = useMemo<ContextValue>(() => ({
    selection: layoutSnapshotId && seatIds.length ? { layoutSnapshotId, seatIds } : null,
    setSeatIds,
  }), [layoutSnapshotId, seatIds]);
  return <BuyerSeatSelectionContext.Provider value={value}>{children}</BuyerSeatSelectionContext.Provider>;
}

export function useBuyerSeatSelection() {
  return useContext(BuyerSeatSelectionContext);
}

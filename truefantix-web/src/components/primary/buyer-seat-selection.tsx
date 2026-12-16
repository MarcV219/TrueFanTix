"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type Selection = { layoutSnapshotId: string; seatIds: string[] };
type BestAvailableSelection = { layoutSnapshotId: string; quantity: number };
type ContextValue = { selection: Selection | null; bestAvailableSelection: BestAvailableSelection | null; setSeatIds: (seatIds: string[]) => void; setBestAvailableQuantity: (quantity: number | null) => void; clearSeatSelection: () => void };
const BuyerSeatSelectionContext = createContext<ContextValue | null>(null);

export function BuyerSeatSelectionProvider({ layoutSnapshotId, children }: { layoutSnapshotId: string | null; children: ReactNode }) {
  const [seatIds, setSeatIds] = useState<string[]>([]);
  const [bestAvailableQuantity, setBestAvailableQuantity] = useState<number | null>(null);
  const [selectionLayoutSnapshotId, setSelectionLayoutSnapshotId] = useState<string | null>(null);
  const previousLayoutSnapshotId = useRef(layoutSnapshotId);
  useEffect(() => {
    if (previousLayoutSnapshotId.current === layoutSnapshotId) return;
    setSeatIds([]);
    setBestAvailableQuantity(null);
    setSelectionLayoutSnapshotId(null);
    previousLayoutSnapshotId.current = layoutSnapshotId;
  }, [layoutSnapshotId]);
  const value = useMemo<ContextValue>(() => ({
    selection: layoutSnapshotId && selectionLayoutSnapshotId === layoutSnapshotId && seatIds.length ? { layoutSnapshotId, seatIds } : null,
    bestAvailableSelection: layoutSnapshotId && selectionLayoutSnapshotId === layoutSnapshotId && bestAvailableQuantity ? { layoutSnapshotId, quantity: bestAvailableQuantity } : null,
    setSeatIds: (nextSeatIds) => {
      const normalizedSeatIds = [...new Set(nextSeatIds.map((seatId) => seatId.trim()).filter(Boolean))];
      setSeatIds(normalizedSeatIds);
      setSelectionLayoutSnapshotId(layoutSnapshotId);
      if (normalizedSeatIds.length) setBestAvailableQuantity(null);
    },
    setBestAvailableQuantity: (quantity) => {
      const normalizedQuantity = quantity !== null && Number.isSafeInteger(quantity) && quantity > 0 ? quantity : null;
      setBestAvailableQuantity(normalizedQuantity);
      if (normalizedQuantity) {
        setSelectionLayoutSnapshotId(layoutSnapshotId);
        setSeatIds([]);
      }
    },
    clearSeatSelection: () => { setSeatIds([]); setBestAvailableQuantity(null); setSelectionLayoutSnapshotId(null); },
  }), [bestAvailableQuantity, layoutSnapshotId, seatIds, selectionLayoutSnapshotId]);
  return <BuyerSeatSelectionContext.Provider value={value}>{children}</BuyerSeatSelectionContext.Provider>;
}

export function useBuyerSeatSelection() {
  return useContext(BuyerSeatSelectionContext);
}

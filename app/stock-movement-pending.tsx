"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { OperatorAction } from "./operator-actions";

type StockAction = Extract<OperatorAction, { kind: "receive" | "waste" | "batch_waste" }>;
export type PendingStockMovement = { action: StockAction; label: string };

const ActorContext = createContext<string | null>(null);
export function StockActorProvider({ actorId, children }: { actorId: string; children: ReactNode }) {
  return <ActorContext.Provider value={actorId}>{children}</ActorContext.Provider>;
}
export const useStockActor = () => useContext(ActorContext);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function stockStoragePrefix(actorId: string, locationId: string) {
  return `kawansela:stock:v1:${actorId}:${locationId}:`;
}

export function readPendingStock(prefix: string, locationId: string): PendingStockMovement | null {
  // Use a separate key per intent so two tabs cannot overwrite each other's request.
  const storage = window.localStorage;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const value = JSON.parse(storage.getItem(key) ?? "null") as PendingStockMovement | null;
    const action = value?.action;
    if (!action || typeof value.label !== "string" || action.locationId !== locationId ||
        !uuid.test(action.requestId) || key !== prefix + action.requestId ||
        !["receive", "waste", "batch_waste"].includes(action.kind) ||
        !uuid.test(action.kind === "batch_waste" ? action.batchId : action.itemId)) {
      throw new Error("Catatan stok di perangkat ini belum bisa dibaca. Hubungi Master sebelum mencatat lagi.");
    }
    return value;
  }
  return null;
}

export function rememberStock(prefix: string, movement: PendingStockMovement) {
  window.localStorage.setItem(prefix + movement.action.requestId, JSON.stringify(movement));
}
export function forgetStock(prefix: string, requestId: string) {
  window.localStorage.removeItem(prefix + requestId);
}
export function stockMovementAction(action: OperatorAction): action is StockAction {
  return action.kind === "receive" || action.kind === "waste" || action.kind === "batch_waste";
}

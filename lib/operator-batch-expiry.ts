type BatchExpiry = { status: string; remaining_ml: number; use_by: string };

export function discardableExpired(batch: BatchExpiry, now: number) {
  return batch.remaining_ml > 0 && (batch.status === "expired" ||
    (batch.status === "open" && Date.parse(batch.use_by) <= now));
}

// The view needs one local update at the next expiry. Inventory reads have their own refresh.
export function nextBatchExpiry(batches: readonly BatchExpiry[], now: number): number | null {
  let next: number | null = null;
  for (const batch of batches) {
    if (batch.status !== "open" || batch.remaining_ml <= 0) continue;
    const time = Date.parse(batch.use_by);
    if (time > now && (next === null || time < next)) next = time;
  }
  return next;
}

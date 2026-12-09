import assert from "node:assert/strict";
import test from "node:test";
import { discardableExpired, nextBatchExpiry } from "../../lib/operator-batch-expiry.ts";

const now = Date.parse("2026-12-09T14:00:00+07:00");
const batch = (status, remaining_ml, delta) => ({
  status, remaining_ml, use_by: new Date(now + delta).toISOString(),
});

test("marks only positive, unremoved prepared stock that is expired under the server rule", () => {
  assert.ok(discardableExpired(batch("open", 75, 0), now));
  assert.ok(discardableExpired(batch("expired", 30, 1000), now));
  assert.ok(discardableExpired(batch("open", 15, -1), now));
  for (const stock of [batch("open", 1200, 1), batch("expired", 0, -1),
    batch("wasted", 900, -1), batch("consumed", 10, -1)]) {
    assert.equal(discardableExpired(stock, now), false);
  }
});

test("schedules one local update at the first upcoming open, nonempty batch expiry", () => {
  const batches = [batch("open", 0, 4), batch("expired", 16, 2), batch("open", 200, -20),
    batch("open", 60, 60000), batch("open", 300, 500), batch("open", 220, 500)];
  assert.equal(nextBatchExpiry(batches, now), now + 500);
  assert.equal(nextBatchExpiry(batches, now + 500), now + 60000);
  assert.equal(batches.filter((b) => discardableExpired(b, now + 500)).length, 4);
  assert.equal(nextBatchExpiry(batches, now + 60000), null);
  assert.equal(nextBatchExpiry([], now), null);
});

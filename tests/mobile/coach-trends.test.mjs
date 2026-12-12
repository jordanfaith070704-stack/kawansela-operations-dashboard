import assert from "node:assert/strict";
import test from "node:test";
import { salesTrends } from "../../lib/coach-trends.ts";

const day = (date, coffee, tea) => ({
  date, open: true, cups: coffee + tea,
  menus: [{ id: "c", name: "Kopi susu", cups: coffee }, { id: "t", name: "Teh", cups: tea }],
});
const data = {
  today: "2026-12-12", start: "2026-12-05", end: "2026-12-11",
  days: [day("2026-12-04", 0, 70), day("2026-12-05", 3, 2), day("2026-12-11", 4, 0), day("2026-12-12", 1, 9)],
  hours: [{ hour: 8, previous: 0, current: 6, today: 1 }, { hour: 16, previous: 70, current: 3, today: 9 }],
};

test("completed week excludes today and previous week for all three leaders", () => {
  const period = salesTrends(data, false);
  assert.equal(period.cups, 9);
  assert.deepEqual(period.topMenus.map(m => [m.name, m.cups]), [["Kopi susu", 7]]);
  assert.deepEqual(period.peakHours, [{ hour: 8, cups: 6 }]);
  assert.deepEqual(period.peakDays.map(d => d.date), ["2026-12-05"]);
});
test("today has separate menu and hour leaders and no weekday comparison", () => {
  const now = salesTrends(data, true);
  assert.equal(now.cups, 10);
  assert.equal(now.topMenus[0].name, "Teh");
  assert.deepEqual(now.peakHours, [{ hour: 16, cups: 9 }]);
  assert.deepEqual(now.peakDays, []);
});
test("equal net sales keep all joint leaders while zero sales have none", () => {
  for (const n of [0, 2]) {
    const period = salesTrends({
      ...data,
      days: [day("2026-12-05", n, 0), day("2026-12-06", 0, n)],
      hours: data.hours.map(h => ({ ...h, current: n })),
    }, false);
    for (const key of ["topMenus", "peakHours", "peakDays"]) assert.equal(period[key].length, n);
  }
});

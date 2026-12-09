import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const moduleUrl = new URL("../../lib/coach-average.ts", import.meta.url).href;
const hooks = registerHooks({
  resolve(name, context, next) {
    if (context.parentURL === moduleUrl && name === "./coach-calculator") {
      return next("./coach-calculator.ts", context);
    }
    return next(name, context);
  },
});
const { averageProjection, mixTotals } = await import(moduleUrl);
hooks.deregister();

const plan = { goal: "300000", expenses: "30000", days: "20" };
const drink = (cups, price, hpp) => ({ cups, price, hpp });

test("weights menu prices and HPP by glasses and covers monthly expenses once", () => {
  // 3 Americanos for every 1 chocolate; equal weights would overstate margin.
  const totals = mixTotals([drink(3, 8000, 3200), drink(1, 14000, 6000)]);
  assert.deepEqual(totals, { cups: 4, revenue: 38000, cogs: 15600, days: 1 });
  assert.deepEqual(averageProjection(totals, plan), {
    price: 9500,
    hpp: 3900,
    margin: 5600,
    pace: 4,
    monthly: 59,
    daily: 3,
    dailyRevenue: 28500,
    daysNeeded: 15,
  });
  assert.equal(averageProjection({ ...totals, days: 2 }, plan).daysNeeded, 30);
});

test("keeps known figures when a selected menu lacks its price or HPP", () => {
  const rows = [drink(8, 8000, 2500), drink(0, null, null)];
  assert.deepEqual(mixTotals(rows), {
    cups: 8,
    revenue: 64000,
    cogs: 20000,
    days: 1,
  });
  const missingCost = averageProjection(
    mixTotals([...rows, drink(2, 13000, null)]),
    plan,
  );
  assert.deepEqual(missingCost, {
    price: 9000,
    hpp: null,
    pace: 10,
    margin: null,
    monthly: null,
    daily: null,
    dailyRevenue: null,
    daysNeeded: null,
  });
  assert.deepEqual(mixTotals([...rows, drink(2, null, 4000)]), {
    cups: 10,
    revenue: null,
    cogs: 28000,
    days: 1,
  });
  assert.equal(
    averageProjection({ cups: 10, revenue: 80000, cogs: 0, days: 1 }, plan)
      .monthly,
    null,
  );
});

test("uses whole targets for days and revenue without over-rounding a floating-point integer", () => {
  const tinyMix = mixTotals([drink(1, 0.3, 0.2)]);
  const result = averageProjection(tinyMix, {
    goal: "0.3",
    expenses: "0",
    days: "1",
  });
  assert.equal(result.monthly, 3);
  assert.equal(result.daysNeeded, 3);
  assert.ok(Math.abs(result.dailyRevenue - 0.9) < 1e-12);
  assert.equal(
    averageProjection(tinyMix, {
      goal: "0.300000001",
      expenses: "0",
      days: "1",
    }).monthly,
    4,
  );
});

test("requires profitable margins and valid, complete target inputs", () => {
  const totals = { cups: 10, revenue: 80000, cogs: 25000, days: 2 };
  for (const changed of [
    { goal: "" },
    { goal: "-20" },
    { expenses: "" },
    { goal: "Infinity" },
  ]) {
    assert.equal(
      averageProjection(totals, { ...plan, ...changed }).monthly,
      null,
    );
  }
  for (const days of ["0", "1.5", "32"]) {
    const result = averageProjection(totals, { ...plan, days });
    assert.equal(result.monthly, 60);
    assert.equal(result.daily, null);
    assert.equal(result.dailyRevenue, null);
  }
  for (const revenue of [0, 24000, 25000]) {
    const result = averageProjection({ ...totals, revenue }, plan);
    assert.ok(result.margin <= 0);
    assert.equal(result.monthly, null);
  }
});

test("empty data, invalid quantities and arithmetic overflow do not create targets", () => {
  const zero = mixTotals([]);
  assert.deepEqual(averageProjection(zero, plan), {
    price: null,
    hpp: null,
    margin: null,
    pace: 0,
    monthly: null,
    daily: null,
    dailyRevenue: null,
    daysNeeded: null,
  });
  assert.equal(averageProjection({ ...zero, days: 0 }, plan).pace, null);
  for (const cups of [NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(mixTotals([drink(cups, 12000, 4500)]).cups, null);
  }
  assert.deepEqual(mixTotals([drink(2, Number.MAX_VALUE, NaN)]), {
    cups: 2,
    revenue: null,
    cogs: null,
    days: 1,
  });
});

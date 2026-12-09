import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
const src = readFileSync(
  new URL("../../lib/coach-calculator.ts", import.meta.url),
  "utf8",
);
const { lineCost, calculatePlan, newPlan } = await import(
  "data:text/javascript;base64," +
    Buffer.from(stripTypeScriptTypes(src)).toString("base64")
);

const milk = {
  name: "Susu",
  unit: "L",
  pack: "1",
  price: "20000",
  used: "100",
};
const cup = { name: "Cup", unit: "pcs", pack: "50", price: "36500", used: "1" };
const syrup = {
  name: "Sirup",
  unit: "kg",
  pack: "1",
  price: "50000",
  used: "15",
};

test("uses the purchase pack and serving units without intermediate rounding", () => {
  assert.equal(lineCost(milk), 2000);
  assert.equal(lineCost(cup), 730);
  assert.equal(lineCost(syrup), 750);
  assert.equal(lineCost({ ...milk, unit: "ml", pack: "1000" }), 2000);
  assert.equal(lineCost({ ...milk, used: "0.5" }), 10);
  for (const value of ["", "0", "-1", "Infinity", "NaN"])
    assert.equal(lineCost({ ...milk, pack: value }), null);
});

test("target covers monthly costs then rounds up to whole glasses and trading days", () => {
  const plan = {
    name: "Uji",
    price: "8000",
    goal: "3247387",
    days: "26",
    expenses: "500000",
    lines: [milk, cup],
  };
  assert.deepEqual(calculatePlan(plan), {
    hpp: 2730,
    margin: 5270,
    monthly: 712,
    daily: 28,
  });
  assert.equal(calculatePlan({ ...plan, expenses: "0" }).daily, 24);
  for (const change of [
    { expenses: "" },
    { days: "0" },
    { days: "32" },
    { days: "2.5" },
    { price: "2000" },
    { goal: "" },
    { lines: [] },
  ])
    assert.equal(calculatePlan({ ...plan, ...change }).daily, null);
  assert.equal(
    calculatePlan({ ...plan, lines: [cup, { ...milk, price: "" }] }).hpp,
    null,
  );
});

test("uses location recipe and packaging, preserving missing purchase costs and editable local goal", () => {
  const data = {
    city: "Singkawang",
    items: [
      { id: "m", sku: "SUSU", name: "Susu", unit: "ml", cost: 20 },
      { id: "c", sku: "CUP-12OZ", name: "Cup", unit: "pcs", cost: 500 },
      { id: "l", sku: "LID-12OZ", name: "Tutup", unit: "pcs", cost: 230 },
    ],
  };
  const menu = {
    name: "Uji",
    price: 8000,
    lines: [{ itemId: "m", used: 100 }],
  };
  const plan = newPlan(data, menu);
  assert.equal(calculatePlan(plan).hpp, 2730);
  assert.equal(plan.goal, "3247387");
  assert.equal(newPlan({ ...data, city: "Surabaya" }, menu).goal, "");
  assert.equal(
    calculatePlan(newPlan({ ...data, items: data.items.slice(0, -1) }, menu))
      .hpp,
    null,
  );
});

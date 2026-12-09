import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
const src = readFileSync(
  new URL("../../lib/coach-calculator.ts", import.meta.url),
  "utf8",
);
const { lineCost, calculatePlan, newPlan, monthlyExpenseTotal, expenseRows, targetMarginValue, hydrateTargetPlan, targetPlanInputs } =
  await import(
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

test("starts every location at the same editable goal while preserving local recipe and packaging costs", () => {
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
  assert.equal(plan.goal, "3000000");
  assert.equal(newPlan({ ...data, city: "Surabaya" }, menu).goal, "3000000");
  assert.equal(plan.targetMargin, undefined);
  assert.equal(
    calculatePlan(newPlan({ ...data, items: data.items.slice(0, -1) }, menu))
      .hpp,
    null,
  );
});

test("unresolved or absent recipe ingredients cannot produce a packaging-only HPP", () => {
  const data = { city: "", menus: [], items: [
    { id: "c", name: "Cup", sku: "CUP-12OZ", unit: "pcs", cost: 500 },
    { id: "l", name: "Lid", sku: "LID-12OZ", unit: "pcs", cost: 200 },
  ] };
  for (const lines of [[], [{ itemId: "missing", used: 15 }]]) {
    const plan = newPlan(data, { name: "Uji", id: "r", price: 8000, lines });
    assert.ok(plan.lines.some(line => !line.name && line.price === ""));
    assert.equal(calculatePlan(plan).hpp, null);
  }
});

test("target-only drafts reopen with catalogue inputs and complete saved recipes remain intact", () => {
  const menu = { id: "r", name: "Uji", price: 9000, lines: [{ itemId: "missing", used: 20 }] };
  const data = { menus: [menu], items: [], saved: [], city: "" };
  const draft = {
    recipeId: "r", name: "Uji", price: "8000", lines: [],
    targetBasis: "manual", targetMargin: "5000", goal: "4100000", expenses: "0", days: "25",
  };
  const loaded = hydrateTargetPlan(data, draft);
  assert.equal(loaded.price, "9000");
  assert.equal(loaded.lines.length, 3);
  assert.equal(calculatePlan(loaded).hpp, null);
  assert.equal(loaded.goal, "4100000");
  assert.deepEqual(JSON.parse(JSON.stringify(targetPlanInputs(loaded))), {
    goal: "4100000", days: "25", expenses: "0", targetBasis: "manual", targetMargin: "5000",
  });
  const old = { ...draft, price: "4200", lines: [cup], goal: "3247387" };
  assert.equal(hydrateTargetPlan(data, old), old);
  assert.equal(draft.lines.length, 0);
});

test("only positive whole-rupiah estimates are valid manual margins", () => {
  for (const value of [undefined, "", "0", "-4", "2.5", "2e2", "1000000000000", 7000]) {
    assert.equal(targetMarginValue(value), null);
  }
  assert.equal(targetMarginValue("1"), 1);
  assert.equal(targetMarginValue("4500"), 4500);
  assert.equal(targetMarginValue("999999999999"), 999999999999);
});

test("monthly expense items total exactly through edits, removals and the final allowed fractional rupiah", () => {
  const salary = { id: "pay", name: "Gaji", amount: "42000.1" };
  const rent = { id: "rent", name: "Sewa", amount: "0004.200000000" };
  const sum = (items) => monthlyExpenseTotal(items);
  assert.equal(sum([]), "0");
  assert.equal(sum([salary, rent]), "42004.3");
  assert.equal(sum([salary, { ...rent, amount: "5.01" }]), "42005.11");
  assert.equal(sum([salary]), "42000.1");
  assert.equal(
    sum([
      { ...salary, amount: "999999999999.999999998" },
      { ...rent, amount: "0.000000001" },
    ]),
    "999999999999.999999999",
  );
  assert.equal(
    sum([
      { ...salary, amount: "999999999999.999999999" },
      { ...rent, amount: "0.000000001" },
    ]),
    null,
  );
  assert.equal(sum([{ ...salary, amount: "0.000" }]), "0");
});

test("invalid or incomplete monthly expenses cannot become an understated total", () => {
  const row = { id: "one", name: "Sewa", amount: "1" };
  for (const field of [
    { id: "" },
    { id: "x".repeat(81) },
    { name: "a".repeat(81) },
    { amount: 500 },
    { name: "  " },
    { amount: "" },
    { amount: "1e3" },
    { amount: "-1" },
    { amount: "1.0000000001" },
    { amount: "1000000000000" },
    { amount: "1,25" },
  ]) {
    assert.equal(monthlyExpenseTotal([{ ...row, ...field }]), null);
  }
  assert.equal(monthlyExpenseTotal([row, { ...row, name: "Gaji" }]), null);
});

test("older plans display their original expense amount once and new plans start at zero", () => {
  const older = { expenses: "2000.000000001" };
  assert.deepEqual(expenseRows(older), [
    { id: "legacy", name: "Biaya sebelumnya", amount: "2000.000000001" },
  ]);
  assert.deepEqual(older, { expenses: "2000.000000001" });
  for (const value of ["", "0", "0.000"])
    assert.deepEqual(expenseRows({ expenses: value }), []);
  const newDraft = newPlan({ city: "", menus: [], saved: [], items: [] });
  assert.deepEqual(newDraft.expenseItems, []);
  assert.equal(newDraft.expenses, "0");
  const rows = [
    { id: "gaji", name: "Gaji", amount: "150000" },
    { id: "sewa", name: "Sewa", amount: "30000" },
  ];
  const plan = {
    ...newDraft,
    price: "10000",
    days: "10",
    goal: "145500",
    lines: [cup],
    expenses: monthlyExpenseTotal(rows),
    expenseItems: rows,
  };
  assert.deepEqual(expenseRows(plan), rows);
  assert.equal(
    calculatePlan(plan).monthly,
    Math.ceil((145500 + 180000) / (10000 - 730)),
  );
  assert.equal(
    calculatePlan({ ...plan, expenseItems: undefined }).monthly,
    calculatePlan(plan).monthly,
  );
});

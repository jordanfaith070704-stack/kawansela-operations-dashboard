import assert from "node:assert/strict";
import test from "node:test";
import { countedDrinks, validDrinkPlan, paymentComparison } from "../../lib/operator-close-drinks.ts";

const drink = (id, cups) => ({
  recipe_id: id, name: id, expected_cups: cups, actual_cups: null, variance_cups: null,
});
const open = (drinks) => ({
  business_date: "2026-12-09", timezone: "Asia/Jakarta", closed: false, recorded: false, drinks,
});

test("close requires explicitly counting every relevant drink, including those with zero system stock", () => {
  const plan = open([drink("Americano", 8), drink("Kopi susu", 0)]);
  assert.ok(validDrinkPlan(plan));
  assert.equal(countedDrinks(plan, {}, false), null);
  assert.equal(countedDrinks(plan, { Americano: "3" }, false), null);
  const completed = countedDrinks(plan, { Americano: "3", "Kopi susu": "0" }, false);
  assert.deepEqual(completed, [
    { recipe_id: "Americano", expected_cups: 8, actual_cups: 3 },
    { recipe_id: "Kopi susu", expected_cups: 0, actual_cups: 0 },
  ]);
  assert.equal(plan.drinks[0].expected_cups, 8);
});

test("empty drink lists require confirmation; failed loads or historical closes cannot be newly submitted", () => {
  assert.equal(countedDrinks(null, {}, true), null);
  assert.equal(countedDrinks(open([]), {}, false), null);
  assert.deepEqual(countedDrinks(open([]), {}, true), []);
  assert.equal(countedDrinks({ ...open([]), closed: true }, {}, true), null);
});

test("rejects fractional, negative, overflowing and duplicate menu counts", () => {
  const plan = open([drink("A", 2)]);
  for (const value of ["", " ", "1.5", "-1", "1e1", "2147483648"]) {
    assert.equal(countedDrinks(plan, { A: value }, false), null);
  }
  assert.equal(validDrinkPlan(open([drink("A", 2), drink("A", 3)])), false);
});

test("saved counts have meaningful variance; older closes can have no recorded drink snapshot", () => {
  const actual = { ...drink("A", 4), actual_cups: 3, variance_cups: -1 };
  const saved = { ...open([actual]), closed: true, recorded: true };
  assert.ok(validDrinkPlan(saved));
  assert.equal(validDrinkPlan({ ...saved, drinks: [{ ...actual, actual_cups: null }] }), false);
  assert.equal(validDrinkPlan({ ...saved, drinks: [{ ...actual, variance_cups: 0 }] }), false);
  assert.ok(validDrinkPlan({ ...open([]), closed: true }));
});

test("cash counts stay blank until typed, and a zero is an explicit count", () => {
  const empty = { opening: "", cash: "", qris: "", refund: "0", note: "" };
  const zero = { ...empty, opening: "0", cash: "0", qris: "0" };
  assert.deepEqual(paymentComparison(empty, 0, 0), {
    expected: null, cashDiff: null, qrisDiff: null, needsNote: false, payments: null,
  });
  assert.equal(paymentComparison(zero, 0, 0).payments.actualCash, 0);
  for (const invalid of ["", " ", "1.2", "3e5", "-1", "1,000", "1000000000000", "9007199254740992"]) {
    for (const key of ["cash", "qris", "refund", "opening"]) {
      assert.equal(paymentComparison({ ...zero, [key]: invalid }, 0, 0).payments, null);
    }
  }
});

test("expected drawer includes saved float and cash movements once, with QRIS independent", () => {
  const day = { openingCash: 50000, incomeTotal: 10000, expenseTotal: 5000 };
  const input = { opening: "150000", cash: "68000", qris: "24000", refund: "3000", note: "" };
  const result = paymentComparison(input, 16000, 24000, day);
  assert.equal(result.expected, 68000);
  assert.equal(result.payments.openingCash, 50000);
  assert.equal(result.payments.expectedCash, 68000);
  assert.equal(result.payments.expectedQris, 24000);
  assert.equal(result.payments.otherCashIn, 0);
  const mismatch = { ...input, cash: "67000", qris: "25000", note: "   " };
  const check = paymentComparison(mismatch, 16000, 24000, day);
  assert.equal(check.cashDiff, -1000);
  assert.equal(check.qrisDiff, 1000);
  assert.equal(check.payments, null);
  assert.equal(paymentComparison({ ...mismatch, note: " salah metode  " }, 16000, 24000, day).payments.note, "salah metode");
});

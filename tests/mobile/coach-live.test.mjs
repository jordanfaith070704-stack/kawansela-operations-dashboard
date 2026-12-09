import assert from "node:assert/strict";
import test from "node:test";
import { stockSignal, stockTotals } from "../../lib/coach-live.ts";

function drink(name, prepared, recent = 0) {
  return { id: name, name, batches: prepared > 0 ? 1 : 0, prepared, sold: recent, recent };
}

function snapshot(drinks, cups, lids) {
  const recent = drinks.reduce((sum, menu) => sum + menu.recent, 0);
  return {
    asOf: "2026-12-09T07:00:00Z", timezone: "Asia/Jakarta", date: "2026-12-09",
    sold: recent, recent, revenue: recent * 8000, baselineDays: 0, baselineCups: null,
    leaders: [], drinks, cups, lids,
  };
}

test("shares one cup and one lid per glass across the whole menu", () => {
  const drinks = [drink("Americano", 8), drink("Cokelat", 8)];
  for (const [cups, lids, packaging, sellable] of [
    [12, 12, 12, 12],
    [9, 20, 9, 9],
    [20, 9, 9, 9],
    [25, 30, 25, 16],
  ]) {
    assert.deepEqual(stockTotals(snapshot(drinks, cups, lids)), { prepared: 16, packaging, sellable });
  }
});

test("distinguishes an empty menu from configured drinks with no full glass available", () => {
  assert.equal(stockSignal(snapshot([], 0, 0)), "Belum ada menu aktif.");
  const halfGlass = { ...drink("Americano", 0), batches: 1 };
  const data = snapshot([halfGlass, drink("Cokelat", 0)], 8, 8);
  assert.deepEqual(stockTotals(data), { prepared: 0, packaging: 8, sellable: 0 });
  assert.match(stockSignal(data), /Belum ada minuman siap jual/);
});

test("reports the limiting item when finished drinks are blocked by packaging", () => {
  for (const [cups, lids, missing] of [[0, 8, "cup"], [8, 0, "tutup"], [0, 0, "cup dan tutup"]]) {
    const data = snapshot([drink("Americano", 8, 2)], cups, lids);
    assert.equal(stockTotals(data).sellable, 0);
    assert.equal(stockSignal(data), `Stok ${missing} habis. Ada 8 gelas minuman yang sudah dibuat.`);
  }
});

test("uses the combined pace of menus when packaging might run out first", () => {
  const data = snapshot([drink("Americano", 8, 3), drink("Cokelat", 3, 3)], 7, 6);
  assert.equal(stockSignal(data), "Sisa 6 tutup. Terjual 6 gelas dalam sejam terakhir.");
});

test("prioritizes less remaining cover and avoids a restock warning for a quiet menu", () => {
  const drinks = [drink("Americano", 3, 4), drink("Cokelat", 4, 8), drink("Teh", 0)];
  const data = snapshot(drinks, 30, 30);
  assert.equal(stockSignal(data), "Cokelat tersisa 4 gelas. Terjual 8 gelas dalam sejam terakhir.");
  assert.deepEqual(data.drinks.map((item) => item.name), ["Americano", "Cokelat", "Teh"]);
  assert.equal(stockSignal(snapshot([drink("Americano", 8), drink("Teh", 0)], 10, 10)),
    "8 gelas bisa dijual dengan stok minuman dan kemasan saat ini.");
});

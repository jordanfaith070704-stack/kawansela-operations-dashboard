export type DailySales = { cups: number; revenue: number; cash: number; qris: number; other: number };
export type Payment = { method: "cash" | "qris" | "other"; amount: number; gross: number; receipts: number };
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const valid = (n: unknown) => (typeof n === "number" || (typeof n === "string" && n.trim() !== ""))
  && Number.isFinite(Number(n)) && Number(n) >= 0;

// Sum the per-menu data already loaded by Kasir. A missing field is not a zero sale.
export function dailySales(rows: unknown): DailySales | null {
  if (!Array.isArray(rows)) return null;
  const totals = { cups: 0, revenue: 0, cash: 0, qris: 0, other: 0 };
  for (const row of rows) {
    if (!row || ![row.cups, row.revenue, row.cash, row.qris].every(valid) ||
      !Number.isSafeInteger(Number(row.cups))) return null;
    totals.cups += Number(row.cups);
    totals.revenue += Number(row.revenue);
    totals.cash += Number(row.cash);
    totals.qris += Number(row.qris);
  }
  const rest = totals.revenue - totals.cash - totals.qris;
  totals.other = same(rest, 0) ? 0 : rest;
  return Object.values(totals).every(valid) && Number.isSafeInteger(totals.cups) ? totals : null;
}

export function paymentBreakdown(rows: unknown, revenue: number, gross: number): Payment[] | null {
  if (!Array.isArray(rows)) return null;
  const result = new Map<Payment["method"], Payment>();
  let paid = 0, total = 0;
  for (const row of rows) {
    if (!row || !["cash", "qris", "other"].includes(row.method) || result.has(row.method)
      || ![row.amount, row.gross, row.receipts].every(valid) || !Number.isSafeInteger(Number(row.receipts))
      || Number(row.gross) < Number(row.amount)) return null;
    const item = {method: row.method, amount: Number(row.amount), gross: Number(row.gross), receipts: Number(row.receipts)};
    paid += item.amount;
    total += item.gross;
    result.set(item.method, item);
  }
  if (!same(paid, revenue) || !same(total, gross)) return null;
  const methods: Payment["method"][] = ["cash", "qris"];
  if (result.has("other")) methods.push("other");
  return methods.map(method => result.get(method) ?? { method, amount: 0, gross: 0, receipts: 0 });
}

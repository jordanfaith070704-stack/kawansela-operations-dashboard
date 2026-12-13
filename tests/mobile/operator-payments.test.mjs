import test from "node:test";
import assert from "node:assert/strict";
import { dailySales, paymentBreakdown } from "../../lib/operator-payments.ts";

test("Kasir sums net amounts across menus, showing zero only for a real empty day", () => {
  assert.deepEqual(dailySales([]), {cups:0, revenue:0, cash:0, qris:0, other:0});
  const result = dailySales([
    {cups:"3", revenue:"24000", cash:"8000", qris:"16000"},
    {cups:2, revenue:25000, cash:0, qris:15000},
  ]);
  assert.deepEqual(result, {cups:5, revenue:49000, cash:8000, qris:31000, other:10000});
  assert.equal(dailySales([{cups:1, revenue:0.3, cash:0.1, qris:0.2}]).other,0);
});

test("Incomplete or inconsistent data must not become a zero payment", () => {
  for (const data of [null, {}, [null], [{cups:1, revenue:8000}], [{cups:1, revenue:8000, cash:8000, qris:1}],
    [{cups:1, revenue:8000, cash:8000, qris:null}]]) assert.equal(dailySales(data),null);
  assert.equal(paymentBreakdown([],8000,8000),null);
  assert.equal(paymentBreakdown(null,0,0),null);
});

test("Laporan keeps cash and QRIS visible in a consistent order even if one has no sales", () => {
  const qris={method:"qris",amount:16000,receipts:1,gross:24000};
  const cash={method:"cash",amount:0,receipts:0,gross:0};
  assert.deepEqual(paymentBreakdown([qris],16000,24000),[cash,qris]);
  assert.deepEqual(paymentBreakdown([],0,0),[cash,{...cash,method:"qris"}]);
  assert.deepEqual(paymentBreakdown([{...cash,gross:8000}],0,8000)[0].receipts,0);
  const other={method:"other",amount:7000,receipts:1,gross:7000};
  assert.deepEqual(paymentBreakdown([other,qris],23000,31000),[cash,qris,other]);
});

test("A correction moves the amount and receipt count, without increasing revenue", () => {
  const p={method:"cash",amount:12000,receipts:1,gross:12000};
  const before=paymentBreakdown([p],12000,12000), after=paymentBreakdown([{...p,method:"qris"}],12000,12000);
  assert.deepEqual(before.map(x=>x.amount),[12000,0]);
  assert.deepEqual(after.map(x=>x.receipts),[0,1]);
  assert.equal(paymentBreakdown([p,p],24000,24000),null);
  assert.equal(paymentBreakdown([{...p,receipts:null}],12000,12000),null);
  assert.equal(paymentBreakdown([p],12000,13000),null);
});

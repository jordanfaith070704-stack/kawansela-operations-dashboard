import test from "node:test";
import assert from "node:assert/strict";
import { axisFor, seriesFor, totalsFor } from "../../lib/master-sales.ts";

const snapshot = {
  period: "week", start: "2026-11-30", end: "2026-12-06", today: "2026-12-06",
  asOf: "2026-12-06T03:05:00Z", timezone: "Asia/Makassar",
  points: [{slot:0,cups:2,revenue:15000},{slot:6,cups:3,revenue:25000}],
  receipts:3, cash:12000, qris:24000, previousRevenue:32000,
};
test("Master fills missing dates and crosses month boundaries using the report clock",()=>{
  const rows=seriesFor(snapshot);
  assert.equal(rows.length,7);
  assert.deepEqual(rows.map(x=>x.cups),[2,0,0,0,0,0,3]);
  assert.match(rows[0].title,/30 Nov/);
  assert.match(rows[6].title,/6 Des/);
  assert.equal(seriesFor({...snapshot,period:"month",start:"2024-02-01",end:"2024-02-29"}).length,29);
});
test("Master hourly view does not mark later hours of a historical day as future",()=>{
  const day={...snapshot,period:"day",start:snapshot.end};
  const rows=seriesFor(day);
  assert.equal(rows.length,24);
  assert.equal(rows[11].future,false);
  assert.equal(rows[12].future,true);
  assert.equal(seriesFor({...day,today:"2026-12-07"})[23].future,false);
});
test("Master compares net sales, preserves other tender and uses distinct receipt count",()=>{
  const x=totalsFor(snapshot);
  assert.equal(x.cups,5);
  assert.equal(x.average,40000/3);
  assert.equal(x.delta,25);
  assert.deepEqual(x.payments.map(p=>p.value),[24000,12000,4000]);
  const empty=totalsFor({...snapshot,points:[],receipts:0,cash:0,qris:0,previousRevenue:0});
  assert.equal(empty.average,null);
  assert.equal(empty.delta,null);
  assert.equal(empty.revenue,0);
  assert.equal(empty.payments.length,2);
});
test("Master bar scale never clips a peak, even with a single glass",()=>{
  for (const max of [0,1,5,64,508,99500,1455576.4]){
    const a=axisFor(max);
    assert.ok(a[0]>=max && a[0]>0);
    assert.ok(a.every(Number.isInteger));
    assert.equal(a.at(-1),0);
  }
});

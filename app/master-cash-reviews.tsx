"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { validDrinkPlan, type DrinkClosePlan } from "@/lib/operator-close-drinks";
import styles from "./location-detail.module.css";

type Close = {
  business_date: string;
  actual_cash: number | null;
  actual_qris: number | null;
  expected_cash: number | null;
  expected_qris: number | null;
  cash_variance: number | null;
  qris_variance: number | null;
  invalidated_at: string | null;
  invalidation_reason: string | null;
  note: string | null;
};
const currency = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const day = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const pageSize = 10;
const asMoney = (value: number | null) => value == null ? "—" : currency.format(value);
const asDifference = (value: number | null) => <span className={value ? styles.drinkDifference : undefined}>
  {value && value > 0 ? "+" : ""}{asMoney(value)}
</span>;

function DrinkReview({ locationId, date }: { locationId: string; date: string }) {
  const [snapshot, setSnapshot] = useState<DrinkClosePlan | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    setFailed(false);
    setSnapshot(null);
    async function read() {
      try {
        const { data, error } = await createClient().rpc("get_operator_close_plan", {
          p_location_id: locationId, p_business_date: date,
        }).abortSignal(controller.signal);
        if (error || !validDrinkPlan(data) || !data.closed || data.business_date !== date) throw Error();
        if (active) setSnapshot(data);
      } catch {
        if (active) setFailed(true);
      } finally { window.clearTimeout(timer); }
    }
    void read();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [locationId, date, retry]);

  if (failed) return <p role="alert">Stok minuman belum bisa dimuat. <button data-ui="compact" className={styles.historyLink} type="button" onClick={() => setRetry(r => r + 1)}>Coba lagi</button></p>;
  if (!snapshot) return <p role="status">Memuat sisa minuman…</p>;
  if (!snapshot.recorded) return <p>Penutupan lama ini belum mencatat sisa minuman.</p>;
  if (!snapshot.drinks.length) return <p>Tidak ada menu minuman saat diperiksa.</p>;
  return <table>
    <caption>Minuman jadi · porsi</caption>
    <thead><tr><th>Menu</th><th>Sistem</th><th>Realisasi</th><th>Selisih</th></tr></thead>
    <tbody>{snapshot.drinks.map(row => <tr key={row.recipe_id}>
      <th scope="row">{row.name}</th><td>{row.expected_cups}</td><td>{row.actual_cups}</td>
      <td className={row.variance_cups ? styles.drinkDifference : undefined}>{row.variance_cups! > 0 ? "+" : ""}{row.variance_cups}</td>
    </tr>)}</tbody>
  </table>;
}

export function MasterCashReviews({ locationId, selectedDate, showAll, onReceipts }: {
  locationId: string; selectedDate?: string; showAll: () => void; onReceipts: (businessDate: string) => void;
}) {
  const [cashOnly, setCashOnly] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [rows, setRows] = useState<Close[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [more, setMore] = useState(false);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (beforeDate?: string) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError(false);
    const timer = window.setTimeout(() => controller.abort(), 12000);
    try {
      let query = createClient().from("daily_reconciliations")
        .select("business_date,actual_cash,actual_qris,expected_cash,expected_qris,cash_variance,qris_variance,invalidated_at,invalidation_reason,note")
        .eq("location_id", locationId).not("closed_at", "is", null)
        .order("business_date", { ascending: false }).limit(pageSize + 1);
      if (selectedDate) query = query.eq("business_date", selectedDate);
      else if (cashOnly) query = query.or("cash_variance.neq.0,qris_variance.neq.0,invalidated_at.not.is.null");
      if (beforeDate) query = query.lt("business_date", beforeDate);
      const { data, error: failed } = await query.abortSignal(controller.signal);
      if (request.current !== controller) return;
      if (failed || !Array.isArray(data)) throw new Error("cash review unavailable");
      const page = (data as Close[]).slice(0, pageSize);
      setRows((current) => beforeDate ? [...current, ...page] : page);
      setMore(data.length > pageSize);
      if (!beforeDate) setExpanded(page[0]?.business_date ?? null);
    } catch {
      if (request.current === controller) setError(true);
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) { request.current = null; setLoading(false); }
    }
  }, [locationId, selectedDate, cashOnly]);
  useEffect(() => {
    setRows([]);
    setMore(false);
    void load();
    return () => { request.current?.abort(); request.current = null; };
  }, [load]);
  const older = () => void load(rows.at(-1)?.business_date);
  return <section className={styles.panel} aria-label="Riwayat rekonsiliasi">
    <h3>{selectedDate ? "Rincian penutupan" : "Riwayat rekonsiliasi"}</h3>
    {!selectedDate && <div className={styles.reviewFilters}>
      <button type="button" aria-pressed={!cashOnly} onClick={() => setCashOnly(false)}>Semua hari</button>
      <button type="button" aria-pressed={cashOnly} onClick={() => setCashOnly(true)}>Selisih kas</button>
    </div>}
    {error && <div role="alert" className={styles.error}>Rekonsiliasi belum bisa dimuat.
      <button data-ui="compact" type="button" onClick={older}>Coba lagi</button>
    </div>}
    {!error && loading && <p role="status">Memuat penutupan…</p>}
    {!error && !loading && !rows.length && <p>{selectedDate ? "Tidak ada penutupan pada tanggal ini." : cashOnly ? "Belum ada selisih kas atau permintaan peninjauan." : "Belum ada penutupan."}</p>}
    {rows.map((row) => <article className={styles.reviewRow} key={row.business_date}>
      <h4>{day.format(new Date(row.business_date + "T00:00:00Z"))}</h4>
      {row.invalidated_at && <p>{row.invalidation_reason || "Penutupan ini perlu ditinjau ulang."}</p>}
      <button type="button" className={styles.drinkToggle} aria-expanded={expanded === row.business_date}
        onClick={() => setExpanded(current => current === row.business_date ? null : row.business_date)}>
        Rekonsiliasi stok <span aria-hidden="true">{expanded === row.business_date ? "−" : "+"}</span>
      </button>
      {expanded === row.business_date && <DrinkReview key={locationId + row.business_date} date={row.business_date} locationId={locationId} />}
      <table><caption>Tunai &amp; QRIS · Rp</caption><thead><tr><th scope="col">Kas</th><th scope="col">Tunai</th><th scope="col">QRIS</th></tr></thead>
        <tbody>
          <tr><th scope="row">Sistem</th><td>{asMoney(row.expected_cash)}</td><td>{asMoney(row.expected_qris)}</td></tr>
          <tr><th scope="row">Realisasi</th><td>{asMoney(row.actual_cash)}</td><td>{asMoney(row.actual_qris)}</td></tr>
          <tr><th scope="row">Selisih</th><td>{asDifference(row.cash_variance)}</td><td>{asDifference(row.qris_variance)}</td></tr>
        </tbody>
      </table>
      {row.note && <p>{row.note}</p>}
      <button type="button" className={styles.historyLink} onClick={() => onReceipts(row.business_date)}>Lihat struk tanggal ini →</button>
    </article>)}
    <div className={styles.cartActions}>
      {selectedDate && <button data-ui="compact" type="button" onClick={showAll}>Semua penutupan</button>}
      {more && !error && <button data-ui="compact" type="button" disabled={loading} onClick={older}>Penutupan sebelumnya</button>}
    </div>
  </section>;
}

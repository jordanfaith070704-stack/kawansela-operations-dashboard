"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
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
const currency = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const day = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const pageSize = 10;
const asMoney = (value: number | null) => value == null ? "—" : currency.format(value);

export function MasterCashReviews({ locationId, selectedDate, showAll, onReceipts }: {
  locationId: string; selectedDate?: string; showAll: () => void; onReceipts: (businessDate: string) => void;
}) {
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
    try {
      let query = createClient().from("daily_reconciliations")
        .select("business_date,actual_cash,actual_qris,expected_cash,expected_qris,cash_variance,qris_variance,invalidated_at,invalidation_reason,note")
        .eq("location_id", locationId).not("closed_at", "is", null)
        .order("business_date", { ascending: false }).limit(pageSize + 1);
      if (selectedDate) query = query.eq("business_date", selectedDate);
      else query = query.or("cash_variance.neq.0,qris_variance.neq.0,invalidated_at.not.is.null");
      if (beforeDate) query = query.lt("business_date", beforeDate);
      const { data, error: failed } = await query.abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (failed || !Array.isArray(data)) throw new Error("cash review unavailable");
      const page = (data as Close[]).slice(0, pageSize);
      setRows((current) => beforeDate ? [...current, ...page] : page);
      setMore(data.length > pageSize);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current === controller) { request.current = null; setLoading(false); }
    }
  }, [locationId, selectedDate]);
  useEffect(() => {
    setRows([]);
    setMore(false);
    void load();
    return () => { request.current?.abort(); request.current = null; };
  }, [load]);
  const older = () => void load(rows.at(-1)?.business_date);
  return <section className={styles.panel} aria-label="Riwayat selisih kas">
    <h3>{selectedDate ? "Rincian penutupan" : "Riwayat selisih kas"}</h3>
    {error && <div role="alert" className={styles.error}>Rekonsiliasi belum bisa dimuat.
      <button type="button" onClick={older}>Coba lagi</button>
    </div>}
    {!error && loading && <p role="status">Memuat penutupan…</p>}
    {!error && !loading && !rows.length && <p>{selectedDate ? "Tidak ada penutupan pada tanggal ini." : "Belum ada penutupan dengan selisih atau permintaan peninjauan."}</p>}
    {rows.map((row) => <article className={styles.reviewRow} key={row.business_date}>
      <h4>{day.format(new Date(row.business_date + "T00:00:00Z"))}</h4>
      {row.invalidated_at && <p>{row.invalidation_reason || "Penutupan ini perlu ditinjau ulang."}</p>}
      <table><caption className={styles.srOnly}>Perbandingan pembayaran per metode</caption><thead><tr><th>Metode</th><th>Sistem</th><th>Aktual</th><th>Selisih</th></tr></thead>
        <tbody><tr><th>Tunai</th><td>{asMoney(row.expected_cash)}</td><td>{asMoney(row.actual_cash)}</td><td>{asMoney(row.cash_variance)}</td></tr>
          <tr><th>QRIS</th><td>{asMoney(row.expected_qris)}</td><td>{asMoney(row.actual_qris)}</td><td>{asMoney(row.qris_variance)}</td></tr></tbody>
      </table>
      {row.note && <p>{row.note}</p>}
      <button type="button" className={styles.historyLink} onClick={() => onReceipts(row.business_date)}>Lihat struk tanggal ini →</button>
    </article>)}
    <div className={styles.cartActions}>
      {selectedDate && <button type="button" onClick={showAll}>Semua selisih</button>}
      {more && !error && <button type="button" disabled={loading} onClick={older}>Penutupan sebelumnya</button>}
    </div>
  </section>;
}

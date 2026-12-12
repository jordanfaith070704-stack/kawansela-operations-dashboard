"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./operator-business-report.module.css";

type SaleLine = {
  id: string;
  receipt: string;
  day: string;
  time: string;
  menu: string;
  cups: number;
  refundCups: number;
  revenue: number;
  cogs: number | null;
  payment: string;
};

const pageSize = 500;
const price = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const header = ["ID baris", "ID struk", "Tanggal", "Waktu lokal", "Menu", "Gelas setelah refund", "Gelas direfund", "Penjualan setelah refund (Rp)", "HPP terjual (Rp)", "Metode bayar"];

function paymentLabel(value: string) {
  if (value === "cash") return "Tunai";
  if (value === "qris_static" || value === "qris_provider") return "QRIS";
  return value === "other" || !value ? "Lainnya" : value;
}

function csvCell(value: string | number | null) {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

async function readPage(locationId: string, end: string, after: string | null, signal: AbortSignal) {
  const result = await createClient().rpc("get_operator_business_sales_page", {
    p_location_id: locationId, p_period_end: end, p_after_id: after,
  }).abortSignal(signal);
  if (result.error || !Array.isArray(result.data)) throw new Error("Sales export unavailable");
  return result.data as SaleLine[];
}

function ExportRows({ locationId, end }: { locationId: string; end: string }) {
  const [version, setVersion] = useState(0);
  const [firstPage, setFirstPage] = useState<SaleLine[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const download = useRef<AbortController | null>(null);
  useEffect(() => {
    const read = new AbortController();
    const timeout = window.setTimeout(() => read.abort(), 20000);
    let active = true;
    setLoadError(false);
    readPage(locationId, end, null, read.signal)
      .then(rows => { if (active) setFirstPage(rows); })
      .catch(() => { if (active) setLoadError(true); })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      read.abort();
      download.current?.abort();
      download.current = null;
    };
  }, [locationId, end, version]);

  async function exportCsv() {
    if (download.current || !firstPage?.length) return;
    const controller = new AbortController();
    download.current = controller;
    setExporting(true);
    setExportError(false);
    try {
      const chunks = ["\uFEFF" + header.map(csvCell).join(",") + "\r\n"];
      let after: string | null = null;
      for (;;) {
        const deadline = window.setTimeout(() => controller.abort(), 30000);
        let rows: SaleLine[];
        try {
          rows = await readPage(locationId, end, after, controller.signal);
        } finally {
          window.clearTimeout(deadline);
        }
        for (const r of rows) {
          chunks.push([r.id, r.receipt, r.day, r.time, r.menu, r.cups, r.refundCups, r.revenue, r.cogs, paymentLabel(r.payment)].map(csvCell).join(",") + "\r\n");
        }
        if (rows.length < pageSize) break;
        const next = rows[rows.length - 1].id;
        if (!next || (after && next <= after)) throw new Error("Invalid cursor");
        after = next;
      }
      if (controller.signal.aborted) return;
      const objectUrl = URL.createObjectURL(new Blob(chunks, { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = `kawansela-penjualan-${locationId.slice(0, 8)}-hingga-${end}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    } catch {
      if (download.current === controller) setExportError(true);
    } finally {
      if (download.current === controller) {
        download.current = null;
        setExporting(false);
      }
    }
  }

  if (loadError) return <div role="alert"><p>Data penjualan belum bisa dimuat.</p>
    <button data-ui="compact" type="button" className={styles.retry} onClick={() => setVersion(value => value + 1)}>Muat ulang</button></div>;
  if (!firstPage) return <p role="status">Memuat transaksi…</p>;
  if (!firstPage.length) return <p>Belum ada transaksi pada periode ini.</p>;
  const preview = firstPage.slice(0, 3);
  return <div>
    <p className={styles.caption}>Cuplikan {preview.length} baris menu dari lokasi ini. CSV memuat seluruh transaksi selama periode laporan.</p>
    <ul className={styles.exportPreview}>{preview.map(row => <li key={row.id}>
      <span><strong>{row.menu}</strong><small>{row.day} · {row.time} · {paymentLabel(row.payment)}</small></span>
      <span>{row.cups} gelas <small>{price.format(row.revenue)}</small></span>
    </li>)}</ul>
    <button data-ui="secondary" type="button" className={styles.retry} disabled={exporting} onClick={() => void exportCsv()}>
      {exporting ? "Menyiapkan CSV…" : "Unduh CSV penjualan"}
    </button>
    {exportError && <p role="alert">CSV belum bisa dibuat. Coba unduh lagi.</p>}
  </div>;
}

export function BusinessSalesExport({ locationId, end }: { locationId: string; end: string }) {
  const [open, setOpen] = useState(false);
  return <details className={styles.export} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Data penjualan untuk spreadsheet</summary>
    {open && <ExportRows key={locationId + end} locationId={locationId} end={end} />}
  </details>;
}

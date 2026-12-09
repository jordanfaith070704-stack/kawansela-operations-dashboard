"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { CoachCalculator } from "./coach-calculator";
import { BusinessSalesExport } from "./business-sales-export";
import type { StockSection } from "./operator-operations";
import styles from "./operator-business-report.module.css";

type Menu = {
  id: string;
  name: string;
  price: number;
  hpp: number | null;
  margin: number | null;
  cups: number;
  previousCups: number;
  readyCups: number;
  trend: "up" | "down" | "steady" | "unknown";
};

type StockAction = {
  kind: "restock" | "produce" | "reduce";
  name: string;
  quantity: number;
  unit: string;
  daysCover: number | null;
  dailyUse: number;
};

type BusinessReport = {
  start: string;
  end: string;
  previousStart: string;
  previousEnd: string;
  daysWithSales: number;
  previousDaysWithSales: number;
  closedSalesDays: number;
  cups: number;
  revenue: number;
  recordedCogs: number;
  grossProfit: number | null;
  cashExpenses: number;
  wasteCost: number;
  refunds: number;
  completeCosts: boolean;
  canReviewProfit: boolean;
  menus: Menu[];
  actions: StockAction[];
};

const money = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", maximumFractionDigits: 0,
});
const amount = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });
const shortDate = new Intl.DateTimeFormat("id-ID", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
const trendLabel = { up: "Naik", down: "Turun", steady: "Stabil", unknown: "Belum cukup data" };

function dateRange(start: string, end: string) {
  return shortDate.formatRange(new Date(start + "T00:00:00Z"), new Date(end + "T00:00:00Z"));
}

function stockHeading(action: StockAction) {
  if (action.kind === "restock") return `Belanja ${action.name}`;
  if (action.kind === "produce") return `Siapkan ${action.name}`;
  return `Tunda batch ${action.name} berikutnya`;
}

function stockDetail(action: StockAction) {
  const unit = action.unit === "pcs" ? "buah" : action.unit;
  const quantity = `${amount.format(action.quantity)} ${unit}`;
  if (action.kind === "restock") return `Stok dapur tersisa ${quantity}. Pemakaian rata-rata ${amount.format(action.dailyUse)} ${unit} per hari.`;
  if (action.kind === "produce") return `Tersedia ${quantity} minuman. Rata-rata terjual ${amount.format(action.dailyUse)} gelas per hari.`;
  return `Penjualan melambat. Pakai dulu ${quantity} yang sudah disiapkan.`;
}

function StockAdvice({ report, onOpenStock }: {
  report: BusinessReport;
  onOpenStock?: (section: StockSection) => void;
}) {
  const [first, ...others] = report.actions;
  const title = first ? stockHeading(first) : report.daysWithSales < 3 ? "Kumpulkan riwayat penjualan" : "Pertahankan stok dulu";
  const message = first ? stockDetail(first) : report.daysWithSales < 3
    ? "Catat penjualan di Kasir. Transaksi hari ini masuk ringkasan besok."
    : "Pemakaian yang tercatat belum menunjukkan kebutuhan untuk mengubah stok.";
  return (
    <section className={styles.advice} aria-label="Saran stok hari ini">
      <span className={styles.label}>Saran stok hari ini</span>
      <h2>{title}</h2>
      <p>{message}</p>
      {first && onOpenStock && <button type="button" className={styles.primary} onClick={() => onOpenStock(first.kind === "restock" ? "supplies" : "drinks")}>
        {first.kind === "restock" ? "Lihat stok dapur" : "Lihat stok minuman"} <span aria-hidden="true">→</span>
      </button>}
      {others.length > 0 && <details className={styles.otherActions}>
        <summary>Saran stok lainnya ({others.length})</summary>
        <ul>{others.map(action => <li key={action.kind + action.name}>
          <strong>{stockHeading(action)}</strong><p>{stockDetail(action)}</p>
        </li>)}</ul>
      </details>}
    </section>
  );
}

function ProfitAdvice({ report }: { report: BusinessReport }) {
  const [reservesReady, setReservesReady] = useState(false);
  let advice = "Simpan dulu hasil penjualan untuk modal belanja berikutnya.";
  if (report.daysWithSales === 0) advice = "Saran penggunaan laba muncul setelah penjualan tercatat.";
  else if (!report.completeCosts || report.grossProfit === null) advice = "HPP sebagian penjualan belum lengkap. Isi harga beli saat menerima bahan dan kemasan untuk penjualan berikutnya.";
  else if (report.grossProfit <= 0) advice = "Penjualan belum menghasilkan laba kotor positif. Periksa biaya per gelas dan harga jual.";
  else if (report.daysWithSales < 3) advice = "Simpan dulu hasil penjualan. Riwayat penjualan masih pendek.";
  else if (report.closedSalesDays < report.daysWithSales) advice = "Periksa kembali Tutup Hari. Sebagian hari penjualan belum ditutup atau masih ada selisih.";
  else if (report.canReviewProfit && reservesReady) advice = "Kamu bisa mempertimbangkan mengambil sebagian laba bersih yang tersisa.";
  return (
    <section className={styles.panel}>
      <h2>Putar lagi atau ambil laba?</h2>
      <p aria-live="polite">{advice}</p>
      {report.canReviewProfit && <label className={styles.check}>
        <input type="checkbox" checked={reservesReady} onChange={event => setReservesReady(event.target.checked)} />
        <span>Biaya dan tagihan sudah tertutup. Uang belanja berikutnya sudah disisihkan dan masih ada laba bersih.</span>
      </label>}
      {report.daysWithSales > 0 && <details className={styles.moneyDetails}>
        <summary>Lihat rincian minggu ini</summary>
        <dl className={styles.numbers}>
          <div><dt>Penjualan setelah refund struk</dt><dd>{money.format(report.revenue)}</dd></div>
          <div><dt>HPP terjual</dt><dd>{report.completeCosts ? money.format(report.recordedCogs) : "Belum lengkap"}</dd></div>
          <div><dt>Laba kotor</dt><dd>{report.grossProfit === null ? "Belum tersedia" : money.format(report.grossProfit)}</dd></div>
          <div><dt>Refund saat Tutup Hari</dt><dd>{money.format(report.refunds)}</dd></div>
          <div><dt>Biaya batch terbuang</dt><dd>{money.format(report.wasteCost)}</dd></div>
          <div><dt>Kas keluar tercatat</dt><dd>{money.format(report.cashExpenses)}</dd></div>
        </dl>
        <small>Laba kotor dihitung dari penjualan dikurangi HPP terjual. Periksa pengeluaran usaha dan refund sebelum mengambil laba.</small>
      </details>}
    </section>
  );
}

function MenuReport({ report, onReceive }: { report: BusinessReport; onReceive?: () => void }) {
  const ranked = [...report.menus].sort((a, b) => b.cups - a.cups || a.name.localeCompare(b.name, "id"));
  const reliable = ranked.find(menu => menu.cups >= 3 && menu.previousCups > 0 && (menu.trend === "up" || menu.trend === "steady") && menu.margin !== null && menu.margin > 0);
  return (
    <section className={styles.panel}>
      <h2>Menu yang layak diprioritaskan</h2>
      {reliable ? <p><strong>{reliable.name}</strong> terjual {reliable.cups} gelas. Penjualannya {reliable.trend === "up" ? "naik" : "stabil"} dan harga jualnya menutup HPP.</p>
        : <p>Tunggu sampai terlihat menu yang rutin terjual dan memberi margin positif.</p>}
      <details className={styles.menuDetails}>
        <summary>Tren dan HPP per gelas</summary>
        <p className={styles.caption}>Dibandingkan dengan {dateRange(report.previousStart, report.previousEnd)}. HPP memperkirakan biaya bahan, cup, dan tutup dengan harga terbaru yang tercatat.</p>
        {onReceive && <button className={styles.retry} type="button" onClick={onReceive}>Terima barang dan isi harga beli</button>}
        {!ranked.length && <p>Belum ada menu aktif di lokasi ini.</p>}
        <ul className={styles.menuList}>{ranked.map(menu => <li key={menu.id}>
          <div className={styles.menuHead}><h3>{menu.name}</h3><span>{menu.cups} gelas terjual</span></div>
          <p className={styles.trend}>{trendLabel[menu.trend]} · sebelumnya {menu.previousCups} gelas</p>
          <dl className={styles.menuCost}>
            <div><dt>Harga jual</dt><dd>{money.format(menu.price)}</dd></div>
            <div><dt>Est. HPP</dt><dd>{menu.hpp === null ? "Belum lengkap" : money.format(menu.hpp)}</dd></div>
            <div><dt>Margin kotor</dt><dd>{menu.margin === null ? "—" : money.format(menu.margin)}</dd></div>
          </dl>
        </li>)}</ul>
      </details>
    </section>
  );
}

function useBusinessReport(locationId: string, attempt: number) {
  const [report, setReport] = useState<BusinessReport | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    let active = true;
    setReport(null);
    setError(false);
    async function read() {
      try {
        const response = await createClient().rpc("get_operator_business_report", { p_location_id: locationId }).abortSignal(controller.signal);
        if (response.error || !response.data || !Array.isArray(response.data.menus) || !Array.isArray(response.data.actions)) {
          throw new Error("Business report unavailable");
        }
        if (active) setReport(response.data as BusinessReport);
      } catch {
        if (active) setError(true);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void read();
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); };
  }, [locationId, attempt]);

  return { report, error };
}

export function OperatorBusinessReport({ locationId, onOpenStock, onReceive, showSalesExport = true }: {
  locationId: string;
  onOpenStock?: (section: StockSection) => void;
  onReceive?: () => void;
  showSalesExport?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  const { report, error } = useBusinessReport(locationId, attempt);
  return (
    <div className={styles.wrap}>
      <CoachCalculator key={locationId} locationId={locationId} />
      {error ? <div className={styles.panel} role="alert"><p>Saran usaha belum bisa dimuat.</p>
        <button type="button" className={styles.retry} onClick={() => setAttempt(value => value + 1)}>Coba lagi</button>
      </div> : !report ? <p className={styles.period} role="status">Memuat saran usaha…</p> : <>
        <p className={styles.period}>Penjualan 7 hari terakhir · {dateRange(report.start, report.end)}</p>
        <StockAdvice report={report} onOpenStock={onOpenStock} />
        <ProfitAdvice report={report} />
        <MenuReport report={report} onReceive={onReceive} />
        {showSalesExport && <BusinessSalesExport locationId={locationId} end={report.end} />}
      </>}
    </div>
  );
}

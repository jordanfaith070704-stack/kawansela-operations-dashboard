"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { CoachTool } from "./coach-tools";
import { CoachToolGrid } from "./coach-tool-grid";
import { LiveDrinkStock } from "./live-drink-stock";
import { LiveSalesPanel } from "./live-sales-panel";
import liveStyles from "./live-sales-panel.module.css";
import { CoachCalculator } from "./coach-calculator";
import { BusinessSalesExport } from "./business-sales-export";
import { CoachTrendCharts } from "./coach-trend-charts";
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
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});
const amount = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });
const shortDate = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const trendLabel = {
  up: "Naik",
  down: "Turun",
  steady: "Stabil",
  unknown: "Belum cukup data",
};

function dateRange(start: string, end: string) {
  return shortDate.formatRange(
    new Date(start + "T00:00:00Z"),
    new Date(end + "T00:00:00Z"),
  );
}

function stockHeading(action: StockAction) {
  if (action.kind === "restock") return `Belanja ${action.name}`;
  if (action.kind === "produce") return `Siapkan ${action.name}`;
  return `Tunda batch ${action.name} berikutnya`;
}

function CoachHome({
  locationId,
  report,
  error,
  onRetry,
  onOpenTool,
}: {
  locationId: string;
  report: BusinessReport | null;
  error: boolean;
  onRetry: () => void;
  onOpenTool: (tool: CoachTool) => void;
}) {
  const [today, setToday] = useState(true);
  return (
    <>
      <div
        className={liveStyles.periodSwitch}
        role="group"
        aria-label="Periode penjualan"
      >
        <button
          type="button"
          aria-pressed={today}
          onClick={() => setToday(true)}
        >
          Hari ini
        </button>
        <button
          type="button"
          aria-pressed={!today}
          onClick={() => setToday(false)}
        >
          7 hari terakhir
        </button>
      </div>
      {today ? (
        <LiveSalesPanel
          locationId={locationId}
          onStock={() => onOpenTool("stock")}
        />
      ) : (
        <section className={styles.hero} aria-label="Ringkasan penjualan">
          <div className={styles.heroCopy}>
            <span className={styles.heroLabel}>Penjualan 7 hari terakhir</span>
            <div className={styles.heroAmount}>
              {report ? amount.format(report.cups) : "—"} <span>gelas</span>
            </div>
            {report ? (
              <>
                <strong>{money.format(report.revenue)}</strong>
                <small>{dateRange(report.start, report.end)}</small>
              </>
            ) : (
              <small role="status">
                {error ? "Ringkasan belum tersedia." : "Memuat penjualan…"}
              </small>
            )}
          </div>
          <div className={styles.cupScene} aria-hidden="true">
            <img src="/menu/americano.webp" width="132" height="132" alt="" />
          </div>
        </section>
      )}
      <CoachToolGrid onOpenTool={onOpenTool} />
      {!today && error && (
        <button data-ui="secondary" type="button" className={styles.secondary} onClick={onRetry}>
          Muat ulang ringkasan
        </button>
      )}
    </>
  );
}

function StockAdvice({
  locationId,
  report,
  error,
  onRetry,
  onOpenStock,
  onReceive,
}: {
  locationId: string;
  report: BusinessReport | null;
  error: boolean;
  onRetry: () => void;
  onOpenStock?: (section: StockSection) => void;
  onReceive?: () => void;
}) {
  return (
    <>
      {report && (
        <p className={styles.period}>
          Dasar saran · {dateRange(report.start, report.end)}
        </p>
      )}
      <section className={styles.panel}>
        <h2>Saran stok hari ini</h2>
        {!report &&
          (error ? (
            <div role="alert">
              <p>Saran stok belum bisa dimuat.</p>
              <button data-ui="secondary" type="button" className={styles.secondary} onClick={onRetry}>
                Coba lagi
              </button>
            </div>
          ) : (
            <p role="status">Memuat saran stok…</p>
          ))}
        {report && !report.actions.length && (
          <p>
            {report.daysWithSales < 3
              ? "Catat penjualan selama 3 hari agar Coach bisa membaca kebutuhan dapur."
              : "Belum ada kebutuhan tambah atau kurangi stok dari pemakaian yang tercatat."}
          </p>
        )}
        {report?.actions.map((action) => {
          const unit = action.unit === "pcs" ? "buah" : action.unit;
          return (
            <article
              className={styles.stockAction}
              key={action.kind + action.name}
            >
              <h3>{stockHeading(action)}</h3>
              <dl className={styles.stats}>
                <div>
                  <dt>Stok sekarang</dt>
                  <dd>
                    {amount.format(action.quantity)} {unit}
                  </dd>
                </div>
                <div>
                  <dt>Rata-rata per hari</dt>
                  <dd>
                    {amount.format(action.dailyUse)} {unit}
                  </dd>
                </div>
              </dl>
              {action.kind === "reduce" && (
                <p>Pakai dulu minuman yang sudah disiapkan.</p>
              )}
            </article>
          );
        })}
        {onReceive && (
          <button data-ui="primary" className={styles.primary} type="button" onClick={onReceive}>
            Terima barang <span aria-hidden="true">→</span>
          </button>
        )}
        {onOpenStock && (
          <button data-ui="secondary"
            className={styles.secondary}
            type="button"
            onClick={() => onOpenStock("supplies")}
          >
            Lihat bahan &amp; kemasan
          </button>
        )}
      </section>
      <LiveDrinkStock locationId={locationId}>
        {onOpenStock && (
          <button data-ui="secondary"
            type="button"
            className={styles.secondary}
            onClick={() => onOpenStock("drinks")}
          >
            Lihat stok minuman
          </button>
        )}
      </LiveDrinkStock>
    </>
  );
}

function ProfitAdvice({
  report,
  onReceive,
  onDailyClose,
  onOpenTool,
}: {
  report: BusinessReport;
  onReceive?: () => void;
  onDailyClose?: () => void;
  onOpenTool: (tool: CoachTool) => void;
}) {
  const [reservesReady, setReservesReady] = useState(false);
  let title = "Putar modal dulu";
  let advice = "Sisihkan uang untuk belanja dapur berikutnya.";
  let action: { label: string; run: () => void } | undefined;
  if (report.daysWithSales === 0) {
    title = "Belum ada penjualan";
    advice = "Transaksi Kasir masuk ke ringkasan ini setelah hari berganti.";
  } else if (!report.completeCosts || report.grossProfit === null) {
    title = "Cek harga beli";
    advice =
      "Sebagian HPP penjualan belum lengkap. Isi harga untuk pembelian berikutnya.";
    if (onReceive)
      action = { label: "Terima barang dan isi harga", run: onReceive };
  } else if (report.grossProfit <= 0) {
    title = "Periksa margin per gelas";
    advice = "Penjualan periode ini belum menghasilkan laba kotor positif.";
    action = { label: "Hitung HPP", run: () => onOpenTool("hpp") };
  } else if (report.daysWithSales < 3)
    advice =
      "Riwayat penjualan masih pendek. Simpan hasil penjualan untuk belanja berikutnya.";
  else if (report.closedSalesDays < report.daysWithSales) {
    title = "Periksa Tutup Hari";
    advice = "Ada hari penjualan yang belum ditutup atau masih berselisih.";
    if (onDailyClose) action = { label: "Buka Tutup Hari", run: onDailyClose };
  } else if (report.canReviewProfit) {
    title = reservesReady
      ? "Boleh pertimbangkan ambil sebagian laba"
      : "Cek dana sebelum ambil laba";
    advice = reservesReady
      ? "Gunakan laba bersih yang tersisa setelah biaya dan cadangan belanja."
      : "Pastikan uang operasional berikutnya sudah tersedia.";
  }
  return (
    <>
      <section className={styles.panel}>
        <h2>Hasil minggu ini</h2>
        <dl className={styles.figures}>
          <div>
            <dt>Penjualan bersih</dt>
            <dd>{money.format(report.revenue)}</dd>
          </div>
          <div>
            <dt>Kas keluar tercatat</dt>
            <dd>{money.format(report.cashExpenses)}</dd>
          </div>
          <div>
            <dt>Laba kotor</dt>
            <dd>
              {report.grossProfit === null
                ? "Belum tersedia"
                : money.format(report.grossProfit)}
            </dd>
          </div>
        </dl>
        <details className={styles.breakdown}>
          <summary>Rincian biaya dan refund</summary>
          <dl className={styles.numbers}>
            <div>
              <dt>HPP terjual</dt>
              <dd>
                {report.completeCosts
                  ? money.format(report.recordedCogs)
                  : "Belum lengkap"}
              </dd>
            </div>
            <div>
              <dt>Refund saat Tutup Hari</dt>
              <dd>{money.format(report.refunds)}</dd>
            </div>
            <div>
              <dt>Batch terbuang</dt>
              <dd>{money.format(report.wasteCost)}</dd>
            </div>
          </dl>
          <small>
            Penjualan bersih sudah dikurangi refund struk. Laba kotor masih
            perlu menutup biaya usaha.
          </small>
        </details>
      </section>
      <section className={styles.decision}>
        <div className={styles.decisionDot} aria-hidden="true" />
        <h2 aria-live="polite">{title}</h2>
        <p>{advice}</p>
        {report.canReviewProfit && (
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={reservesReady}
              onChange={(e) => setReservesReady(e.target.checked)}
            />
            <span>
              Biaya dan tagihan tertutup, dana restok sudah disisihkan, dan
              masih ada laba bersih.
            </span>
          </label>
        )}
        {action && (
          <button data-ui="primary" type="button" className={styles.primary} onClick={action.run}>
            {action.label} →
          </button>
        )}
      </section>
    </>
  );
}

function MenuReport({
  report,
  onReceive,
}: {
  report: BusinessReport;
  onReceive?: () => void;
}) {
  const sorted = [...report.menus].sort(
    (a, b) => b.cups - a.cups || a.name.localeCompare(b.name, "id"),
  );
  const [chosen, setChosen] = useState("");
  const menu = sorted.find((m) => m.id === chosen) ?? sorted[0];
  const recommended = sorted.find(
    (m) =>
      m.cups >= 3 &&
      m.previousCups > 0 &&
      (m.trend === "up" || m.trend === "steady") &&
      m.margin !== null &&
      m.margin > 0,
  );
  if (!menu)
    return (
      <div className={styles.panel}>Belum ada menu aktif di lokasi ini.</div>
    );
  const max = Math.max(menu.cups, menu.previousCups, 1);
  return (
    <section className={styles.panel}>
      {sorted.length > 1 ? (
        <label className={styles.choice}>
          Pilih menu
          <select value={menu.id} onChange={(e) => setChosen(e.target.value)}>
            {sorted.map((m) => (
              <option value={m.id} key={m.id}>
                {m.name} · {m.cups} gelas
              </option>
            ))}
          </select>
        </label>
      ) : (
        <h2>{menu.name}</h2>
      )}
      <div className={styles.compare} key={menu.id}>
        {(
          [
            ["Periode ini", menu.cups],
            ["Sebelumnya", menu.previousCups],
          ] as const
        ).map(([label, cups]) => (
          <div className={styles.barRow} key={label}>
            <div>
              <span>{label}</span>
              <strong>{amount.format(cups)} gelas</strong>
            </div>
            <div className={styles.track} aria-hidden="true">
              <i style={{ width: (cups / max) * 100 + "%" }} />
            </div>
          </div>
        ))}
      </div>
      <p className={styles.caption}>
        <strong>{trendLabel[menu.trend]}.</strong> Periode pembanding{" "}
        {dateRange(report.previousStart, report.previousEnd)}.
      </p>
      {recommended && (
        <p className={styles.recommend}>
          <strong>Prioritaskan {recommended.name}.</strong> Terjual{" "}
          {recommended.cups} gelas, dengan tren{" "}
          {trendLabel[recommended.trend].toLowerCase()} dan margin positif.
        </p>
      )}
      <dl className={styles.stats}>
        <div>
          <dt>Harga jual</dt>
          <dd>{money.format(menu.price)}</dd>
        </div>
        <div>
          <dt>Est. HPP per gelas</dt>
          <dd>
            {menu.hpp === null ? "Belum lengkap" : money.format(menu.hpp)}
          </dd>
        </div>
        <div>
          <dt>Margin per gelas</dt>
          <dd>{menu.margin === null ? "—" : money.format(menu.margin)}</dd>
        </div>
      </dl>
      {onReceive && (
        <button data-ui="secondary" className={styles.secondary} type="button" onClick={onReceive}>
          Terima barang dan isi harga beli
        </button>
      )}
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
        const response = await createClient()
          .rpc("get_operator_business_report", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (
          response.error ||
          !response.data ||
          !Array.isArray(response.data.menus) ||
          !Array.isArray(response.data.actions)
        ) {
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
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [locationId, attempt]);

  return { report, error };
}

export function OperatorBusinessReport({
  locationId,
  tool,
  onOpenTool,
  onOpenStock,
  onReceive,
  onDailyClose,
  sheetUrl,
}: {
  locationId: string;
  tool?: CoachTool;
  onOpenTool: (tool: CoachTool) => void;
  onOpenStock?: (section: StockSection) => void;
  onReceive?: () => void;
  onDailyClose?: () => void;
  sheetUrl?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [calculatorVisited, setCalculatorVisited] = useState(tool === "hpp");
  const { report, error } = useBusinessReport(locationId, attempt);
  useEffect(() => {
    if (tool === "hpp") setCalculatorVisited(true);
  }, [tool]);
  const retry = () => setAttempt((n) => n + 1);
  return (
    <div className={styles.wrap}>
      {!tool && (
        <CoachHome
          locationId={locationId}
          report={report}
          error={error}
          onRetry={retry}
          onOpenTool={onOpenTool}
        />
      )}
      {(calculatorVisited || tool === "hpp") && (
        <div hidden={tool !== "hpp"}>
          <CoachCalculator locationId={locationId} />
        </div>
      )}
      {tool === "stock" && (
        <div className={styles.screen}>
          <StockAdvice
            locationId={locationId}
            report={report}
            error={error}
            onRetry={retry}
            onOpenStock={onOpenStock}
            onReceive={onReceive}
          />
        </div>
      )}
      {(tool === "menus" || tool === "cash") && (
        <div className={styles.screen} key={tool}>
          {tool === "menus" && (
            <CoachTrendCharts key={locationId} locationId={locationId} />
          )}
          {error ? (
            <div className={styles.panel} role="alert">
              {tool === "menus"
                ? "Perbandingan mingguan belum bisa dimuat."
                : "Arus kas belum bisa dimuat."}{" "}
              <button data-ui="secondary"
                type="button"
                className={styles.secondary}
                onClick={retry}
              >
                Coba lagi
              </button>
            </div>
          ) : !report ? (
            <p role="status">
              {tool === "menus" ? "Memuat perbandingan mingguan…" : "Memuat arus kas…"}
            </p>
          ) : (
            <>
              {tool !== "menus" && (
                <p className={styles.period}>
                  Periode · {dateRange(report.start, report.end)}
                </p>
              )}
              {tool === "cash" && (
                <ProfitAdvice
                  report={report}
                  onReceive={onReceive}
                  onDailyClose={onDailyClose}
                  onOpenTool={onOpenTool}
                />
              )}
              {tool === "menus" && (
                <>
                  <details className={styles.export}>
                    <summary>Bandingkan menu per minggu</summary>
                    <p className={styles.period}>
                      {dateRange(report.start, report.end)}
                    </p>
                    <MenuReport report={report} onReceive={onReceive} />
                  </details>
                  <BusinessSalesExport locationId={locationId} end={report.end} />
                </>
              )}
            </>
          )}
          {tool === "menus" && sheetUrl && (
            <a
              className={styles.sheetLink}
              href={sheetUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Buka salinan tersimpan di Google Sheets <ExternalLink aria-hidden="true" size={18} />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

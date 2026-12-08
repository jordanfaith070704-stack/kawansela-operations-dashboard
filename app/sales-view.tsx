"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./sales-view.module.css";

type Sale = {
  id: string;
  location_id: string;
  quantity: number;
  total: number;
  cogs: number;
  payment_method: string;
  occurred_at: string;
  external_id: string | null;
  recipes: { name: string } | null;
  locations: { code: string } | null;
};
type ReceiptGroup = {
  key: string;
  reference: string | null;
  displayReference: string | null;
  rows: Sale[];
};
type Period = "day" | "week" | "month";
const historyRowLimit = 100;
const saleFields = "id,location_id,external_id,quantity,total,cogs,payment_method,occurred_at,recipes(name),locations(code)";
type Rollup = {
  bucket: string;
  revenue: number;
  cogs: number;
  cups: number;
  cash: number;
  qris: number;
};
type ProductRecap = {
  product_name: string;
  cups: number;
  revenue: number;
  previous_cups: number;
  previous_revenue: number;
};
type CartPerformance = {
  location_id: string;
  location_code: string;
  location_name: string;
  cups: number;
  revenue: number;
  previous_revenue: number;
  active_days: number;
};
const money = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});
const compactMoney = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  notation: "compact",
  maximumFractionDigits: 1,
});

const indonesiaOffsetHours: Record<string, number> = {
  "Asia/Jakarta": 7,
  "Asia/Makassar": 8,
  "Asia/Jayapura": 9,
};

function periodStart(period: Period, timeZone: string, reference = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(reference);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  let year = Number(value.year);
  let month = Number(value.month) - 1;
  let day = Number(value.day);
  if (period === "week") day -= 6;
  if (period === "month") day = 1;
  const offsetHours = indonesiaOffsetHours[timeZone] ?? 7;
  return new Date(Date.UTC(year, month, day, -offsetHours));
}

function formatReportDates(period: Period, timeZone: string) {
  const today = new Date();
  const dates = new Intl.DateTimeFormat("id-ID", {
    timeZone,
    weekday: period === "day" ? "long" : undefined,
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return period === "day" ? dates.format(today) : dates.formatRange(periodStart(period, timeZone, today), today);
}

function safeDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatSaleTime(value: string, period: Period, timeZone: string) {
  const date = safeDate(value);
  if (!date) return "—";
  return period === "day"
    ? date.toLocaleTimeString("id-ID", { timeZone, hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString("id-ID", { timeZone, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function receiptIdentity(sale: Sale) {
  const match = sale.external_id?.match(/^(.+):receipt:(.+):line:.+$/);
  if (!match) return { key: sale.id, reference: null, displayReference: null };

  const [, source, reference] = match;
  return {
    key: `${sale.location_id}:${source}:receipt:${reference}`,
    reference,
    displayReference: source === "kasir" ? reference.slice(-8).toUpperCase() : reference,
  };
}

async function completeHistoryRows(
  db: ReturnType<typeof createClient>,
  locationId: string | null,
  salesRows: Sale[],
) {
  const rows = salesRows.slice(0, historyRowLimit);
  const cutoff = salesRows[historyRowLimit]?.occurred_at;
  if (!cutoff || rows.at(-1)?.occurred_at !== cutoff) return rows;

  // Lines of one receipt share a timestamp. Read the full boundary group so
  // a limit on line items cannot show a partial receipt with a smaller total.
  const boundaryRows = rows.filter((row) => row.occurred_at === cutoff);
  const receipts = new Set(boundaryRows.map((row) => receiptIdentity(row).key));
  const complete: Sale[] = [];
  const pageSize = 200;
  for (let offset = 0; ; offset += pageSize) {
    let query = db.from("sales").select(saleFields).eq("occurred_at", cutoff)
      .order("external_id", { ascending: false }).order("id")
      .range(offset, offset + pageSize - 1);
    if (locationId) query = query.eq("location_id", locationId);
    const { data, error } = await query;
    if (error) return rows.filter((row) => row.occurred_at !== cutoff);
    const page = (data ?? []) as unknown as Sale[];
    complete.push(...page.filter((row) => receipts.has(receiptIdentity(row).key)));
    if (page.length < pageSize) break;
  }
  return [...rows.filter((row) => row.occurred_at !== cutoff), ...complete];
}

function paymentLabel(method: string) {
  if (method === "cash") return "Tunai";
  if (method === "qris_static" || method === "qris_provider") return "QRIS";
  return "Lainnya / gabungan";
}

export function SalesView({
  locationId,
  master = false,
  onOpenCart,
}: {
  locationId: string | null;
  master?: boolean;
  onOpenCart?: (locationId: string) => void;
}) {
  const [rows, setRows] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [totalsUnavailable, setTotalsUnavailable] = useState(false);
  const [historyLimited, setHistoryLimited] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [period, setPeriod] = useState<Period>("day");
  const [rollups, setRollups] = useState<Rollup[]>([]);
  const [productRecap, setProductRecap] = useState<ProductRecap[]>([]);
  const [recapError, setRecapError] = useState(false);
  const [cartPerformance, setCartPerformance] = useState<CartPerformance[]>([]);
  const [cartPerformanceError, setCartPerformanceError] = useState(false);
  const [showTransactions, setShowTransactions] = useState(!master);
  const [displayTimeZone, setDisplayTimeZone] = useState("Asia/Jakarta");
  const lastUpdatedRef = useRef<Date | null>(null);
  const requestIdRef = useRef(0);
  const load = useCallback(async (quiet = false): Promise<void> => {
    const requestId = ++requestIdRef.current;
    if (quiet) setRefreshing(true);
    else {
      setLoading(true);
      setRows([]);
      setRollups([]);
      setProductRecap([]);
      setRecapError(false);
      setTotalsUnavailable(true);
      setLastUpdatedAt(null);
      lastUpdatedRef.current = null;
    }
    setError("");
    try {
      const db = createClient();
      let reportTimeZone = "Asia/Jakarta";
      if (locationId) {
        const { data: location } = await db.from("locations").select("timezone").eq("id", locationId).maybeSingle();
        reportTimeZone = location?.timezone ?? reportTimeZone;
      }
      if (requestId !== requestIdRef.current) return;
      setDisplayTimeZone(reportTimeZone);
      const start = periodStart(period, reportTimeZone);
      let query = db.from("sales")
        .select(saleFields)
        .gte("occurred_at", start.toISOString())
        .order("occurred_at", { ascending: false })
        .order("external_id", { ascending: false })
        .order("id")
        .limit(historyRowLimit + 1);
      if (locationId) query = query.eq("location_id", locationId);
      const [salesResult, rollupResult, productResult, cartPerformanceResult] = await Promise.all([
        query,
        db.rpc("get_sales_rollup", { p_location_id: locationId, p_period: period }),
        master && period === "day"
          ? Promise.resolve({ data: [], error: null })
          : db.rpc("get_sales_product_recap", { p_location_id: locationId, p_period: period }),
        period === "day" || !master
          ? Promise.resolve({ data: [], error: null })
          : db.rpc("get_cart_sales_performance", { p_period: period }),
      ]);
      if (requestId !== requestIdRef.current) return;
      if (!salesResult.error) {
        const salesRows = (salesResult.data ?? []) as unknown as Sale[];
        const history = await completeHistoryRows(db, locationId, salesRows);
        if (requestId !== requestIdRef.current) return;
        setHistoryLimited(salesRows.length > historyRowLimit);
        setRows(history);
      }
      if (!rollupResult.error) {
        setTotalsUnavailable(false);
        setRollups(((rollupResult.data ?? []) as Rollup[]).map((row) => ({
          ...row,
          revenue: Number(row.revenue),
          cogs: Number(row.cogs),
          cups: Number(row.cups),
          cash: Number(row.cash),
          qris: Number(row.qris),
        })));
      }
      setProductRecap(productResult.error ? [] : ((productResult.data ?? []) as ProductRecap[]).map((row) => ({
        ...row,
        cups: Number(row.cups),
        revenue: Number(row.revenue),
        previous_cups: Number(row.previous_cups ?? 0),
        previous_revenue: Number(row.previous_revenue ?? 0),
      })));
      setRecapError(Boolean(productResult.error));
      setCartPerformance(cartPerformanceResult.error ? [] : ((cartPerformanceResult.data ?? []) as CartPerformance[]).map((row) => ({
        ...row,
        cups: Number(row.cups),
        revenue: Number(row.revenue),
        previous_revenue: Number(row.previous_revenue),
        active_days: Number(row.active_days),
      })));
      setCartPerformanceError(Boolean(cartPerformanceResult.error));
      if (rollupResult.error || salesResult.error) {
        setError(lastUpdatedRef.current
          ? "Pembaruan belum lengkap. Sebagian angka memakai data terakhir."
          : "Sebagian data penjualan belum dapat dimuat.");
      } else {
        const updatedAt = new Date();
        lastUpdatedRef.current = updatedAt;
        setLastUpdatedAt(updatedAt);
      }
    } catch {
      if (requestId !== requestIdRef.current) return;
      setError(lastUpdatedRef.current
        ? "Pembaruan belum berhasil. Angka memakai data terakhir."
        : "Penjualan belum dapat dimuat.");
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [locationId, master, period]);

  useEffect(() => {
    void load();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    const interval = window.setInterval(refreshWhenVisible, period === "day" ? 15_000 : 60_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      requestIdRef.current += 1;
    };
  }, [load, period]);

  const refreshLabel = lastUpdatedAt
    ? `Diperbarui ${lastUpdatedAt.toLocaleTimeString("id-ID", { timeZone: displayTimeZone, hour: "2-digit", minute: "2-digit" })}`
    : "Belum diperbarui";
  const summary = useMemo(
    () =>
      rollups.reduce(
        (value, row) => ({
          cups: value.cups + row.cups,
          revenue: value.revenue + row.revenue,
          cogs: value.cogs + Number(row.cogs),
          cash: value.cash + row.cash,
          qris: value.qris + row.qris,
        }),
        { cups: 0, revenue: 0, cogs: 0, cash: 0, qris: 0 },
      ),
    [rollups],
  );
  const otherPayments = summary.revenue - summary.cash - summary.qris;
  const receiptGroups = useMemo(() => {
    const groups = new Map<string, ReceiptGroup>();
    for (const row of rows) {
      const identity = receiptIdentity(row);
      const group = groups.get(identity.key) ?? { ...identity, rows: [] };
      group.rows.push(row);
      groups.set(identity.key, group);
    }
    return [...groups.values()];
  }, [rows]);
  const filteredReceipts = useMemo(() => {
    const search = historySearch.trim().toLocaleLowerCase("id-ID");
    return receiptGroups.filter((receipt) => !search || [receipt.reference ?? "", ...receipt.rows.map((row) => row.recipes?.name ?? "")].join(" ").toLocaleLowerCase("id-ID").includes(search));
  }, [receiptGroups, historySearch]);
  const visibleReceipts = !master && !showAllHistory ? filteredReceipts.slice(0, 5) : filteredReceipts;
  const metricValue = (value: number, currency = true) => loading || totalsUnavailable ? "—" : currency ? money.format(value) : String(value);

  const chart = useMemo(
    () => rollups.map((row) => ({
      label: period === "day"
        ? `${row.bucket.slice(11, 13)}.00`
        : (() => {
            const date = safeDate(row.bucket.includes("T") ? row.bucket : `${row.bucket}T00:00:00`);
            return date ? date.toLocaleDateString("id-ID", { timeZone: displayTimeZone, day: "2-digit", month: "short" }) : "—";
          })(),
      value: row.revenue,
      cups: row.cups,
    })),
    [displayTimeZone, period, rollups],
  );
  const max = Math.max(1, ...chart.map((entry) => entry.value));
  const periodLabel = period === "day" ? "hari ini" : period === "week" ? "7 hari" : "bulan ini";
  const soldProducts = productRecap.filter((product) => product.cups > 0);
  const rankedMenu = master ? [] : [...soldProducts].sort((a, b) =>
    b.cups - a.cups || a.product_name.localeCompare(b.product_name, "id"),
  );
  const topProducts = soldProducts.slice(0, 5);
  const currentProductCups = productRecap.reduce((total, product) => total + product.cups, 0);
  const currentProductRevenue = productRecap.reduce((total, product) => total + product.revenue, 0);
  const previousRevenue = productRecap.reduce((total, product) => total + product.previous_revenue, 0);
  const revenueTrend = previousRevenue > 0
    ? ((currentProductRevenue - previousRevenue) / previousRevenue) * 100
    : currentProductRevenue > 0 ? null : 0;
  const bestDay = period === "day" || !chart.length
    ? null
    : chart.reduce((best, entry) => entry.value > best.value ? entry : best, chart[0]);
  const minimumActiveDays = period === "week" ? 2 : 5;
  const qualifiedCartDailyRevenue = cartPerformance
    .filter((cart) => cart.active_days >= minimumActiveDays)
    .map((cart) => cart.revenue / cart.active_days)
    .sort((a, b) => a - b);
  const medianCartDailyRevenue = qualifiedCartDailyRevenue.length
    ? qualifiedCartDailyRevenue.length % 2
      ? qualifiedCartDailyRevenue[Math.floor(qualifiedCartDailyRevenue.length / 2)]
      : (qualifiedCartDailyRevenue[qualifiedCartDailyRevenue.length / 2 - 1] + qualifiedCartDailyRevenue[qualifiedCartDailyRevenue.length / 2]) / 2
    : 0;
  const maxCartRevenue = Math.max(1, ...cartPerformance.map((cart) => cart.revenue));
  const visibleCartPerformance = cartPerformance.length <= 6
    ? cartPerformance
    : [...cartPerformance.slice(0, 3), ...cartPerformance.slice(-3)];
  const productPalette = ["#52623e", "#dc6938", "#9caa7d", "#c8aa70", "#e1cdb0"];
  let productShareCursor = 0;
  const productDonut = topProducts.length
    ? `conic-gradient(${[
        ...topProducts.map((product, index) => {
          const start = productShareCursor;
          productShareCursor += currentProductCups ? (product.cups / currentProductCups) * 100 : 0;
          return `${productPalette[index]} ${start}% ${productShareCursor}%`;
        }),
        `#ecece8 ${productShareCursor}% 100%`,
      ].join(", ")})`
    : "#ecece8";
  const historyPanel = showTransactions ? <article className={styles.panel}>
        <h2>{master ? "Riwayat seluruh lokasi" : "Struk & item terbaru"} · {periodLabel}</h2>
        <p className={styles.historyNote}>{historyLimited ? "Menampilkan transaksi terbaru dalam periode ini." : `Menampilkan ${receiptGroups.length} transaksi.`}</p>
        <label className={styles.searchField}>Cari di daftar ini
          <input type="search" value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} placeholder="Nomor struk atau nama minuman" />
        </label>
        <div className={`${styles.receiptCards} ${master ? styles.masterReceiptCards : ""}`}>
          {loading ? <p className={styles.empty}>Memuat riwayat penjualan…</p> : visibleReceipts.length ? visibleReceipts.map((receipt) => {
            const total = receipt.rows.reduce((sum, row) => sum + Number(row.total), 0);
            const cups = receipt.rows.reduce((sum, row) => sum + Number(row.quantity), 0);
            const methods = [...new Set(receipt.rows.map((row) => paymentLabel(row.payment_method)))];
            return <details className={styles.receiptCard} key={receipt.key}>
              <summary>
                <span className={styles.receiptIdentity}><strong>{receipt.displayReference ? `Struk #${receipt.displayReference}` : receipt.rows[0].recipes?.name ?? "Penjualan"}</strong><small>{formatSaleTime(receipt.rows[0].occurred_at, period, displayTimeZone)}{master ? ` · ${receipt.rows[0].locations?.code ?? "Lokasi"}` : ""}</small></span>
                <span className={styles.receiptAmount}><strong>{money.format(total)}</strong><small>{cups} gelas tercatat</small></span>
              </summary>
              <div className={styles.receiptBody}>
                <p className={styles.paymentBadge}>{methods.join(" · ")}</p>
                {receipt.rows.map((row) => <div className={styles.receiptLine} key={row.id}><span>{row.quantity} × {row.recipes?.name ?? "Produk"}</span><strong>{money.format(Number(row.total))}</strong></div>)}
                <button type="button" className={styles.moreHistory} onClick={(event) => {
                  const detail = event.currentTarget.closest("details");
                  if (!detail) return;
                  detail.open = false;
                  detail.querySelector("summary")?.focus();
                }}>
                  <span aria-hidden="true">←</span> Kembali ke daftar struk
                </button>
              </div>
            </details>;
          }) : <p className={styles.empty}>{rows.length ? "Tidak ada hasil dalam daftar ini." : error ? "Riwayat belum tersedia. Coba muat ulang." : "Belum ada penjualan untuk periode ini."}</p>}
        </div>
        {!master && filteredReceipts.length > 5 ? <button type="button" className={styles.moreHistory} onClick={() => setShowAllHistory((open) => !open)}>{showAllHistory ? "Ringkas daftar" : "Lihat lebih banyak"}</button> : null}
        {master ? <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>WAKTU</th>
                {master ? <th>LOKASI</th> : null}
                <th>PRODUK</th>
                <th>CUP</th>
                <th>PEMBAYARAN</th>
                <th>OMZET</th>
                <th>COGS</th>
              </tr>
            </thead>
            <tbody>
              {filteredReceipts.flatMap((receipt) => receipt.rows).map((row) => (
                <tr key={row.id}>
                  <td>
                    {formatSaleTime(row.occurred_at, period, displayTimeZone)}
                  </td>
                  {master ? <td>{row.locations?.code ?? "—"}</td> : null}
                  <td>{row.recipes?.name ?? "Produk"}</td>
                  <td>{row.quantity}</td>
                  <td>
                    {paymentLabel(row.payment_method)}
                  </td>
                  <td>{money.format(row.total)}</td>
                  <td>{money.format(row.cogs)}</td>
                </tr>
              ))}
              {!loading && !rows.length ? (
                <tr>
                  <td colSpan={master ? 7 : 6}>
                    <div className={styles.empty}>
                      Belum ada penjualan untuk {periodLabel}.
                    </div>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div> : null}
      </article> : null;
  const periodControls = (<div className={styles.periods} aria-label="Periode laporan">
        {(["day", "week", "month"] as Period[]).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={period === value}
            onClick={() => {
              if (value === period) return;
              setLoading(true);
              setPeriod(value);
            }}
          >
            {value === "day" ? "Hari ini" : value === "week" ? "7 hari" : "Bulan ini"}
          </button>
        ))}
      </div>);
  const salesMetrics = (<section className={styles.metrics}>
        <article className={styles.metric}>
          <span>{master ? `OMZET TERCATAT · ${periodLabel.toUpperCase()}` : "Omzet tercatat"}</span>
          <strong>{metricValue(summary.revenue)}</strong>
        </article>
        <article className={styles.metric}>
          <span>{master ? `GELAS TERCATAT · ${periodLabel.toUpperCase()}` : "Gelas tercatat"}</span>
          <strong>{metricValue(summary.cups, false)}</strong>
        </article>
        {master ? <article className={styles.metric}>
          <span>COGS TERJUAL</span>
          <strong>{metricValue(summary.cogs)}</strong>
        </article> : null}
        {master ? <article className={styles.metric}>
          <span>LABA KOTOR</span>
          <strong>
            {metricValue(summary.revenue - summary.cogs)}
          </strong>
        </article> : null}
      </section>);
  const reportRefresh = (
    <div className={styles.reportRefresh}>
      <small aria-live="polite">{loading ? "Memuat penjualan…" : refreshLabel}</small>
      <button type="button" onClick={() => void load(true)} disabled={loading || refreshing}>
        {refreshing ? "Memuat…" : "Muat ulang"}
      </button>
    </div>
  );
  const reportWarning = !loading && (error || totalsUnavailable) ? (
    <p className={styles.warning} role="status">{error || "Total penjualan belum tersedia."}</p>
  ) : null;
  const chartPanel = (
    <article className={`${styles.panel} ${styles.chartPanel}`}>
      <div className={styles.chartHead}>
        <div>
          <h2>{period === "day" ? "Penjualan per jam" : "Penjualan per hari"}</h2>
          <div className={styles.sub}>
            Hanya waktu yang memiliki transaksi.
          </div>
        </div>
        {!loading && chart.length ? (
          <span className={styles.chartCount}>
            {chart.length} {period === "day" ? "jam" : "hari"} aktif
          </span>
        ) : null}
      </div>
      {loading ? (
        <div className={styles.chartEmpty}>Memuat penjualan…</div>
      ) : totalsUnavailable ? <div className={styles.chartEmpty}>Grafik belum dapat dimuat. Total periode tidak tersedia.</div> : chart.length ? (
        <div className={styles.chartViewport}>
          <div className={styles.chart}>
            {chart.map((entry) => (
              <div className={styles.barGroup} key={entry.label}>
                <strong>{compactMoney.format(entry.value)}</strong>
                <span
                  className={styles.bar}
                  style={{
                    height: `${Math.max(14, (entry.value / max) * 128)}px`,
                  }}
                  title={`${entry.label} · ${money.format(entry.value)} · ${entry.cups} cup`}
                />
                <small>{entry.label}</small>
                <em>{entry.cups} cup</em>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.chartEmpty}>
          <strong>Belum ada penjualan</strong>
          <span>Grafik akan muncul setelah transaksi pertama masuk.</span>
        </div>
      )}
      {!master ? <div className={styles.costSummary}><span>Biaya pokok terjual <strong>{metricValue(summary.cogs)}</strong></span><span>Laba kotor <strong>{metricValue(summary.revenue - summary.cogs)}</strong></span><small>Laba kotor belum dikurangi biaya operasional.</small></div> : null}
    </article>
  );
  const periodRecap = (period !== "day" ? (
        <section className={styles.recapGrid}>
          <article className={styles.panel}>
            <div className={styles.chartHead}>
              <div>
                <h2>{master ? "Produk terlaris" : "Porsi penjualan per menu"}</h2>
                <div className={styles.sub}>Berdasarkan jumlah cup · {periodLabel}</div>
              </div>
              {topProducts.length ? <span className={styles.chartCount}>{topProducts.length} PRODUK</span> : null}
            </div>
            {loading ? (
              <div className={styles.recapEmpty}>Memuat produk…</div>
            ) : recapError ? (
              <div className={styles.recapEmpty}>Recap produk belum dapat dimuat.</div>
            ) : topProducts.length ? (
              <div className={styles.productRecapBody}>
                <div
                  className={styles.donut}
                  style={{ background: productDonut }}
                  role="img"
                  aria-label={`Komposisi ${topProducts.map((product) => `${product.product_name} ${product.cups} cup`).join(", ")}`}
                >
                  <div><strong>{currentProductCups}</strong><span>CUP BERSIH</span></div>
                </div>
                <div className={styles.productList}>
                  {topProducts.map((product, index) => {
                    const share = currentProductCups ? (product.cups / currentProductCups) * 100 : 0;
                    return (
                      <div className={styles.productRow} key={product.product_name}>
                        <span className={styles.productDot} style={{ background: productPalette[index] }} />
                        <div className={styles.productInfo}>
                          <div><strong>{product.product_name}</strong><span>{product.cups} cup · {money.format(product.revenue)}</span></div>
                          <div className={styles.productTrack}><span style={{ width: `${share}%` }} /></div>
                        </div>
                        <b>{share.toFixed(0)}%</b>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className={styles.recapEmpty}>Belum ada produk terjual untuk {periodLabel}.</div>
            )}
          </article>
          <article className={styles.panel}>
            <h2>Ringkasan tren</h2>
            <div className={styles.sub}>Dibanding periode sebelumnya pada durasi yang sama.</div>
            <div className={styles.trendList}>
              <div>
                <span>PERUBAHAN OMZET</span>
                <strong className={revenueTrend !== null && revenueTrend < 0 ? styles.trendDown : styles.trendUp}>
                  {loading ? "—" : revenueTrend === null ? "Baru" : `${revenueTrend >= 0 ? "+" : ""}${revenueTrend.toFixed(0)}%`}
                </strong>
                <small>Omzet bersih sebelumnya {money.format(previousRevenue)}</small>
              </div>
              <div>
                <span>HARI TERBAIK</span>
                <strong>{loading ? "—" : bestDay?.label ?? "Belum ada"}</strong>
                <small>{bestDay ? `${bestDay.cups} cup · ${money.format(bestDay.value)}` : "Menunggu transaksi"}</small>
              </div>
            </div>
          </article>
        </section>
      ) : null);
  if (!master) {
    return (
      <div className={`${styles.wrap} ${styles.operatorWrap}`}>
        <div className={styles.reportPeriod}>
          {periodControls}
          <p className={styles.reportDate}>{formatReportDates(period, displayTimeZone)}</p>
        </div>
        {salesMetrics}
        {reportWarning}
        <article className={styles.panel}>
          <h2>Menu terlaris</h2>
          <p className={styles.sub}>Diurutkan dari jumlah gelas terjual setelah pengembalian dana.</p>
          {loading ? (
            <p className={styles.menuNotice}>Memuat penjualan…</p>
          ) : recapError || (totalsUnavailable && !soldProducts.length) ? (
            <p className={styles.menuNotice}>Daftar penjualan belum bisa dimuat.</p>
          ) : rankedMenu.length ? (
            <ol className={styles.menuList}>
              {rankedMenu.map((product) => (
                <li className={styles.menuRow} key={product.product_name}>
                  <span className={styles.menuName}><strong>{product.product_name}</strong>
                    {product.cups === rankedMenu[0].cups && <small>Terlaris</small>}
                  </span>
                  <div><strong>{product.cups} gelas</strong><small>{money.format(product.revenue)}</small></div>
                </li>
              ))}
            </ol>
          ) : (
            <p className={styles.menuNotice}>{summary.cups > 0 && !totalsUnavailable ? "Semua gelas yang terjual pada periode ini sudah direfund." : "Belum ada menu terjual untuk periode ini."}</p>
          )}
        </article>
        <details className={styles.reportDetails}>
          <summary>Riwayat struk</summary>
          <div className={styles.reportDetailsBody}>{historyPanel}</div>
        </details>
        <details className={styles.reportDetails}>
          <summary>Pembayaran dan grafik</summary>
          <div className={styles.reportDetailsBody}>
            <article className={styles.panel}>
              <div className={styles.operatorPayments}>
                <span>Tunai <strong>{metricValue(summary.cash)}</strong></span>
                <span>QRIS <strong>{metricValue(summary.qris)}</strong></span>
                {!loading && !totalsUnavailable && otherPayments !== 0 ? (
                  <span>Lainnya <strong>{metricValue(otherPayments)}</strong></span>
                ) : null}
              </div>
              {!loading && !totalsUnavailable && otherPayments !== 0 ? (
                <p className={styles.warning}>Cocokkan pembayaran lainnya dengan admin sebelum tutup hari.</p>
              ) : null}
            </article>
            {chartPanel}
            {periodRecap}
          </div>
        </details>
        {reportRefresh}
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      {periodControls}
      {salesMetrics}
      {reportWarning}
      {reportRefresh}
      {master && period === "day" ? (
        <button className={styles.recapHint} type="button" onClick={() => setPeriod("week")}>
          <span>Recap produk & tren tersedia</span>
          <strong>Lihat laporan mingguan</strong>
        </button>
      ) : null}

      <section className={styles.grid}>
        {chartPanel}
        {master ? <article className={styles.panel}>
          <h2>Metode pembayaran</h2>
          <div className={styles.sub}>
            Cocokkan total QRIS dengan konfirmasi pembayaran.
          </div>
          <div className={styles.mix}>
            <div className={styles.mixRow}>
              <span>Tunai</span>
              <strong>{metricValue(summary.cash)}</strong>
            </div>
            <div className={styles.mixRow}>
              <span>QRIS</span>
              <strong>{metricValue(summary.qris)}</strong>
            </div>
            <div className={`${styles.mixRow} ${otherPayments !== 0 ? styles.paymentAttention : ""}`}>
              <span>Lainnya / gabungan</span>
              <strong>{metricValue(otherPayments)}</strong>
            </div>
          </div>
          {!loading && !totalsUnavailable && otherPayments !== 0 ? <p className={styles.warning}>Ada pembayaran yang belum dipisahkan ke tunai atau QRIS. Periksa bersama Master sebelum tutup hari.</p> : null}
        </article> : null}
      </section>
      {periodRecap}
      {master && period !== "day" ? (
        <article className={styles.panel}>
          <div className={styles.chartHead}>
            <div>
              <h2>Performa cart</h2>
              <div className={styles.sub}>Perbandingan seluruh cart aktif · {periodLabel}</div>
            </div>
            {!loading && qualifiedCartDailyRevenue.length ? <span className={styles.chartCount}>MEDIAN/HARI {compactMoney.format(medianCartDailyRevenue)}</span> : null}
          </div>
          {loading ? (
            <div className={styles.recapEmpty}>Memuat performa cart…</div>
          ) : cartPerformanceError ? (
            <div className={styles.recapEmpty}>Performa cart belum dapat dimuat.</div>
          ) : cartPerformance.length ? (
            <div className={styles.cartList}>
              {visibleCartPerformance.map((cart) => {
                const rank = cartPerformance.findIndex((item) => item.location_id === cart.location_id) + 1;
                const dailyRevenue = cart.active_days ? cart.revenue / cart.active_days : 0;
                const comparedToMedian = medianCartDailyRevenue ? dailyRevenue / medianCartDailyRevenue : 0;
                const status = cart.active_days < minimumActiveDays
                  ? "Data belum cukup"
                  : comparedToMedian >= 1.2
                    ? "Di atas median"
                    : comparedToMedian < 0.7
                      ? "Perlu perhatian"
                      : "Stabil";
                const trend = cart.previous_revenue > 0
                  ? ((cart.revenue - cart.previous_revenue) / cart.previous_revenue) * 100
                  : cart.revenue > 0 ? null : 0;
                return (
                  <button className={styles.cartRow} key={cart.location_id} type="button" onClick={() => onOpenCart?.(cart.location_id)}>
                    <span className={styles.productRank}>{rank}</span>
                    <div className={styles.cartInfo}>
                      <div><strong>{cart.location_code} · {cart.location_name}</strong><span>{cart.cups} cup</span></div>
                      <div className={styles.productTrack}><span style={{ width: `${(cart.revenue / maxCartRevenue) * 100}%` }} /></div>
                    </div>
                    <div className={styles.cartRevenue}><strong>{money.format(cart.revenue)}</strong><small>{cart.active_days} hari aktif · {trend === null ? "baru" : `${trend >= 0 ? "+" : ""}${trend.toFixed(0)}%`}</small></div>
                    <span className={`${styles.performanceStatus} ${status === "Perlu perhatian" || status === "Data belum cukup" ? styles.performanceLow : ""}`}>{status}</span>
                    <span className={styles.cartOpen}>Buka gerobak</span>
                  </button>
                );
              })}
              {cartPerformance.length > 6 ? <div className={styles.cartSummary}>Menampilkan 3 cart teratas dan 3 cart terbawah dari {cartPerformance.length} cart aktif.</div> : null}
            </div>
          ) : (
            <div className={styles.recapEmpty}>Belum ada cart aktif untuk dibandingkan.</div>
          )}
        </article>
      ) : null}
      {master ? (
        <button className={styles.transactionToggle} type="button" aria-expanded={showTransactions} onClick={() => setShowTransactions((visible) => !visible)}>
          <span>Detail transaksi seluruh lokasi</span>
          <strong>{showTransactions ? "Tutup detail" : "Lihat transaksi"}</strong>
        </button>
      ) : null}
      {master ? historyPanel : null}
    </div>
  );
}

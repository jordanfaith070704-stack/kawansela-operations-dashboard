"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { paymentBreakdown, type Payment } from "@/lib/operator-payments";
import { OperatorPaymentReport } from "./operator-payments";
import { ReceiptPayment } from "./receipt-payment";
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

function formatSaleTime(value: string, period: Period | "archive", timeZone: string) {
  const date = safeDate(value);
  if (!date) return "—";
  return period === "day"
    ? date.toLocaleTimeString("id-ID", { timeZone, hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString("id-ID", { timeZone, day: "2-digit", month: "short", year: period === "archive" ? "numeric" : undefined, hour: "2-digit", minute: "2-digit" });
}

function receiptIdentity(sale: Sale) {
  const match = sale.external_id?.match(/^(.+):receipt:(.+):line:.+$/);
  if (!match) {
    const legacy = sale.external_id?.match(/^kasir:([0-9a-f-]{36})$/i)?.[1];
    return { key: sale.id, reference: legacy ?? null, displayReference: legacy?.slice(-8).toUpperCase() ?? null };
  }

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
  requireComplete = false,
  signal?: AbortSignal,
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
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) {
      if (requireComplete) throw error;
      return rows.filter((row) => row.occurred_at !== cutoff);
    }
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

function groupReceipts(rows: Sale[]) {
  const groups = new Map<string, ReceiptGroup>();
  for (const row of rows) {
    const identity = receiptIdentity(row);
    const group = groups.get(identity.key) ?? { ...identity, rows: [] };
    group.rows.push(row);
    groups.set(identity.key, group);
  }
  return [...groups.values()];
}

function ReceiptCard({ receipt, master, period, timeZone, onSaved }: {
  receipt: ReceiptGroup;
  master: boolean;
  period: Period | "archive";
  timeZone: string;
  onSaved: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const detail = useRef<HTMLDetailsElement>(null);
  const first = receipt.rows[0];
  const total = receipt.rows.reduce((sum, row) => sum + Number(row.total), 0);
  const cups = receipt.rows.reduce((sum, row) => sum + Number(row.quantity), 0);
  const methods = [...new Set(receipt.rows.map(row => paymentLabel(row.payment_method)))];
  const native = first.external_id?.startsWith("kasir:");
  return <details ref={detail} className={styles.receiptCard} onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>
      <span className={styles.receiptIdentity}><strong>{receipt.displayReference ? `Struk #${receipt.displayReference}` : first.recipes?.name ?? "Penjualan"}</strong><small>{formatSaleTime(first.occurred_at, period, timeZone)}{master ? ` · ${first.locations?.code ?? "Lokasi"}` : ""}</small></span>
      <span className={styles.receiptAmount}><strong>{money.format(total)}</strong><small>{cups} gelas tercatat</small></span>
    </summary>
    <div className={styles.receiptBody}>
      <p className={styles.paymentBadge}>{methods.join(" · ")}</p>
      {receipt.rows.map(row => <div className={styles.receiptLine} key={row.id}><span>{row.quantity} × {row.recipes?.name ?? "Produk"}</span><strong>{money.format(Number(row.total))}</strong></div>)}
      {opened && native && <ReceiptPayment locationId={first.location_id} saleId={first.id} timeZone={timeZone} onSaved={onSaved} />}
      <button data-ui="back" type="button" className={styles.moreHistory} onClick={() => {
        if (!detail.current) return;
        detail.current.open = false;
        detail.current.querySelector("summary")?.focus();
      }}><span aria-hidden="true">←</span> Kembali ke daftar struk</button>
    </div>
  </details>;
}

function HistoricalReceiptLookup({ reference, locationId, master, timeZone, onSaved, currentKeys }: {
  reference: string;
  locationId: string | null;
  master: boolean;
  timeZone: string;
  onSaved: () => void;
  currentKeys: Set<string>;
}) {
  const [found, setFound] = useState<ReceiptGroup[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);

  const findReceipts = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    try {
      const db = createClient();
      // Only exact printed short codes and full UUIDs reach this query.
      // A server-side filter keeps unrelated carts and dates off the device.
      const suffix = reference.length === 8 ? `*${reference}` : reference;
      let query = db.from("sales").select(saleFields)
        .eq("source", "manual")
        .or(`external_id.like."kasir:receipt:${suffix}:line:*",external_id.like."kasir:${suffix}"`)
        .order("occurred_at", { ascending: false }).order("external_id", { ascending: false }).order("id")
        .limit(historyRowLimit + 1);
      if (locationId) query = query.eq("location_id", locationId);
      const { data, error: searchError } = await query;
      if (searchError) throw searchError;
      const rows = await completeHistoryRows(db, locationId, (data ?? []) as unknown as Sale[]);
      setFound(groupReceipts(rows));
    } catch {
      setError(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const older = found?.filter(group => !currentKeys.has(group.key));
  return <div className={styles.receiptLookup}>
    <button data-ui="compact" type="button" disabled={busy} onClick={() => void findReceipts()}>
      {busy ? "Mencari struk…" : `Cari #${reference.toUpperCase()} di semua tanggal`}
    </button>
    {error && <p role="status">Pencarian struk belum berhasil. Coba lagi.</p>}
    {found && !error && <>
      <p role="status">{!found.length ? "Nomor struk ini tidak ditemukan." : older?.length ? "Struk di luar daftar terbaru" : "Struk yang cocok sudah ditampilkan di daftar periode ini."}</p>
      {older?.map(receipt => <ReceiptCard key={receipt.key} receipt={receipt} master={master} period="archive" timeZone={timeZone} onSaved={() => { onSaved(); void findReceipts(); }} />)}
    </>}
  </div>;
}

function businessDateBounds(date: string, timeZone: string) {
  const midnight = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(midnight.valueOf()) || midnight.toISOString().slice(0, 10) !== date) {
    throw new Error("invalid business date");
  }
  // Cart-local midnight can be a different UTC date. Derive each boundary
  // separately so it remains correct if the cart's UTC offset changes.
  const clock = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  function zonedMidnight(nominal: number) {
    let estimate = nominal;
    for (let pass = 0; pass < 3; pass++) {
      const fields = Object.fromEntries(clock.formatToParts(estimate).map(part => [part.type, Number(part.value)]));
      const actual = Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second);
      if (actual === nominal) break;
      estimate += nominal - actual;
    }
    return new Date(estimate).toISOString();
  }
  return [zonedMidnight(midnight.valueOf()), zonedMidnight(midnight.valueOf() + 86_400_000)];
}

function DatedCartReceipts({ locationId, businessDate }: { locationId: string; businessDate: string }) {
  const [rows, setRows] = useState<Sale[]>([]);
  const [timeZone, setTimeZone] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [receiptRefreshError, setReceiptRefreshError] = useState(false);
  const boundary = useRef<{ start: string; end: string } | null>(null);
  const cursor = useRef<{ time: string; id: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const load = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const db = createClient();
      if (!boundary.current) {
        const { data, error } = await db.from("locations").select("timezone").eq("id", locationId)
          .abortSignal(controller.signal).single();
        if (controller.signal.aborted) return;
        if (error || !data?.timezone) throw new Error("timezone unavailable");
        const [start, end] = businessDateBounds(businessDate, data.timezone);
        boundary.current = { start, end };
        setTimeZone(data.timezone);
      }
      const { start, end } = boundary.current;
      let query = db.from("sales").select(saleFields).eq("location_id", locationId)
        .gte("occurred_at", start).lt("occurred_at", end)
        .order("occurred_at", { ascending: false }).order("id", { ascending: false })
        .limit(historyRowLimit + 1);
      if (cursor.current) {
        const { time, id } = cursor.current;
        query = query.or(`occurred_at.lt."${time}",and(occurred_at.eq."${time}",id.lt.${id})`);
      }
      const { data, error } = await query.abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (error) throw error;
      const page = (data ?? []) as unknown as Sale[];
      const complete = await completeHistoryRows(db, locationId, page, true);
      if (controller.signal.aborted) return;
      setRows(previous => {
        const unique = new Map(previous.map(row => [row.id, row]));
        for (const row of complete) unique.set(row.id, row);
        return [...unique.values()];
      });
      const last = page[historyRowLimit - 1];
      if (last) cursor.current = { time: last.occurred_at, id: last.id };
      setMore(page.length > historyRowLimit);
    } catch {
      if (!controller.signal.aborted) setError("Struk untuk tanggal ini belum dapat dimuat.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }, [businessDate, locationId]);

  useEffect(() => {
    heading.current?.focus();
    void load();
    return () => { request.current?.abort(); request.current = null; };
  }, [load]);

  const date = safeDate(`${businessDate}T12:00:00Z`);
  const label = date ? date.toLocaleDateString("id-ID", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }) : businessDate;
  return <div className={styles.wrap}><article className={styles.panel}>
    <h2 ref={heading} tabIndex={-1}>Struk · {label}</h2>
    {timeZone && <p className={styles.historyNote}>{new Intl.DateTimeFormat("id-ID", { timeZone, hour: "numeric", timeZoneName: "long" }).formatToParts(date ?? Date.now()).find(part => part.type === "timeZoneName")?.value}</p>}
    {error && <p role="alert" className={styles.warning}>{error}</p>}
    {receiptRefreshError && <p role="status">Metode bayar pada daftar belum diperbarui. Buka kembali rincian pembayaran untuk melihat riwayat terbaru.</p>}
    {busy && <p role="status">Memuat struk…</p>}
    {!busy && !error && !rows.length && <p className={styles.empty}>Tidak ada penjualan pada tanggal ini.</p>}
    <div className={styles.receiptCards}>{groupReceipts(rows).map(receipt => <ReceiptCard
      key={receipt.key} receipt={receipt} master={false} period="day" timeZone={timeZone}
      onSaved={async () => {
        // Refresh only this receipt so correcting an older page keeps the
        // operator on the same receipt with the rest of the day still loaded.
        try {
          const { data, error } = await createClient().from("sales").select(saleFields)
            .eq("location_id", locationId).in("id", receipt.rows.map(row => row.id));
          if (error || !data || data.length !== receipt.rows.length) throw new Error("receipt refresh");
          const updated = new Map((data as unknown as Sale[]).map(row => [row.id, row]));
          setReceiptRefreshError(false);
          setRows(previous => previous.map(row => updated.get(row.id) ?? row));
        } catch {
          setReceiptRefreshError(true);
        }
      }} />)}</div>
    {(more || error) && <button data-ui="compact" className={styles.moreHistory} type="button" disabled={busy} onClick={() => void load()}>
      {error ? "Coba lagi" : "Lihat struk sebelumnya"}
    </button>}
  </article></div>;
}

type SalesViewProps = {
  locationId: string | null;
  timeZone?: string;
  master?: boolean;
  initialHistoryOpen?: boolean;
  initialReceiptDate?: string;
  onOpenCart?: (locationId: string) => void;
};

export function SalesView(props: SalesViewProps) {
  if (props.initialReceiptDate && props.locationId) {
    return <DatedCartReceipts key={`${props.locationId}:${props.initialReceiptDate}`} locationId={props.locationId} businessDate={props.initialReceiptDate} />;
  }
  return <PeriodSalesReport {...props} />;
}

function PeriodSalesReport({ locationId, timeZone, master = false, initialHistoryOpen = false, onOpenCart }: SalesViewProps) {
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
  const [netPayments, setNetPayments] = useState<Payment[] | null>(null);
  const [productRecap, setProductRecap] = useState<ProductRecap[]>([]);
  const [recapError, setRecapError] = useState(false);
  const [cartPerformance, setCartPerformance] = useState<CartPerformance[]>([]);
  const [cartPerformanceError, setCartPerformanceError] = useState(false);
  const [showTransactions, setShowTransactions] = useState(!master);
  const [displayTimeZone, setDisplayTimeZone] = useState(timeZone || "Asia/Jakarta");
  const historyElement = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!initialHistoryOpen || !historyElement.current) return;
    historyElement.current.open = true;
    historyElement.current.querySelector("summary")?.focus();
  }, [initialHistoryOpen, locationId]);
  const lastUpdatedRef = useRef<Date | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const load = useCallback(async (quiet = false): Promise<void> => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    if (quiet) setRefreshing(true);
    else {
      setLoading(true);
      setRows([]);
      setRollups([]);
      setNetPayments(null);
      setProductRecap([]);
      // An interrupted initial request must not look like zero net sales.
      setRecapError(!master);
      setTotalsUnavailable(true);
      setLastUpdatedAt(null);
      lastUpdatedRef.current = null;
    }
    setError("");
    try {
      const db = createClient();
      let reportTimeZone = timeZone || "Asia/Jakarta";
      if (locationId && !timeZone) {
        const { data: location } = await db.from("locations").select("timezone").eq("id", locationId).abortSignal(controller.signal).maybeSingle();
        reportTimeZone = location?.timezone ?? reportTimeZone;
      }
      if (activeRequest.current !== controller) return;
      if (controller.signal.aborted) throw new Error("Report timed out");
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
      const params = { p_location_id: locationId, p_period: period };
      const [salesResult, reportResult, masterProducts, cartPerformanceResult] = await Promise.all([
        query.abortSignal(controller.signal),
        db.rpc(master ? "get_sales_rollup" : "get_operator_sales_report", params).abortSignal(controller.signal),
        master && period !== "day"
          ? db.rpc("get_sales_product_recap", params).abortSignal(controller.signal)
          : Promise.resolve({ data: [], error: null }),
        period === "day" || !master
          ? Promise.resolve({ data: [], error: null })
          : db.rpc("get_cart_sales_performance", { p_period: period }).abortSignal(controller.signal),
      ]);
      if (activeRequest.current !== controller) return;
      // A single operator snapshot covers the entire period, including older receipts.
      const report = reportResult.data;
      const reportFailed = Boolean(reportResult.error) || (!master && (
        report?.location !== locationId || report?.period !== period ||
        !Array.isArray(report?.buckets) || !Array.isArray(report?.products)
      ));
      const rollupResult = { data: master ? report : report?.buckets, error: reportFailed };
      const productResult = master ? masterProducts : { data: report?.products, error: reportFailed };
      if (!salesResult.error) {
        const salesRows = (salesResult.data ?? []) as unknown as Sale[];
        const history = await completeHistoryRows(db, locationId, salesRows, false, controller.signal);
        if (activeRequest.current !== controller) return;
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
      const missingRecap = Boolean(productResult.error) || !Array.isArray(productResult.data) ||
        productResult.data.some((row: ProductRecap) => !row || typeof row.product_name !== "string" ||
          row.cups == null || !Number.isSafeInteger(Number(row.cups)) ||
          row.revenue == null || !Number.isFinite(Number(row.revenue)));
      const products = missingRecap ? [] : (productResult.data as ProductRecap[]).map((row) => ({
        ...row,
        cups: Number(row.cups),
        revenue: Number(row.revenue),
        previous_cups: Number(row.previous_cups ?? 0),
        previous_revenue: Number(row.previous_revenue ?? 0),
      }));
      const payments = master || missingRecap ? null : paymentBreakdown(report.payments,
        products.reduce((sum, row) => sum + row.revenue, 0),
        (report.buckets as Rollup[]).reduce((sum, row) => sum + Number(row.revenue), 0));
      setProductRecap(products);
      setRecapError(missingRecap);
      setNetPayments(payments);
      if (!master && reportFailed) {
        setTotalsUnavailable(true);
        setRollups([]);
      }
      setCartPerformance(cartPerformanceResult.error ? [] : ((cartPerformanceResult.data ?? []) as CartPerformance[]).map((row) => ({
        ...row,
        cups: Number(row.cups),
        revenue: Number(row.revenue),
        previous_revenue: Number(row.previous_revenue),
        active_days: Number(row.active_days),
      })));
      setCartPerformanceError(Boolean(cartPerformanceResult.error));
      if (rollupResult.error || salesResult.error || (!master && (missingRecap || !payments)) || controller.signal.aborted) {
        setError(lastUpdatedRef.current
          ? "Pembaruan belum lengkap. Sebagian angka memakai data terakhir."
          : "Sebagian data penjualan belum dapat dimuat.");
      } else {
        const updatedAt = new Date();
        lastUpdatedRef.current = updatedAt;
        setLastUpdatedAt(updatedAt);
      }
    } catch {
      if (activeRequest.current !== controller) return;
      setError(lastUpdatedRef.current
        ? "Pembaruan belum berhasil. Angka memakai data terakhir."
        : "Penjualan belum dapat dimuat.");
    } finally {
      window.clearTimeout(timeout);
      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [locationId, timeZone, master, period]);

  useEffect(() => {
    void load();
    const refreshWhenVisible = () => {
      // A slow report can take longer than the refresh interval.
      if (document.visibilityState === "visible" && !activeRequest.current) void load(true);
    };
    const interval = window.setInterval(refreshWhenVisible, period === "day" ? 15_000 : 60_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      activeRequest.current?.abort();
      activeRequest.current = null;
    };
  }, [load, period]);

  const refreshAfterCorrection = useCallback(() => { void load(true); }, [load]);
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
  const receiptGroups = useMemo(() => groupReceipts(rows), [rows]);
  const receiptKeys = useMemo(() => new Set(receiptGroups.map(group => group.key)), [receiptGroups]);
  const receiptSearch = historySearch.trim().replace(/^#/, "").toLocaleLowerCase("id-ID");
  const searchableReference = /^(?:[a-f0-9]{8}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(receiptSearch);
  const filteredReceipts = useMemo(() => receiptGroups.filter(receipt =>
    !receiptSearch || [receipt.reference ?? "", ...receipt.rows.map(row => row.recipes?.name ?? "")].join(" ").toLocaleLowerCase("id-ID").includes(receiptSearch)
  ), [receiptGroups, receiptSearch]);
  const visibleReceipts = !master && !showAllHistory ? filteredReceipts.slice(0, 5) : filteredReceipts;
  const metricValue = (value: number, currency = true, unavailable = totalsUnavailable) =>
    loading || unavailable ? "—" : currency ? money.format(value) : String(value);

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
        <label className={styles.searchField}>Cari struk atau minuman
          <input type="search" value={historySearch} onChange={(event) => setHistorySearch(event.target.value)} placeholder="Nomor struk atau nama minuman" />
        </label>
        {searchableReference && <HistoricalReceiptLookup key={`${locationId ?? "all"}:${receiptSearch}`} reference={receiptSearch} locationId={locationId} master={master} timeZone={displayTimeZone} currentKeys={receiptKeys} onSaved={refreshAfterCorrection} />}
        <div className={styles.receiptCards}>
          {loading ? <p className={styles.empty}>Memuat riwayat penjualan…</p> : visibleReceipts.length ? visibleReceipts.map(receipt => (
            <ReceiptCard key={receipt.key} receipt={receipt} master={master} period={period} timeZone={displayTimeZone} onSaved={refreshAfterCorrection} />
          )) : <p className={styles.empty}>{historySearch.trim() ? "Tidak ada hasil dalam daftar periode ini." : error ? "Riwayat belum tersedia. Coba muat ulang." : "Belum ada penjualan untuk periode ini."}</p>}
        </div>
        {!master && filteredReceipts.length > 5 ? <button data-ui="compact" type="button" className={styles.moreHistory} onClick={() => setShowAllHistory((open) => !open)}>{showAllHistory ? "Ringkas daftar" : "Lihat lebih banyak"}</button> : null}
        {master ? <details className={styles.tableWrap}>
          <summary>Rincian per item dan harga pokok</summary>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>WAKTU</th>
                {master ? <th>LOKASI</th> : null}
                <th>PRODUK</th>
                <th>CUP</th>
                <th>PEMBAYARAN</th>
                <th>OMZET</th>
                <th>HPP</th>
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
        </details> : null}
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
  // Product recap deducts refunds like Kasir and Coach. The rollup keeps the
  // original receipt amounts for payment reconciliation and the time chart.
  const salesMetrics = (<section className={styles.metrics}>
        <article className={styles.metric}>
          <span>{master ? `Omzet bruto · ${periodLabel}` : "Omzet bersih"}</span>
          <strong data-long={!master && currentProductRevenue >= 10000000 || undefined}>{master ? metricValue(summary.revenue) : metricValue(currentProductRevenue, true, recapError)}</strong>
        </article>
        <article className={styles.metric}>
          <span>{master ? `Gelas tercatat · ${periodLabel}` : "Gelas terjual"}</span>
          <strong>{master ? metricValue(summary.cups, false) : metricValue(currentProductCups, false, recapError)}</strong>
        </article>
        {master ? <article className={styles.metric}>
          <span>HPP terjual</span>
          <strong>{metricValue(summary.cogs)}</strong>
        </article> : null}
        {master ? <article className={styles.metric}>
          <span>Laba kotor</span>
          <strong>
            {metricValue(summary.revenue - summary.cogs)}
          </strong>
        </article> : null}
      </section>);
  const reportRefresh = (
    <div className={styles.reportRefresh}>
      <small aria-live="polite">{loading ? "Memuat penjualan…" : refreshLabel}</small>
      <button data-ui="compact" type="button" onClick={() => void load(true)} disabled={loading || refreshing}>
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
            {master ? "Hanya waktu yang memiliki transaksi." : "Nilai struk sebelum pengembalian dana."}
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
                <div className={styles.sub}>Berdasarkan jumlah gelas · {periodLabel}</div>
              </div>
              {topProducts.length ? <span className={styles.chartCount}>{topProducts.length} PRODUK</span> : null}
            </div>
            {loading ? (
              <div className={styles.recapEmpty}>Memuat produk…</div>
            ) : recapError ? (
              <div className={styles.recapEmpty}>Rekap produk belum dapat dimuat.</div>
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
                  {loading || (!master && recapError) ? "—" : revenueTrend === null ? "Baru" : `${revenueTrend >= 0 ? "+" : ""}${revenueTrend.toFixed(0)}%`}
                </strong>
                <small>Omzet bersih sebelumnya {master ? money.format(previousRevenue) : metricValue(previousRevenue, true, recapError)}</small>
              </div>
              <div>
                <span>{master ? "HARI TERBAIK" : "HARI TERBAIK SEBELUM REFUND"}</span>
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
        <OperatorPaymentReport rows={netPayments} loading={loading} />
        {reportWarning}
        <article className={styles.panel}>
          <h2>Menu terlaris</h2>
          {loading ? (
            <p className={styles.menuNotice}>Memuat penjualan…</p>
          ) : recapError ? (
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
            <p className={styles.menuNotice}>{summary.cups > 0 && !totalsUnavailable ? "Semua gelas yang terjual pada periode ini sudah direfund." : "Belum ada penjualan bersih pada periode ini."}</p>
          )}
        </article>
        <details ref={historyElement} className={styles.reportDetails}>
          <summary>Riwayat struk</summary>
          <div className={styles.reportDetailsBody}>{historyPanel}</div>
        </details>
        <details className={styles.reportDetails}>
          <summary>Grafik dan omzet sebelum refund</summary>
          <div className={styles.reportDetailsBody}>
            <article className={styles.panel}>
              <div className={styles.operatorPayments}>
                <span>Total sebelum refund <strong>{metricValue(summary.revenue)}</strong></span>
                <span>Tunai <strong>{metricValue(summary.cash)}</strong></span>
                <span>QRIS <strong>{metricValue(summary.qris)}</strong></span>
                {!loading && netPayments?.map(p => p.gross - p.amount >= 0.5 ? (
                  <span key={p.method}>Refund {paymentLabel(p.method === "qris" ? "qris_static" : p.method)}
                    <strong>−{money.format(p.gross - p.amount)}</strong>
                  </span>
                ) : null)}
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
          <span>Rekap per menu dan tren penjualan</span>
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
              <div className={styles.sub}>Perbandingan seluruh gerobak aktif · {periodLabel}</div>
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

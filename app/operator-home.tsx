"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./operator-home.module.css";
import { OperatorActions } from "./operator-actions";
import { OperatorCashDay } from "./operator-cash-day";
import { OperatorDrinkStock, type DrinkStock } from "./operator-drink-stock";

type Destination = "Penjualan" | "Produksi" | "Stok" | "Tutup Hari";
type Props = { locationId: string; onNavigate?: (view: Destination) => void };
type RawStock = {
  item_id: string;
  quantity: number;
  safety_stock: number;
  par_level: number;
  inventory_items: {
    name: string;
    unit: string;
    category: string;
    operator_stock_tracked: boolean;
    operator_stock_unit: "L" | null;
  } | null;
};
type ProductSales = { product_name: string; cups: number; revenue: number; cash: number; qris: number };
type Sales = { cups: number; revenue: number; cash: number; qris: number; products: ProductSales[] };
type LoadErrors = { sales: boolean; drinks: boolean; stock: boolean };
const noErrors: LoadErrors = { sales: false, drinks: false, stock: false };
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });
const liters = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
const businessDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
});
const businessDayLabel = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta", dateStyle: "full",
});
function displayStockQuantity(item: RawStock) {
  const quantity = Number(item.quantity);
  if (item.inventory_items?.operator_stock_unit === "L") return `${liters.format(quantity / 1000)} L`;
  return item.inventory_items ? `${number.format(quantity)} ${item.inventory_items.unit}` : number.format(quantity);
}

function time(value: string | number) {
  return new Date(value).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " WIB";
}

export function OperatorHome({ locationId, onNavigate }: Props) {
  const [sales, setSales] = useState<Sales | null>(null);
  const [drinkStock, setDrinkStock] = useState<DrinkStock[] | null>(null);
  const [rawStock, setRawStock] = useState<RawStock[] | null>(null);
  const [errors, setErrors] = useState<LoadErrors>(noErrors);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [readAt, setReadAt] = useState<number | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const load = useCallback(async (replaceInFlight = false) => {
    if (controllerRef.current) {
      if (!replaceInFlight) return false;
      controllerRef.current.abort();
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestIdRef.current;
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    setRefreshing(true);
    setNow(Date.now());
    try {
      const db = createClient();
      // Let each section display as soon as its data is ready.
      const [, stockUpdated] = await Promise.all([
        (async () => {
          try {
            const result = await db.rpc("get_operator_daily_sales", { p_location_id: locationId }).abortSignal(controller.signal);
            if (result.error) throw result.error;
            if (requestId !== requestIdRef.current) return;
            const products = (result.data ?? []) as ProductSales[];
            const totals = products.reduce((total, row) => ({
              cups: total.cups + Number(row.cups),
              revenue: total.revenue + Number(row.revenue),
              cash: total.cash + Number(row.cash),
              qris: total.qris + Number(row.qris),
            }), { cups: 0, revenue: 0, cash: 0, qris: 0 });
            setSales({ ...totals, products });
            setErrors((previous) => ({ ...previous, sales: false }));
          } catch { if (requestId === requestIdRef.current) setErrors((previous) => ({ ...previous, sales: true })); }
        })(),
        (async () => {
          try {
            const result = await db.rpc("get_operator_drink_stock", { p_location_id: locationId }).abortSignal(controller.signal);
            if (result.error) throw result.error;
            if (requestId !== requestIdRef.current) return false;
            setDrinkStock((result.data ?? []) as DrinkStock[]);
            setErrors((previous) => ({ ...previous, drinks: false }));
            return true;
          } catch {
            if (requestId === requestIdRef.current) setErrors((previous) => ({ ...previous, drinks: true }));
            return false;
          }
        })(),
        (async () => {
          try {
            const result = await db.from("location_inventory").select("item_id,quantity,safety_stock,par_level,inventory_items(name,unit,category,operator_stock_tracked,operator_stock_unit)").eq("location_id", locationId).order("quantity").abortSignal(controller.signal);
            if (result.error) throw result.error;
            if (requestId !== requestIdRef.current) return;
            const rows = (result.data ?? []) as unknown as RawStock[];
            setRawStock(rows.filter((item) => item.inventory_items?.operator_stock_tracked !== false));
            setErrors((previous) => ({ ...previous, stock: false }));
          } catch { if (requestId === requestIdRef.current) setErrors((previous) => ({ ...previous, stock: true })); }
        })(),
      ]);
      if (requestId === requestIdRef.current) setReadAt(Date.now());
      return stockUpdated;
    } catch {
      if (requestId === requestIdRef.current) setErrors({ sales: true, drinks: true, stock: true });
      return false;
    } finally {
      window.clearTimeout(timeout);
      if (requestId === requestIdRef.current) {
        controllerRef.current = null;
        setRefreshing(false);
      }
    }
  }, [locationId]);

  useEffect(() => {
    setSales(null); setDrinkStock(null); setRawStock(null); setReadAt(null); setErrors(noErrors);
    void load();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    const interval = window.setInterval(refreshWhenVisible, 15_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      ++requestIdRef.current;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [load, locationId]);

  const availableStock = errors.drinks ? [] : drinkStock ?? [];
  const recipeVersions = (drinkStock ?? []).map((drink) => ({
    id: drink.recipe_version_id,
    name: drink.name,
    version: drink.recipe_version,
  }));
  const expiredProducts = availableStock.filter((drink) => drink.expired_batch_count > 0);
  const expiredCount = expiredProducts.reduce((total, drink) => total + drink.expired_batch_count, 0);
  const futureCount = availableStock.reduce((total, drink) => total + drink.future_batch_count, 0);
  const stockAlerts = (rawStock ?? []).filter((item) => Number(item.quantity) <= 0 || Number(item.quantity) <= Math.max(Number(item.safety_stock), Number(item.par_level)));
  const anyError = Object.values(errors).some(Boolean);
  const unknownStock = errors.stock || errors.drinks;

  const emptyStock = stockAlerts.filter((item) => Number(item.quantity) <= 0);
  const lowStock = stockAlerts.filter((item) => Number(item.quantity) > 0);
  const showAlerts = anyError || expiredCount > 0 || futureCount > 0 || stockAlerts.length > 0;

  return (
    <div className={`${styles.wrap} ${styles.home}`}>
      <time className={styles.homeBusinessDay} dateTime={businessDay.format(now)}>
        {businessDayLabel.format(now)} WIB
      </time>
      <OperatorDrinkStock stock={drinkStock} unavailable={errors.drinks}>
        {recipeVersions.length > 0 ? (
          <OperatorActions
            locationId={locationId}
            recipeVersions={recipeVersions}
            visibleKinds={["production"]}
            onCommitted={async () => {
              if (!await load(true)) throw new Error("Stok belum bisa diperbarui.");
            }}
          />
        ) : null}
      </OperatorDrinkStock>
      <section className={styles.homeSalesToday} aria-labelledby="operator-sales-today">
        <h2 id="operator-sales-today">Penjualan hari ini</h2>
        <div className={styles.homeMetrics}>
          <article className={styles.homeRevenueCompact}>
            <span>Omzet tercatat</span>
            <strong>{sales ? rupiah.format(sales.revenue) : "—"}</strong>
          </article>
          <article className={styles.homeMetricCompact}>
            <span>Gelas tercatat</span>
            <strong>{sales ? number.format(sales.cups) : "—"}</strong>
          </article>
        </div>
        {errors.sales ? (
          <p role="status">{sales ? "Menampilkan angka terakhir. Penjualan belum diperbarui." : "Penjualan belum bisa dimuat."}</p>
        ) : null}
        {sales?.products.length ? (
          <ul className={styles.homeSalesProducts}>
            {sales.products.map((product) => (
              <li key={product.product_name} className={styles.row}>
                <span>{product.product_name}</span>
                <strong>{number.format(product.cups)} gelas</strong>
              </li>
            ))}
          </ul>
        ) : sales && !errors.sales ? <p>Belum ada penjualan tercatat hari ini.</p> : null}
        {onNavigate ? (
          <button type="button" className={styles.homeReportLink} onClick={() => onNavigate("Penjualan")}>
            Lihat laporan penjualan <span aria-hidden="true">→</span>
          </button>
        ) : null}
      </section>
      <div className={styles.homeFreshness} aria-live="polite">
        <span>{refreshing ? "Memperbarui data…" : readAt ? `Diperiksa ${time(readAt)}` : anyError ? "Data belum berhasil dimuat." : "Memuat data lokasi…"}</span>
        {anyError ? (
          <button data-ui="compact" type="button" className={styles.taskButton} onClick={() => void load()} disabled={refreshing}>Perbarui</button>
        ) : null}
      </div>
      {showAlerts ? (
        <details className={styles.homeAlertDetails} aria-label="Perlu ditangani">
          <summary>
            <span className={styles.homeAlertSummary} aria-live="polite">
              {expiredCount > 0 ? <strong>{expiredCount} batch kedaluwarsa. Jangan dijual.</strong> : null}
              {unknownStock ? <span>Stok belum terverifikasi.</span> : null}
              {emptyStock.length > 0 ? <span>{emptyStock.length} bahan / kemasan habis.</span> : null}
              {lowStock.length > 0 ? <span>{lowStock.length} stok menipis.</span> : null}
              {futureCount > 0 ? <span>{futureCount} waktu batch perlu dicek.</span> : null}
              {errors.sales ? <span>Penjualan perlu diperbarui.</span> : null}
            </span>
            <span className={styles.homeDetailHint}>Detail</span>
          </summary>
          <div className={styles.homeAlertBody}>
            {anyError ? <div className={styles.homeAlertRow} role="alert"><div><strong>Sebagian data belum dapat diperbarui.</strong><p>{unknownStock ? "Status stok belum dapat dipastikan. Periksa kembali sebelum menyiapkan atau menjual minuman." : "Angka terakhir yang tersedia tetap ditampilkan. Coba perbarui lagi."}</p></div></div> : null}
            {expiredCount > 0 ? <div className={styles.homeAlertRow}><div><strong>Batch kedaluwarsa</strong><p>{expiredProducts.map((drink) => `${drink.name} · ${drink.expired_batch_count} batch`).join(", ")}. Pisahkan dan keluarkan dari stok setelah dibuang.</p></div>{onNavigate ? <button data-ui="compact" type="button" className={styles.taskButton} onClick={() => onNavigate("Stok")}>Buka stok</button> : null}</div> : null}
            {futureCount > 0 ? <div className={styles.homeAlertRow}><div><strong>Waktu produksi perlu dicek</strong><p>{futureCount} batch tercatat dengan waktu produksi yang belum tiba.</p></div></div> : null}
            {stockAlerts.map((item) => <div className={styles.homeAlertRow} key={item.item_id}><div><strong>{item.inventory_items?.name ?? "Bahan"} {Number(item.quantity) <= 0 ? "habis" : "menipis"}</strong><p>Sisa {displayStockQuantity(item)}. Periksa stok fisik dan kebutuhan bahan.</p></div><span className={Number(item.quantity) <= 0 ? styles.homeEmptyTag : styles.homeLowTag}>{Number(item.quantity) <= 0 ? "Habis" : "Menipis"}</span></div>)}
          </div>
        </details>
      ) : null}
      <OperatorCashDay compact locationId={locationId} onCommitted={() => { void load(); }} />
      <details className={styles.homeDetails} aria-label="Bahan dan kemasan">
        <summary><span>Bahan & kemasan</span><small>{rawStock ? `${rawStock.length} item` : "Belum dimuat"}</small></summary>
        <div className={styles.homeDetailsBody}>
          <p className={styles.homeSecondaryNote}>Jumlah sistem. Cocokkan dengan hitungan fisik.</p>
          {errors.stock ? <p className={styles.warning}>Stok belum diperbarui. Periksa jumlah fisik sebelum produksi.</p> : null}
          {!rawStock ? <p className={styles.empty}>{errors.stock ? "Data stok tidak tersedia." : "Memuat stok…"}</p> : rawStock.length ? rawStock.map((item) => <div className={styles.row} key={item.item_id}><div><strong>{item.inventory_items?.name ?? "Bahan"}</strong><small>{item.inventory_items?.category === "packaging" ? "Kemasan" : "Bahan produksi"}{Number(item.quantity) <= 0 ? " · Habis" : ""}</small></div><div className={styles.quantity}><strong>{displayStockQuantity(item)}</strong></div></div>) : <p className={styles.empty}>Belum ada stok tercatat. Catat bahan yang diterima melalui menu Stok.</p>}
        </div>
      </details>
      <details className={styles.homeDetails} aria-label="Rincian pembayaran penjualan">
        <summary><span>Rincian pembayaran</span><small>Tunai & QRIS</small></summary>
        <div className={styles.homeDetailsBody}>
          <div className={styles.row}><strong>Tunai</strong><span>{sales ? rupiah.format(sales.cash) : "—"}</span></div>
          <div className={styles.row}><strong>QRIS</strong><span>{sales ? rupiah.format(sales.qris) : "—"}</span></div>
          <p className={styles.homeSecondaryNote}>Jumlah gelas termasuk minuman gratis. Omzet sebelum pengembalian dana. {errors.sales ? "Angka belum berhasil diperbarui." : ""}</p>
        </div>
      </details>
    </div>
  );
}

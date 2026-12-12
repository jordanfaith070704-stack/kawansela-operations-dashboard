"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  OperatorRegister,
  type RegisterMenuItem,
  type RegisterOrder,
  type RegisterResult,
  type RegisterSale,
  type RegisterToday,
} from "./operator-register";

type CatalogRow = {
  id: string;
  name: string;
  selling_price: number;
};

type DrinkStockRow = { recipe_id: string; ready_cups: number };
type PackagingRow = { quantity: number; inventory_items: { sku: string } | null };
const packagingSkus = ["CUP-12OZ", "LID-12OZ"];
type SalesRow = { cups: number; revenue: number };
type SaleReceipt = { sale_id: string; request_id: string; total: number | string };
type OrderReceiptItem = { sale_id: string; recipe_id: string; quantity: number; unit_price: number; total: number };
type Snapshot = {
  menu: RegisterMenuItem[] | null;
  today: RegisterToday | null;
  catalogError: boolean;
  stockError: boolean;
  availablePackaging: number | null;
  packagingNotice: string | null;
  closedDate: string | null;
  salesError: boolean;
};

const initialSnapshot: Snapshot = {
  menu: null, closedDate: null, today: null, catalogError: false, stockError: false, availablePackaging: null, packagingNotice: null, salesError: false,
};

const confirmedSaleErrors: Record<string, string> = {
  "not authorized": "Akun ini belum bisa mencatat penjualan di lokasi ini.",
  "location is not active": "Lokasi ini sudah tidak aktif.",
  "invalid cashier order": "Periksa minuman, jumlah gelas, dan pembayaran.",
  "order request already used": "Nomor transaksi sudah digunakan. Periksa riwayat struk.",
  "invalid cashier sale": "Periksa minuman, jumlah gelas, dan pembayaran.",
  "sale request already used": "Transaksi ini sudah tercatat. Cek laporan sebelum mencoba lagi.",
  "this business date is already closed": "Kas sudah ditutup untuk hari ini.",
  "product is not available": "Menu ini sudah tidak tersedia.",
  "price changed": "Harga menu baru saja berubah. Periksa harga terbaru sebelum menyimpan.",
  "required cup and lid inventory is not configured": "Stok gelas atau tutup belum disiapkan. Periksa menu Stok.",
  "insufficient packaging": "Stok gelas atau tutup kurang. Cek bahan dan kemasan.",
  "insufficient fifo batch volume": "Stok minuman tidak cukup. Kurangi jumlah atau catat produksi.",
};

export function OperatorRegisterScreen({
  locationId,
  operatorId,
  timeZone,
  active = true,
  onOpenPackaging, onOpenProduction, onReviewClose,
}: {
  locationId: string;
  operatorId?: string;
  timeZone?: string;
  active?: boolean;
  onOpenPackaging?: () => void;
  onOpenProduction?: () => void;
  onReviewClose?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>(initialSnapshot);
  const readerRef = useRef<AbortController | null>(null);

  const load = useCallback(async (replaceInFlight = false) => {
    if (readerRef.current && !replaceInFlight) return;
    readerRef.current?.abort();
    const reader = new AbortController();
    readerRef.current = reader;
    if (replaceInFlight) {
      // On return from Stok / Tutup Hari or after a sale, don't admit another
      // order against the old stock while reading the new total.
      setSnapshot(current => ({ ...current, availablePackaging: null, packagingNotice: null }));
    }
    const timeout = window.setTimeout(() => reader.abort(), 12_000);
    try {
      const db = createClient();
      const readMenu = async () => {
        try {
          const [catalog, stock, packaging, closedDate] = await Promise.all([
            db.rpc("get_operator_menu_catalog", { p_location_id: locationId })
              .abortSignal(reader.signal),
            db.rpc("get_operator_drink_stock", { p_location_id: locationId }).abortSignal(reader.signal),
            db.from("location_inventory")
              .select("quantity,inventory_items!inner(sku)")
              .eq("location_id", locationId)
              .in("inventory_items.sku", packagingSkus)
              .abortSignal(reader.signal),
            readClosed(),
          ]);
          if (readerRef.current !== reader) return;

          const products = (catalog.data ?? []) as CatalogRow[];
          const catalogError = Boolean(catalog.error) || !Array.isArray(catalog.data) ||
            products.some(item => !item?.id || typeof item.name !== "string" ||
              item.selling_price == null || !Number.isFinite(Number(item.selling_price)) || Number(item.selling_price) < 0);
          const packagingBySku = new Map(
            ((packaging.data ?? []) as unknown as PackagingRow[]).map((row) => [
              row.inventory_items?.sku, row.quantity == null ? NaN : Math.max(0, Math.floor(Number(row.quantity))),
            ]),
          );
          const cups = packagingBySku.get("CUP-12OZ") ?? 0;
          const lids = packagingBySku.get("LID-12OZ") ?? 0;
          const availablePackaging = packaging.error || !Array.isArray(packaging.data) ||
            ![cups, lids].every(Number.isSafeInteger) ? null : Math.min(cups, lids);
          const stockByProduct = new Map(
            ((stock.data ?? []) as DrinkStockRow[]).map((row) => [row.recipe_id, row]),
          );
          const menu = (catalogError ? [] : products).map((item) => {
            const current = stockByProduct.get(item.id);
            const drinkCups = current?.ready_cups == null ? null : Number(current.ready_cups);
            return {
              id: item.id,
              name: item.name,
              price: Number(item.selling_price),
              drinkCups,
              availableCups: drinkCups !== null && availablePackaging !== null ? Math.min(drinkCups, availablePackaging) : null,
            };
          });

          const incomplete = Boolean(catalogError || stock.error || availablePackaging === null ||
            menu.some(item => item.drinkCups === null || !Number.isSafeInteger(item.drinkCups) || item.drinkCups < 0));
          const prepared = menu.reduce((sum, item) => sum + (item.drinkCups ?? 0), 0);
          setSnapshot((current) => ({
            ...current,
            menu: catalogError ? current.menu : menu,
            closedDate: closedDate === undefined ? current.closedDate : closedDate,
            catalogError,
            stockError: incomplete,
            availablePackaging: incomplete ? null : availablePackaging,
            packagingNotice: !incomplete && availablePackaging !== null && prepared > availablePackaging
              ? `Ada ${prepared} porsi di dapur. Kemasan tersisa ${cups} cup dan ${lids} tutup.`
              : null,
          }));
        } catch {
          if (readerRef.current === reader) {
            setSnapshot((current) => ({ ...current, catalogError: true, stockError: true }));
          }
        }
      };

      const readToday = async () => {
        try {
          const sales = await db.rpc("get_operator_daily_sales", { p_location_id: locationId }).abortSignal(reader.signal);
          if (readerRef.current !== reader) return;

          const today = ((sales.data ?? []) as SalesRow[]).reduce(
            (sum, row) => ({
              cups: sum.cups + Number(row.cups),
              revenue: sum.revenue + Number(row.revenue),
            }),
            { cups: 0, revenue: 0 },
          );
          const salesError = Boolean(sales.error) || !Array.isArray(sales.data) ||
            !Number.isSafeInteger(today.cups) || !Number.isFinite(today.revenue);
          setSnapshot((current) => ({ ...current, today: salesError ? null : today, salesError }));
        } catch {
          if (readerRef.current === reader) {
            setSnapshot((current) => ({ ...current, today: null, salesError: true }));
          }
        }
      };

      // Only read the closing marker. The complete ledger belongs in Tutup Hari.
      const readClosed = async () => {
        try {
          const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
            timeZone: timeZone || "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
          }).formatToParts(new Date()).map(p => [p.type, p.value]));
          const day = `${parts.year}-${parts.month}-${parts.day}`;
          const status = await db.from("daily_reconciliations").select("business_date")
            .eq("location_id", locationId).eq("business_date", day).not("closed_at", "is", null)
            .limit(1).abortSignal(reader.signal);
          if (!status.error && Array.isArray(status.data)) return status.data[0]?.business_date ?? null;
        } catch { /* Checkout also enforces the business date on the server. */ }
      };
      await Promise.all([readMenu(), readToday()]);
    } catch {
      if (readerRef.current === reader) {
        setSnapshot((current) => ({ ...current, catalogError: true, stockError: true, salesError: true }));
      }
    } finally {
      window.clearTimeout(timeout);
      if (readerRef.current === reader) readerRef.current = null;
    }
  }, [locationId, timeZone]);

  // A delayed receipt must not refresh the previous location over the current screen.
  const activeLoad = useRef<typeof load | null>(null);
  useEffect(() => setSnapshot(initialSnapshot), [locationId, operatorId]);

  useEffect(() => {
    if (!active) return;
    activeLoad.current = load;
    void load(true);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void load(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      activeLoad.current = null;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      const reader = readerRef.current;
      readerRef.current = null;
      reader?.abort();
    };
  }, [active, load, operatorId]);

  function handleCheckoutError(error: { message: string; code: string }): RegisterResult {
    const message = confirmedSaleErrors[error.message.trim().toLowerCase()];
    if (message) {
      if (activeLoad.current === load) void load(true);
      return { ok: false, message };
    }
    if (["42501", "PGRST202", "PGRST301"].includes(error.code)) {
      return { ok: false, message: "Kasir belum bisa mencatat penjualan. Periksa akses atau hubungi admin." };
    }
    return { ok: false, message: "Penyimpanan belum terkonfirmasi. Coba simpan lagi.", retryable: true };
  }

  async function recordSale(sale: RegisterSale): Promise<RegisterResult> {
    const db = createClient();
    const result = await db.rpc("record_operator_sale", {
      p_location_id: locationId,
      p_recipe_id: sale.productId,
      p_quantity: sale.quantity,
      p_payment_method: sale.paymentMethod,
      p_request_id: sale.requestId,
      p_expected_unit_price: sale.expectedUnitPrice,
    }).abortSignal(AbortSignal.timeout(12_000));

    if (result.error) return handleCheckoutError(result.error);

    const receipt = result.data as SaleReceipt | null;
    const rawTotal = receipt?.total;
    const total = typeof rawTotal === "number" || (typeof rawTotal === "string" && rawTotal.trim())
      ? Number(rawTotal)
      : Number.NaN;
    if (
      typeof receipt?.sale_id !== "string" || !receipt.sale_id ||
      receipt.request_id !== sale.requestId || !Number.isFinite(total) || total < 0
    ) {
      return { ok: false, message: "Penyimpanan belum terkonfirmasi. Coba simpan lagi.", retryable: true };
    }

    if (activeLoad.current === load) void load(true);
    return { ok: true, total };
  }

  async function recordOrder(order: RegisterOrder): Promise<RegisterResult> {
    const db = createClient();
    const { data: receipt, error } = await db.rpc("record_operator_order", {
      p_location_id: locationId,
      p_items: order.items.map((item) => ({
        recipe_id: item.productId, quantity: item.quantity, expected_unit_price: item.expectedUnitPrice,
      })),
      p_payment_method: order.paymentMethod,
      p_request_id: order.requestId,
    }).abortSignal(AbortSignal.timeout(12_000));
    if (error) return handleCheckoutError(error);

    const quoted = new Map(order.items.map((item) => [item.productId, item]));
    const lines: OrderReceiptItem[] = Array.isArray(receipt?.items) ? receipt.items : [];
    const cups = order.items.reduce((sum, item) => sum + item.quantity, 0);
    const totalCents = order.items.reduce((sum, item) => sum + Math.round(item.expectedUnitPrice * 100) * item.quantity, 0);
    const matchesOrder = lines.length === quoted.size && lines.every((line) => {
      const item = quoted.get(line?.recipe_id);
      if (!item || !line.sale_id) return false;
      quoted.delete(line.recipe_id);
      return line.quantity === item.quantity && line.unit_price === item.expectedUnitPrice &&
        Math.round(line.total * 100) === Math.round(item.expectedUnitPrice * 100) * item.quantity;
    });
    if (!matchesOrder || !receipt?.order_id || receipt.request_id !== order.requestId ||
        receipt.payment_method !== order.paymentMethod || receipt.quantity !== cups ||
        !Number.isFinite(receipt.total) || Math.round(receipt.total * 100) !== totalCents) {
      return { ok: false, message: "Penyimpanan belum terkonfirmasi. Coba simpan lagi.", retryable: true };
    }
    if (activeLoad.current === load) void load(true);
    return { ok: true, total: receipt.total };
  }

  const error = snapshot.catalogError ? "Menu belum bisa dimuat. Coba muat ulang."
    : snapshot.stockError && snapshot.salesError ? "Stok dan penjualan hari ini belum bisa diperbarui."
    : snapshot.stockError ? "Stok belum bisa diperbarui."
    : snapshot.salesError ? "Penjualan hari ini belum bisa diperbarui."
    : null;

  return (
    <OperatorRegister
      key={`${operatorId ?? ""}:${locationId}`}
      menu={snapshot.menu}
      today={snapshot.today}
      error={error}
      availablePackaging={snapshot.stockError || snapshot.catalogError ? null : snapshot.availablePackaging}
      stockNotice={snapshot.stockError || snapshot.catalogError ? null : snapshot.packagingNotice}
      closed={Boolean(snapshot.closedDate)}
      onOpenProduction={onOpenProduction}
      onReviewClose={onReviewClose}
      onOpenPackaging={onOpenPackaging}
      onReload={() => void load(true)}
      onSubmit={recordSale}
      onSubmitOrder={recordOrder}
      timeZone={timeZone}
      pendingStorageKey={operatorId ? `kawansela-unconfirmed-sale:${operatorId}:${locationId}` : undefined}
    />
  );
}

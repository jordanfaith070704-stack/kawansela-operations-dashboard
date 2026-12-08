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
  salesError: boolean;
};

const initialSnapshot: Snapshot = {
  menu: null, today: null, catalogError: false, stockError: false, availablePackaging: null, packagingNotice: null, salesError: false,
};

const confirmedSaleErrors: Record<string, string> = {
  "not authorized": "Akun ini belum bisa mencatat penjualan untuk gerobak tersebut.",
  "location is not active": "Gerobak ini sudah tidak aktif.",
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
  onOpenPackaging,
}: {
  locationId: string;
  operatorId?: string;
  timeZone?: string;
  active?: boolean;
  onOpenPackaging?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>(initialSnapshot);
  const readerRef = useRef<AbortController | null>(null);

  const load = useCallback(async (replaceInFlight = false) => {
    if (readerRef.current && !replaceInFlight) return;
    readerRef.current?.abort();
    const reader = new AbortController();
    readerRef.current = reader;
    const timeout = window.setTimeout(() => reader.abort(), 12_000);
    try {
      const db = createClient();
      const readMenu = async () => {
        try {
          const [catalog, stock, packaging] = await Promise.all([
            db.rpc("get_operator_menu_catalog", { p_location_id: locationId })
              .abortSignal(reader.signal),
            db.rpc("get_operator_drink_stock", { p_location_id: locationId }).abortSignal(reader.signal),
            db.from("location_inventory")
              .select("quantity,inventory_items!inner(sku)")
              .eq("location_id", locationId)
              .in("inventory_items.sku", packagingSkus)
              .abortSignal(reader.signal),
          ]);
          if (readerRef.current !== reader) return;

          const products = (catalog.data ?? []) as CatalogRow[];
          const packagingBySku = new Map(
            ((packaging.data ?? []) as unknown as PackagingRow[]).map((row) => [
              row.inventory_items?.sku, Math.max(0, Math.floor(Number(row.quantity))),
            ]),
          );
          const cups = packagingBySku.get("CUP-12OZ") ?? 0;
          const lids = packagingBySku.get("LID-12OZ") ?? 0;
          const availablePackaging = packaging.error ? null : Math.min(cups, lids);
          const stockByProduct = new Map(
            ((stock.data ?? []) as DrinkStockRow[]).map((row) => [row.recipe_id, row]),
          );
          const menu = products.map((item) => {
            const current = stockByProduct.get(item.id);
            return {
              id: item.id,
              name: item.name,
              price: Number(item.selling_price),
              drinkCups: current ? Number(current.ready_cups) : null,
              availableCups: current && availablePackaging !== null ? Math.min(Number(current.ready_cups), availablePackaging) : null,
            };
          });

          setSnapshot((current) => ({
            ...current,
            menu: catalog.error ? current.menu : menu,
            catalogError: Boolean(catalog.error),
            stockError: Boolean(stock.error || packaging.error),
            availablePackaging,
            packagingNotice: availablePackaging !== null && menu.some((item) => (item.drinkCups ?? 0) > availablePackaging)
              ? `Kemasan tersedia: ${cups} cup dan ${lids} tutup. ${availablePackaging ? `Cukup untuk ${availablePackaging} gelas.` : "Isi stok kemasan untuk mencatat penjualan."}`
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
          setSnapshot((current) => ({ ...current, today: sales.error ? null : today, salesError: Boolean(sales.error) }));
        } catch {
          if (readerRef.current === reader) {
            setSnapshot((current) => ({ ...current, today: null, salesError: true }));
          }
        }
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
  }, [locationId]);

  useEffect(() => setSnapshot(initialSnapshot), [locationId]);

  useEffect(() => {
    if (!active) return;
    void load(true);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      const reader = readerRef.current;
      readerRef.current = null;
      reader?.abort();
    };
  }, [active, load]);

  function handleCheckoutError(error: { message: string; code: string }): RegisterResult {
    const message = confirmedSaleErrors[error.message.trim().toLowerCase()];
    if (message) {
      if (active) void load(true);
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

    if (active) void load(true);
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
    if (active) void load(true);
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
      availablePackaging={snapshot.availablePackaging}
      stockNotice={snapshot.packagingNotice}
      onOpenPackaging={onOpenPackaging}
      onReload={() => void load(true)}
      onSubmit={recordSale}
      onSubmitOrder={recordOrder}
      timeZone={timeZone}
      pendingStorageKey={operatorId ? `kawansela-unconfirmed-sale:${operatorId}:${locationId}` : undefined}
    />
  );
}

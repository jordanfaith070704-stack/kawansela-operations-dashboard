"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, NotebookText } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { OperatorActions, type StockCountPlan } from "./operator-actions";
import { discardableExpired, nextBatchExpiry } from "@/lib/operator-batch-expiry";
import { validDrinkPlan, type DrinkClosePlan } from "@/lib/operator-close-drinks";
import { OperatorCashDay } from "./operator-cash-day";
import { DrinkPhoto } from "./drink-photo";
import { LiveDrinkStock } from "./live-drink-stock";
import { OperatorDrinkStock, type DrinkStock } from "./operator-drink-stock";
import styles from "./operator-home.module.css";

type View = "Produksi" | "Stok" | "Resep" | "Tutup Hari";
export type StockSection = "drinks" | "supplies";
type OperatorOperationsNavigation = {
  stockSection: StockSection;
  requestedAction?: "receive" | "production";
  stockAudit?: boolean;
  onActionOpened?: () => void;
  recipeId?: string;
  openStockSection: (section: StockSection) => void;
  openRecipe: (recipeId: string) => void;
  openView: (view: View) => void;
};
type StockUnit = "L" | null;
type InventoryStockOptions = {
  operator_stock_tracked: boolean;
  operator_stock_unit: StockUnit;
};
type MasterItem = { id: string; name: string; unit: string; operatorStockUnit: StockUnit };
type Inventory = {
  item_id: string;
  quantity: number;
  par_level: number;
  safety_stock: number;
  inventory_items: ({ name: string; unit: string; category: string } & InventoryStockOptions) | null;
};
type Recipe = {
  id: string;
  name: string;
  active_version: number;
  recipe_versions: {
    id: string;
    version: number;
    batch_ml: number;
    serving_ml: number;
    carry_days: number;
    note: string;
    recipe_version_lines: {
      quantity: number;
      inventory_items: { name: string; unit: string } | null;
    }[];
  }[];
};
type Batch = {
  id: string;
  initial_ml: number;
  remaining_ml: number;
  produced_at: string;
  use_by: string;
  status: string;
  recipe_versions: { recipes: { name: string } | null } | null;
};
type BatchAudit = {
  id: string;
  action: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  created_at: string;
};
type ProductionMovement = {
  id: string;
  label: string;
  product: string;
  quantityMl: number;
  createdAt: string;
};
type ProductionPeriod = "day" | "week" | "month";
type ProductionRecap = {
  produced_ml: number;
  produced_batches: number;
  sold_ml: number;
  wasted_ml: number;
  restored_ml: number;
  net_change_ml: number;
  ready_ml: number;
};

type CloseStatus = { sales: number; reconciled: boolean; closed: boolean; invalidated: boolean; invalidationReason: string | null; expectedCash: number; expectedQris: number; actualCash: number | null; actualQris: number | null; cashVariance: number | null; qrisVariance: number | null };
type CashDaySummary = {
  business_date: string;
  timezone: string;
  day_id: string | null;
  opening_cash: number | null;
  is_open: boolean;
  is_closed: boolean;
  income_total: number;
  expense_total: number;
};
type ClosePlan = DrinkClosePlan & {
  payments: { cash: number; qris: number; other: number; otherCount: number; sales: number };
  reconciliation: { closed_at: string | null; invalidated_at: string | null; invalidation_reason: string | null; expected_cash: number; expected_qris: number; actual_cash: number | null; actual_qris: number | null; cash_variance: number | null; qris_variance: number | null } | null;
};
const batchDate = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const stockDate = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "full" });
const quantity = new Intl.NumberFormat("id-ID");
const liters = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });
const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
function jakartaParts() {
  return Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((part) => [part.type, part.value]));
}
function todayInJakarta() { const p = jakartaParts(); return `${p.year}-${p.month}-${p.day}`; }
function formatWib(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }); }

function displayStockQuantity(value: number, item: Pick<InventoryStockOptions, "operator_stock_unit"> & { unit: string } | null) {
  if (item?.operator_stock_unit === "L") return `${liters.format(value / 1000)} L`;
  return item ? `${quantity.format(value)} ${item.unit}` : quantity.format(value);
}

async function readPreparedBatches(db: ReturnType<typeof createClient>, locationId: string, signal: AbortSignal) {
  const pageSize = 500;
  const batches: Batch[] = [];
  let afterId: string | undefined;
  for (;;) {
    let query = db
      .from("production_batches")
      .select("id,initial_ml,remaining_ml,produced_at,use_by,status,recipe_versions(recipes(name))")
      .eq("location_id", locationId)
      .in("status", ["open", "expired"])
      .gt("remaining_ml", 0)
      .order("id")
      .limit(pageSize);
    if (afterId) query = query.gt("id", afterId);
    const result = await query.abortSignal(signal);
    if (result.error) return { data: [], error: result.error };
    const page = (result.data ?? []) as unknown as Batch[];
    batches.push(...page);
    if (page.length < pageSize) break;
    afterId = page[page.length - 1].id;
  }
  batches.sort((first, second) => Date.parse(first.produced_at) - Date.parse(second.produced_at) || first.id.localeCompare(second.id));
  return { data: batches, error: null };
}

export function OperatorOperations({
  view,
  locationId,
  navigation,
}: {
  view: View;
  locationId: string;
  navigation?: OperatorOperationsNavigation;
}) {
  const [localStockSection, setLocalStockSection] = useState<StockSection>("drinks");
  const [manageBatchesExpanded, setManageBatchesExpanded] = useState(false);
  const [openExpired, setOpenExpired] = useState(false);
  const [, tickExpiry] = useState(0);
  const [inventory, setInventory] = useState<Inventory[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchesError, setBatchesError] = useState(false);
  const [stockIssues, setStockIssues] = useState({ supplies: false, catalog: false, recipes: false });
  const [drinkStock, setDrinkStock] = useState<DrinkStock[] | null>(null);
  const [drinkStockError, setDrinkStockError] = useState(false);
  const [batchAudits, setBatchAudits] = useState<BatchAudit[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [productionPeriod, setProductionPeriod] = useState<ProductionPeriod>("day");
  const [productionRecap, setProductionRecap] = useState<ProductionRecap | null>(null);
  const [productionRecapError, setProductionRecapError] = useState(false);
  const [masterItems, setMasterItems] = useState<MasterItem[]>([]);
  const [closeStatus, setCloseStatus] = useState<CloseStatus>({ sales: 0, reconciled: false, closed: false, invalidated: false, invalidationReason: null, expectedCash: 0, expectedQris: 0, actualCash: null, actualQris: null, cashVariance: null, qrisVariance: null });
  const [drinkClosePlan, setDrinkClosePlan] = useState<ClosePlan | null>(null);
  const [todayPayments, setTodayPayments] = useState({ cash: 0, qris: 0, other: 0, otherCount: 0 });
  const [countPlan, setCountPlan] = useState<StockCountPlan | null>(null);
  const loadedLocation = useRef("");
  const [cashDay, setCashDay] = useState<CashDaySummary | null>(null);
  const [showCashLedger, setShowCashLedger] = useState(false);
  const [closeConflict, setCloseConflict] = useState("");
  const [closeError, setCloseError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState({ revision: 0, manualRevision: 0, background: false });
  const reloadKey = reload.revision;
  const [localRecipeId, setLocalRecipeId] = useState<string | null>(null);
  const stockSection = navigation?.stockSection ?? localStockSection;
  const stockAudit = Boolean(navigation?.stockAudit);
  const openStockSection = navigation?.openStockSection ?? setLocalStockSection;
  const selectedRecipeId = navigation ? navigation.recipeId : localRecipeId;
  const openRecipe = navigation?.openRecipe ?? setLocalRecipeId;
  const showDrinkStock = view === "Produksi" || (view === "Stok" && stockSection === "drinks" && !stockAudit);
  useEffect(() => {
    if (!showDrinkStock) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    let active = true;
    void (async () => {
      try {
        const { data, error } = await createClient()
          .rpc("get_operator_drink_stock", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (!active) return;
        if (error) throw error;
        setDrinkStock((data ?? []) as DrinkStock[]);
        setDrinkStockError(false);
      } catch {
        if (active) {
          setDrinkStock(null);
          setDrinkStockError(true);
        }
      } finally {
        window.clearTimeout(timeout);
      }
    })();
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [locationId, reloadKey, showDrinkStock]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    const resultsAllowed = () => active &&
      (!reload.background || !document.querySelector("dialog:modal"));
    void (async () => {
      const scope = `${locationId}:${view}:${view === "Stok" ? stockSection : ""}:${stockAudit}`;
      if (loadedLocation.current !== scope) setLoading(true);
      setError("");
      try {
        const db = createClient();
        if (view === "Tutup Hari") {
          const [planResult, cashResult] = await Promise.all([
            db.rpc("get_operator_close_plan", { p_location_id: locationId, p_business_date: null }).abortSignal(controller.signal),
            db.rpc("get_operator_cash_day", { p_location_id: locationId, p_business_date: null }).abortSignal(controller.signal),
          ]);
          if (!resultsAllowed()) return;
          const plan = planResult.data as ClosePlan | null;
          const cash = cashResult.data as CashDaySummary | null;
          if (planResult.error || cashResult.error || !validDrinkPlan(plan) || !plan.payments ||
              ![plan.payments.sales, plan.payments.cash, plan.payments.qris, plan.payments.other, plan.payments.otherCount].every(Number.isFinite) ||
              !cash || cash.business_date !== plan.business_date || !cash.timezone || typeof cash.is_open !== "boolean" ||
              (cash.is_open && (!cash.day_id || cash.opening_cash === null)) ||
              (cash.opening_cash !== null && !Number.isFinite(cash.opening_cash)) ||
              !Number.isFinite(cash.income_total) || !Number.isFinite(cash.expense_total)) {
            throw Error("Closing data unavailable");
          }
          setCloseError(false);
          setDrinkClosePlan(plan);
          setCashDay(cash);
          setTodayPayments(plan.payments);
          const saved = plan.reconciliation;
          setCloseStatus({
            sales: plan.payments.sales, reconciled: Boolean(saved), closed: plan.closed, invalidated: Boolean(saved?.invalidated_at),
            invalidationReason: saved?.invalidation_reason ?? null, expectedCash: Number(saved?.expected_cash ?? 0),
            expectedQris: Number(saved?.expected_qris ?? 0), actualCash: saved?.actual_cash ?? null, actualQris: saved?.actual_qris ?? null,
            cashVariance: saved?.cash_variance ?? null, qrisVariance: saved?.qris_variance ?? null,
          });
          loadedLocation.current = scope;
          return;
        }
        if (stockAudit && view === "Stok") {
          const result = await db.rpc("get_operator_count_plan", { p_location_id: locationId }).abortSignal(controller.signal);
          if (!resultsAllowed()) return;
          const plan = result.data as StockCountPlan | null;
          setCountPlan(!result.error && plan && Array.isArray(plan.items) ? plan : null);
          loadedLocation.current = scope;
          return;
        }
        const readRecipes = () => db.from("recipes")
          .select(view === "Resep"
            ? "id,name,active_version,recipe_versions(id,version,batch_ml,serving_ml,carry_days,note,recipe_version_lines(quantity,inventory_items(name,unit)))"
            : "id,name,active_version,recipe_versions(id,version,batch_ml,serving_ml)")
          .order("name").abortSignal(controller.signal);
        if (view === "Resep") {
          const result = await readRecipes();
          if (!resultsAllowed()) return;
          if (result.error) throw result.error;
          setRecipes((result.data ?? []) as unknown as Recipe[]);
          loadedLocation.current = scope;
          return;
        }
        const readSupplies = view === "Stok" && stockSection === "supplies";
        const emptyRows = { data: [], error: null };
        const [inventoryResult, recipeResult, batchResult, itemResult, countPlanResult, batchAuditResult, productionRecapResult] =
          await Promise.all([
            readSupplies ? db
              .from("location_inventory")
              .select(
                "item_id,quantity,par_level,safety_stock,inventory_items(name,unit,category,operator_stock_tracked,operator_stock_unit)",
              )
              .eq("location_id", locationId).abortSignal(controller.signal) : emptyRows,
            view === "Stok" && readSupplies ? emptyRows : readRecipes(),
            readPreparedBatches(db, locationId, controller.signal),
            readSupplies ? db.from("inventory_items").select("id,name,unit,operator_stock_tracked,operator_stock_unit").order("name").abortSignal(controller.signal) : emptyRows,
            view === "Stok" && readSupplies
              ? db.rpc("get_operator_count_plan", { p_location_id: locationId }).abortSignal(controller.signal)
              : { data: null, error: null },
            view === "Stok" ? emptyRows : db
              .from("audit_logs")
              .select("id,action,before_data,after_data,created_at")
              .eq("location_id", locationId)
              .eq("entity_type", "production_batches")
              .order("created_at", { ascending: false })
              .limit(12).abortSignal(controller.signal),
            view === "Stok" ? emptyRows : db.rpc("get_production_movement_recap", {
              p_location_id: locationId,
              p_period: productionPeriod,
            }).abortSignal(controller.signal),
          ]);
        if (!resultsAllowed()) return;
        if (view === "Stok") {
          setStockIssues({ supplies: Boolean(inventoryResult.error), catalog: Boolean(itemResult.error), recipes: Boolean(recipeResult.error) });
        } else if (inventoryResult.error || recipeResult.error || itemResult.error) {
          setError(
            "Data operasional tidak dapat dimuat. Jangan gunakan data ini sampai koneksi pulih.",
          );
        }
        const inventoryRows = (inventoryResult.data ?? []) as unknown as Inventory[];
        setInventory(inventoryRows.filter((item) => item.inventory_items?.operator_stock_tracked !== false));
        setRecipes((recipeResult.data ?? []) as unknown as Recipe[]);
        setBatches(batchResult.data);
        setBatchesError(Boolean(batchResult.error));
        setBatchAudits((batchAuditResult.data ?? []) as BatchAudit[]);
        setHistoryError(Boolean(batchAuditResult.error));
        const recap = (productionRecapResult.data?.[0] ?? null) as ProductionRecap | null;
        setProductionRecap(recap ? {
          produced_ml: Number(recap.produced_ml),
          produced_batches: Number(recap.produced_batches),
          sold_ml: Number(recap.sold_ml),
          wasted_ml: Number(recap.wasted_ml),
          restored_ml: Number(recap.restored_ml),
          net_change_ml: Number(recap.net_change_ml),
          ready_ml: Number(recap.ready_ml),
        } : null);
        setProductionRecapError(Boolean(productionRecapResult.error));
        const catalogRows = (itemResult.data ?? []) as (Omit<MasterItem, "operatorStockUnit"> & InventoryStockOptions)[];
        setMasterItems(catalogRows
          .filter((item) => item.operator_stock_tracked !== false)
          .map(({ id, name, unit, operator_stock_unit }) => ({ id, name, unit, operatorStockUnit: operator_stock_unit })));
        const stockPlan = countPlanResult.data as StockCountPlan | null;
        setCountPlan(!countPlanResult.error && stockPlan && Array.isArray(stockPlan.items) ? stockPlan : null);
        loadedLocation.current = scope;
      } catch {
        if (resultsAllowed()) {
          if (view === "Stok") {
            setStockIssues({ supplies: true, catalog: true, recipes: true });
            setInventory([]); setMasterItems([]); setRecipes([]); setBatches([]); setBatchesError(true);
          } else if (view !== "Tutup Hari") {
            setError("Koneksi terputus. Data belum dapat diperbarui; coba lagi sebelum mencatat aktivitas.");
          }
          setCountPlan(null);
          setCloseError(true);
          setDrinkClosePlan(null);
        }
      } finally {
        window.clearTimeout(timeout);
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [locationId, view, stockSection, stockAudit, productionPeriod, reload]);
  // Master can publish a new recipe while an operator keeps the dashboard open.
  // Refresh the operational source of truth without requiring a logout.
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (!document.hidden && !document.querySelector("dialog:modal")) {
        setReload(current => ({ ...current, revision: current.revision + 1, background: true }));
      }
    }, 45_000);
    return () => window.clearInterval(interval);
  }, []);
  const recipeVersions = recipes.flatMap((recipe) => {
    const version = recipe.recipe_versions.find(
      (item) => item.version === recipe.active_version,
    );
    return version
      ? [{ id: version.id, name: recipe.name, version: version.version, batchMl: version.batch_ml, servingMl: version.serving_ml }]
      : [];
  });
  const countItems = inventory.flatMap((item) =>
    item.inventory_items
      ? [
          {
            id: item.item_id,
            name: item.inventory_items.name,
            unit: item.inventory_items.unit,
            operatorStockUnit: item.inventory_items.operator_stock_unit,
            systemQuantity: Number(item.quantity),
          },
        ]
      : [],
  );
  useEffect(() => {
    if (view !== "Stok" || stockSection !== "drinks" || !batches.length) return;
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const now = Date.now();
      const next = nextBatchExpiry(batches, now);
      if (next !== null) timer = window.setTimeout(update, Math.min(next - now, 2147483647));
    }
    function update() {
      if (!document.hidden) tickExpiry((previous) => previous + 1);
      schedule();
    }
    schedule();
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [batches, view, stockSection]);

  const now = Date.now();
  const batchEntries = batches.map((batch) => ({
    batch,
    label: `${batch.recipe_versions?.recipes?.name ?? "Minuman"} · ${batchDate.format(new Date(batch.produced_at))} WIB`,
    expired: discardableExpired(batch, now),
  }));
  const labelCounts = new Map<string, number>();
  for (const { label } of batchEntries) {
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  const labelPositions = new Map<string, number>();
  const preparedBatches = batchEntries.map(({ batch, label, expired }) => {
    const position = (labelPositions.get(label) ?? 0) + 1;
    labelPositions.set(label, position);
    const duplicate = (labelCounts.get(label) ?? 0) > 1 ? ` · Batch ${position}` : "";
    const status = expired ? " · Kedaluwarsa"
      : Date.parse(batch.produced_at) > now ? " · Terjadwal"
      : batch.remaining_ml < batch.initial_ml ? " · Sudah dipakai sebagian" : "";
    return {
      id: batch.id,
      name: `${label}${duplicate}${status}`,
      remainingMl: Number(batch.remaining_ml),
      expired,
    };
  }).sort((first, second) => Number(second.expired) - Number(first.expired));
  const expiredCount = preparedBatches.filter((batch) => batch.expired).length;
  const totalReadyBatches = drinkStock?.reduce((sum, stock) => sum + Number(stock.batch_count), 0);
  const refresh = () => setReload(current => ({ revision: current.revision + 1, manualRevision: current.manualRevision + 1, background: false }));
  const productionAction = recipeVersions.length > 0 ? (
    <OperatorActions
      locationId={locationId}
      recipeVersions={recipeVersions}
      visibleKinds={["production"]}
      requestedAction={view === "Stok" && navigation?.requestedAction === "production" ? "production" : undefined}
      onActionOpened={navigation?.onActionOpened}
      onCommitted={refresh}
    />
  ) : !loading && !stockIssues.recipes && navigation?.requestedAction === "production" ? (
    <p className={styles.homeSecondaryNote} role="status">Hubungi Master untuk mengaktifkan resep sebelum mencatat produksi.</p>
  ) : null;
  const productionStock = view === "Stok" ? (
    <LiveDrinkStock locationId={locationId} revision={reload.manualRevision}>{productionAction}</LiveDrinkStock>
  ) : (
    <OperatorDrinkStock stock={drinkStock} unavailable={drinkStockError}>{productionAction}</OperatorDrinkStock>
  );
  const recipesButton = navigation ? (
    <button data-ui="secondary" className={styles.taskButton} type="button" onClick={() => navigation.openView("Resep")}>
      Lihat resep
    </button>
  ) : null;
  const productionMovements = batchAudits
    .flatMap<ProductionMovement>((audit) => {
      const before = audit.before_data;
      const after = audit.after_data;
      const data = after ?? before;
      if (!data) return [];
      const recipeVersionId = String(data.recipe_version_id ?? "");
      const recipe = recipes.find((item) => item.recipe_versions.some((version) => version.id === recipeVersionId));
      const batch = batches.find((item) => item.id === String(data.id ?? ""));
      const product = recipe?.name ?? batch?.recipe_versions?.recipes?.name ?? "Produk";
      if (audit.action === "INSERT") {
        return [{
          id: audit.id,
          label: "Batch dibuat",
          product,
          quantityMl: Number(data.initial_ml ?? data.remaining_ml ?? 0),
          createdAt: audit.created_at,
        }];
      }
      if (audit.action !== "UPDATE" || !before || !after) return [];
      const quantityMl = Number(after.remaining_ml ?? 0) - Number(before.remaining_ml ?? 0);
      if (!quantityMl) return [];
      return [{
        id: audit.id,
        label:
          quantityMl > 0
            ? "Volume dikembalikan"
            : after.status === "wasted"
              ? "Batch terbuang"
              : "Volume terpakai",
        product,
        quantityMl,
        createdAt: audit.created_at,
      }];
    })
    .slice(0, 8);
  if (error)
    return (
      <div className={styles.wrap}>
        <div className={styles.empty} role="alert">
          {error}{" "}
          <button data-ui="secondary" type="button" onClick={refresh}>
            Coba lagi
          </button>
        </div>
      </div>
    );
  if (view === "Produksi")
    return (
      <div className={styles.wrap}>
        {productionStock}
        <details className={styles.homeDetails} key="production-history">
          <summary><span>Riwayat produksi</span></summary>
          <div className={styles.homeDetailsBody}>
            <section className={`${styles.panel} ${styles.productionRecap}`}>
              <div className={styles.recapHead}>
                <h3>Ringkasan</h3>
                <div className={styles.recapPeriods} aria-label="Periode ringkasan produksi">
                  {(["day", "week", "month"] as ProductionPeriod[]).map((period) => (
                    <button
                      key={period}
                      type="button"
                      aria-pressed={productionPeriod === period}
                      onClick={() => setProductionPeriod(period)}
                    >
                      {period === "day" ? "Harian" : period === "week" ? "Mingguan" : "Bulanan"}
                    </button>
                  ))}
                </div>
              </div>
              {loading ? (
                <div className={styles.empty}>Memuat ringkasan produksi…</div>
              ) : productionRecapError ? (
                <div className={styles.empty}>Ringkasan produksi belum dapat dimuat.</div>
              ) : productionRecap && (productionRecap.produced_ml || productionRecap.sold_ml || productionRecap.wasted_ml || productionRecap.restored_ml) ? (
                <div className={styles.recapNumbers}>
                  <div><span>PRODUKSI MASUK</span><strong>{productionRecap.produced_ml ? "+" : ""}{productionRecap.produced_ml} ml</strong><small>{productionRecap.produced_batches} batch{productionRecap.restored_ml ? ` · ${productionRecap.restored_ml} ml kembali` : ""}</small></div>
                  <div><span>TERJUAL KELUAR</span><strong>{productionRecap.sold_ml ? "−" : ""}{productionRecap.sold_ml} ml</strong><small>{(productionRecap.sold_ml / 150).toFixed(0)} porsi diproses</small></div>
                  <div><span>TERBUANG</span><strong>{productionRecap.wasted_ml ? "−" : ""}{productionRecap.wasted_ml} ml</strong><small>Tumpah, rusak, atau dibuang</small></div>
                  <div><span>STOK SAAT INI</span><strong>{drinkStock ? `${quantity.format(totalReadyBatches ?? 0)} batch` : "—"}</strong></div>
                </div>
              ) : (
                <div className={styles.empty}>Belum ada pergerakan produksi pada periode ini.</div>
              )}
            </section>
            <section className={`${styles.panel} ${styles.historyPanel}`}>
              <div className={styles.panelHead}>
                <h3>Aktivitas terbaru</h3>
              </div>
              {loading ? (
                <div className={styles.empty}>Memuat riwayat…</div>
              ) : historyError ? (
                <div className={styles.empty}>Riwayat belum dapat dimuat.</div>
              ) : productionMovements.length ? (
                <div className={styles.historyList}>
                  {productionMovements.map((movement) => (
                    <div className={styles.historyRow} key={movement.id}>
                      <div>
                        <strong>{movement.label}</strong>
                        <small>{movement.product} · {formatWib(movement.createdAt)} WIB</small>
                      </div>
                      <b className={movement.quantityMl > 0 ? styles.movementIn : styles.movementOut}>
                        {movement.quantityMl > 0 ? "+" : "−"}{Math.abs(movement.quantityMl)} ml
                      </b>
                    </div>
                  ))}
                </div>
              ) : (
                <div className={styles.empty}>Belum ada aktivitas produksi.</div>
              )}
            </section>
          </div>
        </details>
        {recipesButton}
      </div>
    );
  const auditClosed = Boolean(countPlan?.reconciliation?.closed_at);
  const auditNotice = auditClosed ? <p role="status">Hari ini sudah ditutup. Lakukan hitung fisik berikutnya sebelum Tutup Hari.</p> : null;
  if (view === "Stok" && navigation?.stockAudit) {
    return <section className={styles.panel} aria-label="Audit stok mingguan">
      <p>Hitung stok bahan dan kemasan yang ada, lalu periksa selisih dengan catatan sistem.</p>
      {loading ? <p role="status">Memuat daftar audit…</p> : !countPlan ? (
        <button data-ui="secondary" type="button" className={styles.taskButton} onClick={refresh}>Coba muat daftar audit lagi</button>
      ) : auditNotice ?? <OperatorActions locationId={locationId} recipeVersions={recipeVersions}
        countPlan={countPlan} countItems={countItems} visibleKinds={["count"]}
        defaultCountMode="full" onCommitted={refresh} />}
    </section>;
  }

  if (view === "Stok") {
    const retryStock = () => { setLoading(true); refresh(); };
    const canReceive = !stockIssues.catalog && masterItems.length > 0;
    const canAdjustSupplies = !stockIssues.supplies && countItems.length > 0;
    const issue = stockSection === "supplies"
      ? [stockIssues.supplies && "Jumlah bahan dan kemasan", stockIssues.catalog && "Daftar item untuk penerimaan"].filter(Boolean).join(" serta ")
      : [stockIssues.recipes && "Resep produksi", batchesError && "Daftar batch",
        drinkStockError && "Jumlah batch untuk koreksi"].filter(Boolean).join(" serta ");
    return (
      <div className={`${styles.wrap} ${styles.stockScreen}`}>
        <time className={styles.homeSecondaryNote} dateTime={todayInJakarta()}>{stockDate.format(now)}</time>
        <nav className={styles.taskTabs} aria-label="Jenis stok">
          <button type="button" aria-pressed={stockSection === "drinks"} onClick={() => openStockSection("drinks")}>
            Minuman
          </button>
          <button type="button" aria-pressed={stockSection === "supplies"} onClick={() => openStockSection("supplies")}>
            Bahan &amp; kemasan
          </button>
        </nav>
        {issue && <div className={styles.stockStatus} role="status">
          <span>{loading ? "Memuat ulang stok…" : `${issue} belum bisa dimuat.`}</span>
          <button data-ui="secondary" type="button" className={styles.taskButton} onClick={retryStock} disabled={loading}>Muat ulang stok</button>
        </div>}
        {stockSection === "drinks" ? (
          <>
            {!loading && !batchesError && expiredCount > 0 && (
              <aside className={styles.expiredNotice} aria-label="Pengingat batch kedaluwarsa">
                <strong>{quantity.format(expiredCount)} batch kedaluwarsa masih tersisa</strong>
                <button data-ui="danger" type="button" className={styles.taskButton} onClick={() => {
                  setManageBatchesExpanded(true);
                  setOpenExpired(true);
                }}>Buang batch kedaluwarsa</button>
              </aside>
            )}
            {productionStock}
            <details
              className={styles.homeDetails}
              key="manage-batches"
              open={manageBatchesExpanded}
              onToggle={(event) => setManageBatchesExpanded(event.currentTarget.open)}
            >
              <summary>
                <span>Kelola batch</span>
              </summary>
              <div className={styles.homeDetailsBody}>
                {batchesError ? null : preparedBatches.length ? (
                  <p className={styles.homeSecondaryNote}>Batch kedaluwarsa ditampilkan lebih dulu saat memilih batch untuk dikeluarkan.</p>
                ) : (
                  <p className={styles.homeSecondaryNote}>{loading ? "Memuat batch…" : "Belum ada batch yang bisa dikeluarkan."}</p>
                )}
                <OperatorActions
                  locationId={locationId}
                  recipeVersions={recipeVersions}
                  drinkStock={drinkStock ?? []}
                  preparedBatches={preparedBatches}
                  requestedAction={openExpired ? "discard_expired" : undefined}
                  onActionOpened={() => setOpenExpired(false)}
                  visibleKinds={[
                    ...(drinkStock?.length ? ["adjust_batch" as const] : []),
                    ...(!batchesError && preparedBatches.length ? ["discard" as const] : []),
                  ]}
                  onCommitted={refresh}
                />
                {navigation ? (
                  <p className={styles.homeSecondaryNote}>
                    <button data-ui="secondary" className={styles.taskButton} type="button" onClick={() => navigation.openView("Produksi")}>
                      Produksi dan riwayat
                    </button>
                  </p>
                ) : null}
              </div>
            </details>
            {recipesButton}
          </>
        ) : (
          <>
            {loading && !masterItems.length && !stockIssues.catalog && <p className={styles.stockPending} role="status">Memuat daftar penerimaan…</p>}
            {!loading && !stockIssues.catalog && !masterItems.length && <p className={styles.stockPending} role="status">Belum ada item penerimaan. Hubungi Master untuk menambahkan bahan atau kemasan.</p>}
            {(canReceive || canAdjustSupplies) && <OperatorActions
              locationId={locationId}
              recipeVersions={recipeVersions}
              ingredientItems={countItems}
              receiveItems={masterItems}
              requestedAction={!loading && canReceive && navigation?.requestedAction === "receive" ? "receive" : undefined}
              onActionOpened={navigation?.onActionOpened}
              visibleKinds={[...(canReceive ? ["receive" as const] : []), ...(canAdjustSupplies ? ["adjust_ingredient" as const] : [])]}
              onCommitted={refresh}
            />}
            {!stockIssues.supplies && <article className={`${styles.panel} ${styles.supplyList}`}>
              <h3>Stok dapur saat ini</h3>
              {inventory.length ? (
                [...inventory]
                  .sort((first, second) => (first.inventory_items?.name ?? "").localeCompare(second.inventory_items?.name ?? "", "id-ID"))
                  .map((item) => (
                    <div className={styles.row} key={item.item_id}>
                      <div>
                        <strong>{item.inventory_items?.name ?? "Item"}</strong>
                        <small>
                          {item.inventory_items?.category === "packaging" ? "Kemasan" : "Bahan baku"}
                          {Number(item.quantity) <= 0 ? " · Habis" : Number(item.quantity) <= Number(item.safety_stock) ? " · Menipis" : ""}
                        </small>
                      </div>
                      <div className={styles.quantity}>
                        <strong>{displayStockQuantity(Number(item.quantity), item.inventory_items)}</strong>
                      </div>
                    </div>
                  ))
              ) : (
                <p role="status">{loading ? "Memuat bahan dan kemasan…" : "Belum ada stok tercatat. Gunakan Terima stok saat barang datang."}</p>
              )}
            </article>}
            <details className={styles.homeDetails} key="inventory-tools">
              <summary><span>Hitung fisik dan stok terbuang</span></summary>
              <div className={styles.homeDetailsBody}>
                {loading && !countPlan ? <p role="status">Memuat pemeriksaan stok…</p> : (
                  <>
                    {auditNotice}
                    {!countPlan && <div className={styles.stockStatus} role="status">
                      <span>Daftar hitung fisik belum bisa dimuat.</span>
                      <button data-ui="secondary" type="button" className={styles.taskButton} onClick={retryStock}>Coba lagi</button>
                    </div>}
                    <OperatorActions locationId={locationId} recipeVersions={recipeVersions} countItems={countItems}
                      countPlan={countPlan} preparedBatches={preparedBatches}
                      visibleKinds={[...(countPlan && !auditClosed ? ["count" as const] : []),
                        ...((!stockIssues.supplies && countItems.length) || (!batchesError && preparedBatches.length) ? ["waste" as const] : [])]}
                      onCommitted={refresh} />
                  </>
                )}
              </div>
            </details>
          </>
        )}
      </div>
    );
  }
  if (view === "Resep") {
    const recipe = recipes.find((item) => item.id === selectedRecipeId);
    const version = recipe?.recipe_versions.find((item) => item.version === recipe.active_version);
    if (recipe && version) {
      const cups = version.batch_ml / version.serving_ml;
      const lines = version.recipe_version_lines;
      const mix = lines.find(({inventory_items: item}) =>
        item?.name === "Premix Krimer" && item.unit === "g");
      const mixGrams = Number(mix?.quantity);
      const half = quantity.format(mixGrams / 2);
      const note = version.note || "";
      const standardMix = mixGrams > 0 && note.startsWith("Premix krimer 1:1");
      const nutella = lines.find(({inventory_items: item}) =>
        item?.name === "Premix Nutella" && item.unit === "ml");
      const extra = standardMix
        ? note.split("Jangan tambahkan lagi. ").slice(1).join("Jangan tambahkan lagi. ")
        : "";
      return <div className={styles.wrap}><article className={styles.recipeDetail}>
        {!navigation && <button data-ui="back" type="button" className={styles.backButton} onClick={() => setLocalRecipeId(null)}>Kembali ke daftar resep</button>}
        <header className={styles.recipeHero}><div>
          <span>RESEP AKTIF · V{version.version}</span>
          <h2>{recipe.name}</h2>
          <p>1 batch untuk {quantity.format(cups)} gelas · Target {quantity.format(version.batch_ml)} ml</p>
        </div><DrinkPhoto name={recipe.name} className={styles.heroDrink}/></header>
        {nutella && <section style={{padding:"16px 20px",background:"#f8f1e5",color:"#151811"}}>
          <h3 style={{fontSize:21,margin:"0 0 8px"}}>01 · Premix Nutella 1:1</h3>
          <p style={{fontSize:15,lineHeight:1.5,margin:0}}>Aduk 90 g Nutella dengan 90 ml air panas sampai larut. Takar <strong>{quantity.format(nutella.quantity)} ml premix jadi</strong> untuk {quantity.format(cups)} gelas. Gunakan hanya volume yang ditakar.</p>
        </section>}
        {standardMix && <section style={{padding:"16px 20px",background:"#f8f1e5",color:"#151811"}}>
          <span style={{fontSize:12,fontWeight:700}}>01 · UNTUK {quantity.format(cups)} GELAS</span>
          <h3 style={{fontSize:21,margin:"6px 0 12px"}}>Premix krimer 1:1</h3>
          <div style={{display:"grid",gridTemplateColumns:"1fr auto 1fr",alignItems:"center",gap:8,textAlign:"center",fontSize:13}}>
            <div style={{padding:"10px 4px",background:"white",borderRadius:10}}>
              <strong style={{fontSize:22}}>{half} g</strong><br/>Krimer bubuk
            </div>
            <strong style={{fontSize:22}}>+</strong>
            <div style={{padding:"10px 4px",background:"white",borderRadius:10}}>
              <strong style={{fontSize:22}}>{half} ml</strong><br/>Air minum hangat
            </div>
          </div>
          <p style={{fontSize:15,lineHeight:1.5,margin:"12px 0 0"}}>Aduk sampai larut. Tutup wadah bersih dan beri label waktu pembuatan. Segera simpan di kulkas (maks. 4 °C) selama <strong>24 jam sebelum dipakai</strong>. Ikuti petunjuk penyimpanan produsen. Timbang <strong>{quantity.format(mixGrams)} g premix jadi</strong> untuk satu batch. Air sudah termasuk, cukup tambahkan sekali.</p>
        </section>}
        <section style={{padding:"18px 16px"}}>
          <h3 style={{margin:"0 0 12px",fontSize:19}}>{standardMix || nutella ? "02" : "01"} · Takaran bahan</h3>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:14,lineHeight:1.4}}>
            <thead><tr style={{textAlign:"right",fontSize:12}}>
              <th style={{textAlign:"left",paddingBottom:8}}>Bahan</th>
              <th>1 gelas</th><th>{quantity.format(cups)} gelas</th>
            </tr></thead>
            <tbody>{lines.map((line,index) => {
              const item = line.inventory_items;
              const unit = item?.unit ?? "";
              const cell = {textAlign:"right" as const,whiteSpace:"nowrap" as const,paddingLeft:6};
              return <tr key={index} style={{borderTop:"1px solid #d7ccbb"}}>
                <th scope="row" style={{padding:"11px 0",textAlign:"left",overflowWrap:"anywhere",fontWeight:500}}>
                  {line === mix ? "Premix krimer jadi" : item?.name ?? "Bahan"}
                </th>
                <td style={cell}>{quantity.format(line.quantity / cups)} {unit}</td>
                <td style={{...cell,fontWeight:750}}>{quantity.format(line.quantity)} {unit}</td>
              </tr>;
            })}</tbody>
          </table>
          <p style={{fontSize:13}}>Target per gelas {version.serving_ml} ml · Gunakan ≤ {version.carry_days} hari</p>
          {note && note !== "New Recipe" && <details open={!standardMix && !nutella} style={{fontSize:14,lineHeight:1.5}}>
            <summary style={{cursor:"pointer",padding:"12px 0",fontWeight:700}}>Catatan resep</summary>
            {extra || note}
          </details>}
        </section>
        <section className={styles.recipeSection}>
          <div><span>{standardMix || nutella ? "03" : "02"} · PRODUKSI</span><h3>Campur dan catat</h3></div>
          <ol className={styles.workSteps}>
            <li>Ukur bahan sesuai kolom {quantity.format(cups)} gelas.</li>
            <li>Campur dalam wadah bersih sampai rata. Periksa volume akhir.</li>
            <li>Catat batch di menu <strong>Produksi</strong>.</li>
          </ol>
        </section>
      </article></div>;
    }
    return <div className={styles.wrap}><article className={styles.panel}><div className={styles.panelHead}><div><h3>Resep kerja</h3><p>Pilih produk, ikuti takaran, lalu catat produksi.</p></div></div><div className={styles.recipeCards}>{recipes.map((item)=>{const active=item.recipe_versions.find((entry)=>entry.version===item.active_version);return <button type="button" className={styles.recipeCard} key={item.id} disabled={!active} onClick={()=>openRecipe(item.id)}><DrinkPhoto name={item.name} className={styles.cardDrink}/><span>{active ? `AKTIF · V${item.active_version}` : "BELUM TERSEDIA"}</span><strong>{item.name}</strong><small>{active ? `${quantity.format(active.batch_ml)} mL per batch` : "Resep belum tersedia"}</small><b>{active ? "Lihat resep" : "Minta resep ke admin"}</b></button>;})}</div>{loading?<div className={styles.empty}>Memuat resep…</div>:!recipes.length?<div className={styles.empty}>Belum ada resep aktif. Minta admin menerbitkan resep untuk dapurmu.</div>:null}</article></div>;
  }
  const savedCashDay = cashDay?.day_id && cashDay.opening_cash !== null ? {
    businessDate: cashDay.business_date,
    timezone: cashDay.timezone,
    openingCash: cashDay.opening_cash,
    incomeTotal: cashDay.income_total,
    expenseTotal: cashDay.expense_total,
  } : undefined;
  const closeBlockedReason = loading ? "Memuat pemeriksaan…"
    : closeError ? "Pemeriksaan belum dapat dimuat. Muat ulang sebelum menutup hari."
    : closeStatus.invalidated ? `${closeStatus.invalidationReason ?? "Ada transaksi baru setelah penutupan."} Hubungi admin untuk meninjau ulang.`
    : todayPayments.otherCount ? `${todayPayments.otherCount} baris pembayaran lain (${rupiah.format(todayPayments.other)}) belum termasuk tunai atau QRIS. Minta admin memeriksa pembayaran tersebut.`
    : closeStatus.closed ? "Penutupan hari ini sudah tercatat."
    : "";
  const reviewRequired = loading || closeError || closeStatus.invalidated || todayPayments.otherCount > 0;
  const closeDate = drinkClosePlan && new Date(drinkClosePlan.business_date + "T12:00:00Z")
    .toLocaleDateString("id-ID", { dateStyle: "full", timeZone: "UTC" });
  return (
    <div className={`${styles.wrap} ${styles.closePage}`}>
      {closeDate && <time className={styles.closeDate} dateTime={drinkClosePlan?.business_date}><CalendarDays size={17} aria-hidden="true" />{closeDate}</time>}
      {closeConflict && !loading && !closeError && <div className={styles.warning} role="alert">{closeConflict}</div>}
      {closeStatus.closed && !reviewRequired ? <article className={styles.panel} role="status"><h3>Penutupan sudah tercatat.</h3><p>Hasil stok dan kas tersimpan. Jumlah batch tetap sama.</p></article> : closeBlockedReason ? <div className={styles.warning} role="status"><strong>{loading ? "Memuat…" : "Langkah berikutnya"}</strong><p>{closeBlockedReason}</p>{!loading && closeError ? <button data-ui="secondary" type="button" className={styles.taskButton} onClick={refresh}>Muat ulang</button> : null}</div> : null}
      {/* Keep the drink draft mounted during a cash refresh. A different date,
          location or stock snapshot remounts the keyed form in OperatorActions. */}
      {drinkClosePlan && !closeError && !closeStatus.closed && !closeStatus.invalidated && !todayPayments.otherCount ?
        <div hidden={loading}><OperatorActions
        locationId={locationId}
        recipeVersions={[]}
        drinkClosePlan={drinkClosePlan}
        expectedCashSales={todayPayments.cash}
        expectedQrisSales={todayPayments.qris}
        cashDay={savedCashDay}
        visibleKinds={["close"]}
        onCloseConflict={message => { setCloseConflict(message); setLoading(true); refresh(); }}
        onCommitted={() => { setCloseConflict(""); setDrinkClosePlan(null); setLoading(true); refresh(); }}
      /></div> : null}
      {drinkClosePlan?.closed && <article className={styles.panel} aria-label="Sisa minuman jadi">
        <h3>Rekonsiliasi stok</h3>
        {drinkClosePlan.recorded ? drinkClosePlan.drinks.length ? drinkClosePlan.drinks.map(drink => (
          <div className={styles.row} key={drink.recipe_id}>
            <div><strong>{drink.name}</strong><small>Stok sistem: {quantity.format(drink.expected_cups)} porsi</small></div>
            <div className={styles.quantity}><strong>Realisasi: {quantity.format(drink.actual_cups!)} porsi</strong>
              <small className={drink.variance_cups ? styles.difference : styles.matched}>{drink.variance_cups ? `Selisih ${drink.variance_cups > 0 ? "+" : ""}${quantity.format(drink.variance_cups)} porsi` : "Sesuai"}</small>
            </div>
          </div>)) : <p>Tidak ada sisa minuman saat diperiksa.</p> : <p>Sisa minuman belum dicatat pada penutupan lama ini.</p>}
      </article>}
      {drinkClosePlan?.closed && <article className={styles.panel} aria-label="Rekonsiliasi kas">
        <h3>Rekonsiliasi kas</h3>
        {[
          { name: "Tunai", expected: closeStatus.expectedCash, actual: closeStatus.actualCash, variance: closeStatus.cashVariance },
          { name: "QRIS", expected: closeStatus.expectedQris, actual: closeStatus.actualQris, variance: closeStatus.qrisVariance },
        ].map(payment => (
          <div key={payment.name} className={styles.row}>
            <div><strong>{payment.name}</strong><small>Seharusnya {rupiah.format(payment.expected)}</small>
              <small>Realisasi {payment.actual === null ? "belum diisi" : rupiah.format(payment.actual)}</small></div>
            <div className={styles.quantity}><strong className={payment.variance ? styles.difference : styles.matched}>
                {payment.variance === null || reviewRequired ? "—" : !payment.variance ? "Sesuai" : (payment.variance > 0 ? "+" : "") + rupiah.format(payment.variance)}
              </strong>
              {closeStatus.invalidated ? <small>Perlu ditinjau ulang</small> : Boolean(payment.variance) && <small>Selisih</small>}</div>
          </div>
        ))}
      </article>}
      {!loading && !closeError && <details className={`${styles.panel} ${styles.cashNotes}`} onToggle={event => setShowCashLedger(event.currentTarget.open)}>
        <summary><NotebookText size={20} aria-hidden="true" />Catatan kas hari ini<ChevronDown size={19} aria-hidden="true" /></summary>
        <p>{quantity.format(closeStatus.sales)} baris penjualan tercatat hari ini.</p>
        {showCashLedger && <OperatorCashDay key={locationId} locationId={locationId} onCommitted={refresh} />}
      </details>}
    </div>
  );
}

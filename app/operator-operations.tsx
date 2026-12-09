"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { OperatorActions, type StockCountPlan } from "./operator-actions";
import { OperatorCashDay } from "./operator-cash-day";
import { LiveDrinkStock } from "./live-drink-stock";
import { OperatorDrinkStock, type DrinkStock } from "./operator-drink-stock";
import styles from "./operator-home.module.css";

type View = "Produksi" | "Stok" | "Resep" | "Tutup Hari";
export type StockSection = "drinks" | "supplies";
type OperatorOperationsNavigation = {
  stockSection: StockSection;
  requestedAction?: "receive" | "production";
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
  selling_price: number;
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
      inventory_items: { name: string; unit: string; standard_unit_cost: number } | null;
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

type CloseStatus = { sales: number; counted: boolean; reconciled: boolean; closed: boolean; invalidated: boolean; invalidationReason: string | null; expectedCash: number; expectedQris: number; actualCash: number | null; actualQris: number | null; cashVariance: number | null; qrisVariance: number | null };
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
type OpnameLine = {
  system_quantity: number;
  physical_quantity: number;
  inventory_items: ({ name: string; unit: string } & InventoryStockOptions) | null;
};
type ClosePlan = StockCountPlan & {
  count_current: boolean;
  has_count: boolean;
  last_count_lines: OpnameLine[];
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

async function readPreparedBatches(db: ReturnType<typeof createClient>, locationId: string) {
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
    const result = await query;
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
  const [inventory, setInventory] = useState<Inventory[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchesError, setBatchesError] = useState(false);
  const [drinkStock, setDrinkStock] = useState<DrinkStock[] | null>(null);
  const [drinkStockError, setDrinkStockError] = useState(false);
  const [batchAudits, setBatchAudits] = useState<BatchAudit[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [productionPeriod, setProductionPeriod] = useState<ProductionPeriod>("day");
  const [productionRecap, setProductionRecap] = useState<ProductionRecap | null>(null);
  const [productionRecapError, setProductionRecapError] = useState(false);
  const [masterItems, setMasterItems] = useState<MasterItem[]>([]);
  const [closeStatus, setCloseStatus] = useState<CloseStatus>({ sales: 0, counted: false, reconciled: false, closed: false, invalidated: false, invalidationReason: null, expectedCash: 0, expectedQris: 0, actualCash: null, actualQris: null, cashVariance: null, qrisVariance: null });
  const [lastOpname, setLastOpname] = useState<OpnameLine[]>([]);
  const [todayPayments, setTodayPayments] = useState({ cash: 0, qris: 0, other: 0, otherCount: 0 });
  const [countPlan, setCountPlan] = useState<ClosePlan | null>(null);
  const loadedLocation = useRef("");
  const [cashDay, setCashDay] = useState<CashDaySummary | null>(null);
  const [cashDayUnavailable, setCashDayUnavailable] = useState(false);
  const [closeError, setCloseError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [localRecipeId, setLocalRecipeId] = useState<string | null>(null);
  const stockSection = navigation?.stockSection ?? localStockSection;
  const openStockSection = navigation?.openStockSection ?? setLocalStockSection;
  const selectedRecipeId = navigation ? navigation.recipeId : localRecipeId;
  const openRecipe = navigation?.openRecipe ?? setLocalRecipeId;
  const showDrinkStock = view === "Produksi" || view === "Stok";
  useEffect(() => {
    if (!showDrinkStock) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await createClient()
          .rpc("get_operator_drink_stock", { p_location_id: locationId })
          .abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) throw error;
        setDrinkStock((data ?? []) as DrinkStock[]);
        setDrinkStockError(false);
      } catch {
        if (!controller.signal.aborted) {
          setDrinkStock(null);
          setDrinkStockError(true);
        }
      }
    })();
    return () => controller.abort();
  }, [locationId, reloadKey, showDrinkStock]);
  useEffect(() => {
    let active = true;
    void (async () => {
      if (loadedLocation.current !== locationId) setLoading(true);
      setError("");
      try {
        const db = createClient();
        const [inventoryResult, recipeResult, batchResult, itemResult, countPlanResult, batchAuditResult, productionRecapResult, cashDayResult] =
          await Promise.all([
            db
              .from("location_inventory")
              .select(
                "item_id,quantity,par_level,safety_stock,inventory_items(name,unit,category,operator_stock_tracked,operator_stock_unit)",
              )
              .eq("location_id", locationId),
            db
              .from("recipes")
              .select(
                "id,name,selling_price,active_version,recipe_versions(id,version,batch_ml,serving_ml,carry_days,note,recipe_version_lines(quantity,inventory_items(name,unit,standard_unit_cost)))",
              )
              .order("name"),
            readPreparedBatches(db, locationId),
            db.from("inventory_items").select("id,name,unit,operator_stock_tracked,operator_stock_unit").order("name"),
            db.rpc("get_operator_count_plan", { p_location_id: locationId }),
            db
              .from("audit_logs")
              .select("id,action,before_data,after_data,created_at")
              .eq("location_id", locationId)
              .eq("entity_type", "production_batches")
              .order("created_at", { ascending: false })
              .limit(12),
            db.rpc("get_production_movement_recap", {
              p_location_id: locationId,
              p_period: productionPeriod,
            }),
            db.rpc("get_operator_cash_day", { p_location_id: locationId, p_business_date: null }),
          ]);
        if (!active) return;
        if (
          inventoryResult.error ||
          recipeResult.error ||
          itemResult.error
        ) {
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
        const unavailableCashSchema = cashDayResult.error?.code === "PGRST202" || cashDayResult.error?.code === "42883";
        setCashDayUnavailable(unavailableCashSchema);
        const cashSummary = cashDayResult.data as CashDaySummary | null;
        const validCashSummary = Boolean(cashSummary && typeof cashSummary.business_date === "string" && typeof cashSummary.timezone === "string" && typeof cashSummary.is_open === "boolean" && (cashSummary.opening_cash === null || Number.isFinite(Number(cashSummary.opening_cash))) && Number.isFinite(Number(cashSummary.income_total)) && Number.isFinite(Number(cashSummary.expense_total)));
        setCashDay(cashDayResult.error || !cashSummary || !validCashSummary ? null : {
          ...cashSummary,
          opening_cash: cashSummary.opening_cash === null ? null : Number(cashSummary.opening_cash),
          income_total: Number(cashSummary.income_total),
          expense_total: Number(cashSummary.expense_total),
        });
        const plan = countPlanResult.data as ClosePlan | null;
        const validPlan = Boolean(plan && typeof plan.count_current === "boolean" && Array.isArray(plan.items) && plan.payments && typeof plan.business_date === "string" && typeof plan.timezone === "string");
        const closePlan = countPlanResult.error || !validPlan ? null : plan;
        setCountPlan(closePlan);
        setCloseError(!closePlan || Boolean((cashDayResult.error && !unavailableCashSchema) || (!cashDayResult.error && (!validCashSummary || cashSummary?.business_date !== closePlan?.business_date))));
        setTodayPayments(closePlan?.payments ?? { cash: 0, qris: 0, other: 0, otherCount: 0 });
        const reconciliation = closePlan?.reconciliation;
        setLastOpname(closePlan?.last_count_lines ?? []);
        loadedLocation.current = locationId;
        setCloseStatus({ sales: closePlan?.payments.sales ?? 0, counted: Boolean(closePlan?.count_current || (reconciliation?.closed_at && closePlan?.has_count)), reconciled: Boolean(reconciliation), closed: Boolean(reconciliation?.closed_at), invalidated: Boolean(reconciliation?.invalidated_at), invalidationReason: reconciliation?.invalidation_reason ?? null, expectedCash: Number(reconciliation?.expected_cash ?? 0), expectedQris: Number(reconciliation?.expected_qris ?? 0), actualCash: reconciliation?.actual_cash ?? null, actualQris: reconciliation?.actual_qris ?? null, cashVariance: reconciliation?.cash_variance ?? null, qrisVariance: reconciliation?.qris_variance ?? null });
      } catch {
        if (active) {
          setError("Koneksi terputus. Data belum dapat diperbarui; coba lagi sebelum mencatat aktivitas.");
          setCountPlan(null);
          setCloseError(true);
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [locationId, productionPeriod, reloadKey]);
  // Master can publish a new recipe while an operator keeps the dashboard open.
  // Refresh the operational source of truth without requiring a logout.
  useEffect(() => {
    const interval = window.setInterval(
      () => setReloadKey((key) => key + 1),
      45_000,
    );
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
  const now = Date.now();
  const batchEntries = batches.map((batch) => ({
    batch,
    label: `${batch.recipe_versions?.recipes?.name ?? "Minuman"} · ${batchDate.format(new Date(batch.produced_at))} WIB`,
    expired: batch.status === "expired" || Date.parse(batch.use_by) <= now,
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
  const expiredCount = drinkStock
    ? drinkStock.reduce((sum, stock) => sum + Number(stock.expired_batch_count), 0)
    : preparedBatches.filter((batch) => batch.expired).length;
  const totalReadyBatches = drinkStock?.reduce((sum, stock) => sum + Number(stock.batch_count), 0);
  const refresh = () => setReloadKey((key) => key + 1);
  const productionAction = recipeVersions.length > 0 ? (
    <OperatorActions
      locationId={locationId}
      recipeVersions={recipeVersions}
      visibleKinds={["production"]}
      requestedAction={view === "Stok" && navigation?.requestedAction === "production" ? "production" : undefined}
      onActionOpened={navigation?.onActionOpened}
      onCommitted={refresh}
    />
  ) : !loading && navigation?.requestedAction === "production" ? (
    <p className={styles.homeSecondaryNote} role="status">Hubungi Master untuk mengaktifkan resep sebelum mencatat produksi.</p>
  ) : null;
  const productionStock = view === "Stok" ? (
    <LiveDrinkStock locationId={locationId} revision={reloadKey}>{productionAction}</LiveDrinkStock>
  ) : (
    <OperatorDrinkStock stock={drinkStock} unavailable={drinkStockError}>{productionAction}</OperatorDrinkStock>
  );
  const recipesButton = navigation ? (
    <button className={styles.taskButton} type="button" onClick={() => navigation.openView("Resep")}>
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
          <button type="button" onClick={refresh}>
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
  if (view === "Stok")
    return (
      <div className={styles.wrap}>
        <time className={styles.homeSecondaryNote} dateTime={todayInJakarta()}>{stockDate.format(now)}</time>
        <nav className={styles.taskTabs} aria-label="Jenis stok">
          <button type="button" aria-pressed={stockSection === "drinks"} onClick={() => openStockSection("drinks")}>
            Minuman
          </button>
          <button type="button" aria-pressed={stockSection === "supplies"} onClick={() => openStockSection("supplies")}>
            Bahan &amp; kemasan
          </button>
        </nav>
        {stockSection === "drinks" ? (
          <>
            {productionStock}
            <details
              className={styles.homeDetails}
              key="manage-batches"
              open={manageBatchesExpanded}
              onToggle={(event) => setManageBatchesExpanded(event.currentTarget.open)}
            >
              <summary>
                <span>Kelola batch</span>
                {expiredCount > 0 ? <small>{quantity.format(expiredCount)} kedaluwarsa</small> : null}
              </summary>
              <div className={styles.homeDetailsBody}>
                {batchesError ? (
                  <div className={styles.warning}><span role="status">Batch belum dapat dimuat.</span> <button className={styles.taskButton} type="button" onClick={refresh}>Coba lagi</button></div>
                ) : preparedBatches.length ? (
                  <p className={styles.homeSecondaryNote}>Batch kedaluwarsa ditampilkan lebih dulu saat memilih batch untuk dikeluarkan.</p>
                ) : (
                  <p className={styles.homeSecondaryNote}>{loading ? "Memuat batch…" : "Belum ada batch yang bisa dikeluarkan."}</p>
                )}
                <OperatorActions
                  locationId={locationId}
                  recipeVersions={recipeVersions}
                  drinkStock={drinkStock ?? []}
                  preparedBatches={preparedBatches}
                  visibleKinds={[
                    ...(drinkStock?.length ? ["adjust_batch" as const] : []),
                    ...(!batchesError && preparedBatches.length ? ["discard" as const] : []),
                  ]}
                  onCommitted={refresh}
                />
                {navigation ? (
                  <p className={styles.homeSecondaryNote}>
                    <button className={styles.taskButton} type="button" onClick={() => navigation.openView("Produksi")}>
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
            <OperatorActions
              locationId={locationId}
              recipeVersions={recipeVersions}
              ingredientItems={countItems}
              receiveItems={masterItems}
              requestedAction={!loading && navigation?.requestedAction === "receive" ? "receive" : undefined}
              onActionOpened={navigation?.onActionOpened}
              visibleKinds={["receive", ...(countItems.length ? ["adjust_ingredient" as const] : [])]}
              onCommitted={refresh}
            />
            <article className={styles.panel}>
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
                <p>{loading ? "Memuat bahan dan kemasan…" : "Belum ada bahan atau kemasan tercatat."}</p>
              )}
            </article>
            <details className={styles.homeDetails} key="inventory-tools">
              <summary><span>Hitung fisik dan stok terbuang</span></summary>
              <div className={styles.homeDetailsBody}>
                <OperatorActions
                  locationId={locationId}
                  recipeVersions={recipeVersions}
                  countItems={countItems}
                  countPlan={countPlan}
                  preparedBatches={preparedBatches}
                  visibleKinds={["count", "waste"]}
                  onCommitted={refresh}
                />
              </div>
            </details>
          </>
        )}
      </div>
    );
  if (view === "Resep") {
    const recipe = recipes.find((item) => item.id === selectedRecipeId);
    const version = recipe?.recipe_versions.find((item) => item.version === recipe.active_version);
    if (recipe && version) return <div className={styles.wrap}><article className={styles.recipeDetail}>
      {!navigation ? (
        <button type="button" className={styles.backButton} onClick={() => setLocalRecipeId(null)}>
          Kembali ke daftar resep
        </button>
      ) : null}
      <header className={styles.recipeHero}><div><span>RESEP AKTIF · V{version.version}</span><h2>{recipe.name}</h2><p>{version.note && version.note !== "New Recipe" ? version.note : "Standar produksi dari Kawansela Master."}</p></div><b>AKTIF</b></header>
      <div className={styles.recipeMetrics}><div><span>Hasil batch</span><strong>{quantity.format(version.batch_ml)} mL</strong></div><div><span>Porsi</span><strong>{quantity.format(version.serving_ml)} mL</strong></div><div><span>Estimasi hasil</span><strong>{Math.floor(version.batch_ml / version.serving_ml)} cup</strong></div><div><span>Gunakan ≤</span><strong>{version.carry_days} hari</strong></div></div>
      <section className={styles.recipeSection}><div><span>01 · SIAPKAN</span><h3>Bahan</h3></div><div className={styles.ingredientList}>{version.recipe_version_lines.map((line,index)=><div key={`${line.inventory_items?.name}-${index}`}><span>{line.quantity} {line.inventory_items?.unit}</span><strong>{line.inventory_items?.name ?? "Bahan"}</strong></div>)}</div></section>
      <section className={styles.recipeSection}><div><span>02 · KERJAKAN</span><h3>Urutan produksi</h3></div><ol className={styles.workSteps}><li>Siapkan wadah produksi bersih.</li><li>Ukur bahan mengikuti daftar di atas.</li><li>Campurkan sesuai standar produk.</li><li>Buka menu <strong>Produksi</strong> untuk mencatat batch yang dibuat.</li></ol></section>
      <footer className={styles.recipeCallout}>Operator hanya menjalankan resep ini. Perubahan nama, bahan, atau versi dilakukan oleh Master.</footer>
    </article></div>;
    return <div className={styles.wrap}><article className={styles.panel}><div className={styles.panelHead}><div><h3>Resep kerja</h3><p>Pilih produk, ikuti takaran, lalu catat produksi.</p></div></div><div className={styles.recipeCards}>{recipes.map((item)=>{const active=item.recipe_versions.find((entry)=>entry.version===item.active_version);return <button type="button" className={styles.recipeCard} key={item.id} disabled={!active} onClick={()=>openRecipe(item.id)}><span>{active ? `AKTIF · V${item.active_version}` : "BELUM TERSEDIA"}</span><strong>{item.name}</strong><small>{active ? `${quantity.format(active.batch_ml)} mL per batch` : "Resep belum tersedia"}</small><b>{active ? "Lihat resep" : "Minta resep ke admin"}</b></button>;})}</div>{loading?<div className={styles.empty}>Memuat resep…</div>:!recipes.length?<div className={styles.empty}>Belum ada resep aktif. Minta admin menerbitkan resep untuk gerobakmu.</div>:null}</article></div>;
  }
  const today = countPlan ? new Date(countPlan.business_date + "T12:00:00Z").toLocaleDateString("id-ID", { dateStyle: "full", timeZone: "UTC" }) : "—";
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
    : !cashDayUnavailable && !cashDay?.is_open ? "Mulai hari dan simpan modal awal terlebih dahulu."
    : !closeStatus.counted ? countPlan?.has_count ? "Stok berubah setelah dihitung. Hitung kembali stok harian sebelum mencocokkan kas." : "Hitung stok harian, lalu cocokkan tunai dan QRIS."
    : "";
  const reviewRequired = loading || closeError || closeStatus.invalidated || todayPayments.otherCount > 0;
  const cashEstimate = savedCashDay ? savedCashDay.openingCash + todayPayments.cash + savedCashDay.incomeTotal - savedCashDay.expenseTotal : null;
  return (
    <div className={styles.wrap}>
      <OperatorCashDay key={`${locationId}-${closeStatus.closed ? "closed" : "open"}`} locationId={locationId} onCommitted={refresh} />
      {closeStatus.closed && !reviewRequired ? <article className={styles.panel} role="status"><h3>Penutupan sudah tercatat.</h3><p>Lihat hasilnya di detail pemeriksaan.</p></article> : closeBlockedReason ? <div className={styles.warning} role="status"><strong>{loading ? "Memuat…" : "Langkah berikutnya"}</strong><p>{closeBlockedReason}</p>{!loading && closeError ? <button type="button" className={styles.taskButton} onClick={refresh}>Muat ulang</button> : null}</div> : <p>Stok fisik sudah dihitung. Cocokkan uang sebelum menyimpan penutupan.</p>}
      {cashDayUnavailable && !closeStatus.closed ? <p role="status">Kas harian belum aktif. Penutupan masih memakai formulir modal awal sebelumnya.</p> : null}
      {!loading && !closeError && !closeStatus.closed ? <OperatorActions
        locationId={locationId}
        recipeVersions={recipeVersions}
        countItems={countItems}
        countPlan={countPlan}
        expectedCashSales={todayPayments.cash}
        expectedQrisSales={todayPayments.qris}
        cashDay={savedCashDay}
        visibleKinds={closeBlockedReason ? ["count"] : ["close", "count"]}
        onCommitted={refresh}
      /> : null}
      <details className={styles.panel}>
        <summary>Detail pemeriksaan</summary>
        <p>{today}</p>
        <div className={styles.row}><div><strong>Penjualan hari ini</strong><small>{loading ? "Memuat…" : closeError ? "Belum dapat dipastikan" : `${closeStatus.sales} baris penjualan tercatat`}</small></div><span className={styles.state}>{loading ? "MEMUAT" : closeError ? "PERIKSA" : "TERCATAT"}</span></div>
        <div className={styles.row}><div><strong>Hitung stok fisik</strong><small>{closeStatus.counted ? `${lastOpname.length} item tercatat hari ini` : "Belum tercatat hari ini"}</small></div><span className={styles.state}>{loading ? "MEMUAT" : closeStatus.counted ? "TERCATAT" : "BELUM"}</span></div>
        <div className={styles.row}><div><strong>Penutupan</strong><small>Tunai dan QRIS diperiksa terpisah.</small></div><span className={styles.state}>{loading ? "MEMUAT" : closeStatus.invalidated ? "TINJAU ULANG" : closeStatus.reconciled ? "TERCATAT" : "BELUM"}</span></div>
        {savedCashDay ? <><div className={styles.row}><strong>Modal awal</strong><span>{rupiah.format(savedCashDay.openingCash)}</span></div><div className={styles.row}><strong>Kas masuk lain</strong><span>{rupiah.format(savedCashDay.incomeTotal)}</span></div><div className={styles.row}><strong>Pengeluaran kas</strong><span>{rupiah.format(savedCashDay.expenseTotal)}</span></div></> : null}
        <div className={styles.row}><div><strong>Tunai</strong><small>{closeError || loading ? "Belum dapat dipastikan" : closeStatus.reconciled && !closeStatus.invalidated ? `Seharusnya ${rupiah.format(closeStatus.expectedCash)}` : cashEstimate !== null ? `Perkiraan ${rupiah.format(cashEstimate)} sebelum refund penutupan` : `Penjualan tercatat ${rupiah.format(todayPayments.cash)}`}</small><small>Aktual {closeStatus.actualCash === null ? "belum diisi" : rupiah.format(closeStatus.actualCash)}</small></div><div className={styles.quantity}><strong>{closeStatus.cashVariance === null || reviewRequired ? "—" : rupiah.format(closeStatus.cashVariance)}</strong><small>{closeStatus.invalidated ? "Perlu ditinjau ulang" : "Selisih tunai"}</small></div></div>
        <div className={styles.row}><div><strong>QRIS</strong><small>{closeError || loading ? "Belum dapat dipastikan" : `Penjualan tercatat ${rupiah.format(closeStatus.reconciled && !closeStatus.invalidated ? closeStatus.expectedQris : todayPayments.qris)}`}</small><small>Aktual {closeStatus.actualQris === null ? "belum diisi" : rupiah.format(closeStatus.actualQris)}</small></div><div className={styles.quantity}><strong>{closeStatus.qrisVariance === null || reviewRequired ? "—" : rupiah.format(closeStatus.qrisVariance)}</strong><small>Selisih QRIS</small></div></div>
        {lastOpname.length ? <><h3>Selisih stok terakhir</h3><p>{lastOpname.filter((line) => Number(line.physical_quantity) !== Number(line.system_quantity)).length} item berselisih</p>{lastOpname.filter((line) => Number(line.physical_quantity) !== Number(line.system_quantity)).map((line, index) => <div className={styles.row} key={`${line.inventory_items?.name}-${index}`}><div><strong>{line.inventory_items?.name ?? "Item"}</strong><small>Sistem {displayStockQuantity(Number(line.system_quantity), line.inventory_items)}</small></div><div className={styles.quantity}><strong>{displayStockQuantity(Number(line.physical_quantity) - Number(line.system_quantity), line.inventory_items)}</strong><small>Selisih hasil hitung</small></div></div>)}</> : null}
      </details>
    </div>
  );
}

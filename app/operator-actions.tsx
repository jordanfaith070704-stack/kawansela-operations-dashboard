"use client";

import { FormEvent, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { entryUnits, toBaseQuantity, type ConversionResult, type EntryUnit } from "@/lib/operator-units";
import { countedDrinks, type DrinkClosePlan, type DrinkCount } from "@/lib/operator-close-drinks";
import type { DrinkStock } from "./operator-drink-stock";
import { GuideVideo } from "./guide-dialog";
import { stockGuideFilms, type StockGuideFilm } from "./stock-guide-films";
import styles from "./operator-actions.module.css";
import {
  forgetStock, readPendingStock, rememberStock, stockMovementAction, stockStoragePrefix,
  useStockActor, type PendingStockMovement,
} from "./stock-movement-pending";

/** Transactional actions use the existing server-side RPCs. */
export const OPERATOR_RPC = {
  createProduction: "create_production_batch",
  createProductionBatches: "create_production_batches",
  discardRemainingBatches: "discard_remaining_batches",
  adjustBatchStock: "set_operator_batch_count",
  adjustIngredientStock: "set_operator_ingredient_quantity",
  recordStockMovement: "record_operator_stock_movement",
  completeStockOpname: "record_operator_stock_count",
  closeDay: "close_operator_drink_day",
} as const;

export type RecipeVersionOption = { id: string; name: string; version: number; batchMl?: number; servingMl?: number };
export type CountItem = {
  id: string;
  name: string;
  unit: string;
  systemQuantity: number;
  operatorStockUnit?: "L" | null;
};
export type StockCountPlan = {
  business_date: string;
  timezone: string;
  items: Array<CountItem & { daily: boolean; updatedAt: string }>;
};
export type ReceiveItem = { id: string; name: string; unit: string; operatorStockUnit?: "L" | null };
export type PreparedBatch = { id: string; name: string; remainingMl: number; expired?: boolean };
const discardReasons = {
  expired: "Kedaluwarsa",
  spill: "Tumpah",
  damaged: "Rusak",
  remake: "Salah buat",
} as const;
type DiscardReason = keyof typeof discardReasons;

export type OperatorAction =
  | {
      kind: "receive";
      requestId: string;
      locationId: string;
      itemId: string;
      quantity: number;
      purchaseTotal?: number;
      reference: string;
      note: string;
    }
  | {
      kind: "production";
      locationId: string;
      recipeVersionId: string;
      producedAt: string | null;
      batchCount: number;
      requestId: string;
    }
  | {
      kind: "waste";
      requestId: string;
      locationId: string;
      itemId: string;
      quantity: number;
      unit: string;
      reason: string;
      note: string;
    }
  | {
      kind: "batch_waste";
      requestId: string;
      locationId: string;
      batchId: string;
      mlWasted: number;
      reason: string;
      note: string;
    }
  | {
      kind: "discard_batches";
      locationId: string;
      batchIds: string[];
      reason: DiscardReason;
    }
  | {
      kind: "adjust_batch";
      locationId: string;
      recipeId: string;
      expectedCount: number;
      targetCount: number;
      requestId: string;
    }
  | {
      kind: "adjust_ingredient";
      locationId: string;
      itemId: string;
      expectedQuantity: number;
      targetQuantity: number;
      requestId: string;
    }
  | {
      kind: "stock_opname";
      locationId: string;
      mode: "daily" | "full";
      businessDate: string;
      requestId: string;
      counts: Array<{ itemId: string; physicalQuantity: number; expectedQuantity: number; updatedAt: string }>;
      note: string;
    }
  | {
      kind: "close_day";
      requestId: string;
      drinkCounts: DrinkCount[];
      locationId: string;
      businessDate: string;
      openingCash: number;
      actualCash: number;
      actualQris: number;
      otherCashIn: number;
      cashRefund: number;
      note: string;
    };

export type OperatorActionResult = { ok: boolean; message?: string };

export type OperatorCashDay = {
  businessDate: string;
  timezone: string;
  openingCash: number;
  incomeTotal: number;
  expenseTotal: number;
};

type Props = {
  locationId: string;
  recipeVersions: RecipeVersionOption[];
  countItems?: CountItem[];
  countPlan?: StockCountPlan | null;
  drinkClosePlan?: DrinkClosePlan | null;
  receiveItems?: ReceiveItem[];
  preparedBatches?: PreparedBatch[];
  drinkStock?: DrinkStock[];
  ingredientItems?: CountItem[];
  /** Sales totals supplied by the parent. */
  expectedCashSales?: number;
  expectedQrisSales?: number;
  /** Saved opening cash and movements from get_operator_cash_day. */
  cashDay?: OperatorCashDay;
  /**
   * Pass a server-side handler here for waste, opname and close-day. This
   * component never writes transactional tables from the browser directly.
   */
  onAction?: (action: OperatorAction) => Promise<OperatorActionResult>;
  onCommitted?: () => void | Promise<void>;
  visibleKinds?: ActionKind[];
  defaultCountMode?: "daily" | "full";
  requestedAction?: "receive" | "production" | "discard_expired";
  onActionOpened?: () => void;
};

type Feedback = {
  tone: "success" | "error" | "neutral";
  message: string;
} | null;

type ActionKind = "receive" | "production" | "waste" | "discard" | "adjust_batch" | "adjust_ingredient" | "count" | "close";

const actionDetails: Record<ActionKind, { title: string; detail: string; summary: string }> = {
  receive: { title: "Terima stok", detail: "Isi jumlah bahan atau kemasan yang baru masuk ke dapur. Kalau datang 10 cup, isi 10.", summary: "Bahan atau kemasan masuk dapur" },
  production: { title: "Catat produksi", detail: "Catat jumlah batch yang baru selesai diracik. Saat disimpan, stok bahan berkurang sesuai resep.", summary: "" },
  discard: { title: "Keluarkan batch", detail: "Semua sisa dari batch yang dipilih akan dicatat sebagai terbuang.", summary: "" },
  adjust_batch: { title: "Ubah stok batch", detail: "Masukkan jumlah batch yang tersedia sekarang.", summary: "" },
  adjust_ingredient: { title: "Edit stok bahan & kemasan", detail: "Masukkan jumlah yang tersedia sekarang.", summary: "" },
  waste: { title: "Catat terbuang", detail: "Catat bahan, kemasan, atau minuman yang dibuang.", summary: "Tumpah, rusak, kedaluwarsa" },
  count: { title: "Hitung fisik", detail: "Hitung bahan dan kemasan, lalu periksa selisihnya.", summary: "Cocokkan dengan stok fisik" },
  close: { title: "Tutup hari", detail: "Cocokkan sisa minuman, tunai, dan QRIS sebelum menyimpan.", summary: "Rekonsiliasi stok minuman, tunai, dan QRIS" },
};

function localBusinessDate(timeZone = "Asia/Jakarta") {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function nowInJakartaInput() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function jakartaInputToIso(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+07:00`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function wholeUnit(unit: string) {
  return ["pcs", "pc", "buah", "unit", "lembar", "cup", "lid", "botol"].includes(unit.toLowerCase().trim());
}

function unitHelp(unit: string) {
  const normalized = unit.toLowerCase().trim();
  if (normalized === "ml") return "Gunakan ml. Contoh: 1 liter = 1.000 ml.";
  if (normalized === "g" || normalized === "gr") return "Gunakan gram. Contoh: 1 kg = 1.000 g.";
  return unit ? `Gunakan satuan ${unit} sesuai item yang dipilih.` : "Pilih item untuk melihat satuan yang digunakan.";
}

const maxIngredientQuantity = 99_999_999_999.999;
const maxBatchCount = 2_147_483_647;
const maxBatchIncrease = 50;
const litersEntry = { value: "liter", label: "L", step: "0.000001", min: "0.000001" } as const;
const litersNumber = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 6 });

function stockDisplayUnit(item: ReceiveItem) {
  return item.operatorStockUnit ?? item.unit;
}

function stockDisplayQuantity(item: ReceiveItem, baseQuantity: number) {
  return item.operatorStockUnit === "L" ? Number((baseQuantity / 1000).toFixed(6)) : baseQuantity;
}

function stockBaseQuantity(item: ReceiveItem, displayedQuantity: number) {
  return item.operatorStockUnit === "L" ? Number((displayedQuantity * 1000).toFixed(3)) : displayedQuantity;
}

function StockInputGuide({ topic }: { topic: StockGuideFilm }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const film = stockGuideFilms[topic];
  return <div className={styles.inputGuide}>
    <button ref={toggle} type="button" className={styles.guideToggle} aria-expanded={open} aria-controls={panelId}
      onClick={() => setOpen(value => !value)}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="10" fill="#ffcb98" /><path d="m10 7 7 5-7 5z" fill="currentColor" />
      </svg>
      <span>Cara input · {film.name}</span>
      <span aria-hidden="true" className={styles.disclosureMark}>{open ? "−" : "+"}</span>
    </button>
    <div id={panelId} hidden={!open}>
      {open && <div className={styles.guideBody}>
        <GuideVideo {...film} />
        <button type="button" className={styles.resumeInput} onClick={() => {
          setOpen(false);
          toggle.current?.focus();
        }}>Kembali mengisi</button>
      </div>}
    </div>
  </div>;
}

function ProductionFields({ recipes }: { recipes: RecipeVersionOption[] }) {
  const [recipeId, setRecipeId] = useState(recipes.length === 1 ? recipes[0].id : "");
  const [batchInput, setBatchInput] = useState("1");
  const recipe = recipes.find(item => item.id === recipeId);
  // Ringkasan hari ini loads drink stock without recipe volumes.
  const lookupId = recipe && (recipe.batchMl == null || recipe.servingMl == null) ? recipe.id : null;
  const [loaded, setLoaded] = useState<{ id: string; batch_ml: number; serving_ml: number } | null>(null);
  useEffect(() => {
    if (!lookupId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const { data, error } = await createClient().from("recipe_versions")
          .select("id,batch_ml,serving_ml").eq("id", lookupId).abortSignal(controller.signal).maybeSingle();
        if (!controller.signal.aborted && !error && data) setLoaded(data);
      } catch {
        // The optional yield preview can be omitted while the operator records production.
      }
    })();
    return () => controller.abort();
  }, [lookupId]);
  const fallback = loaded?.id === recipeId ? loaded : null;
  const batchMl = Number(recipe?.batchMl ?? fallback?.batch_ml);
  const servingMl = Number(recipe?.servingMl ?? fallback?.serving_ml);
  const count = Number(batchInput);
  const cups = recipe && Number.isSafeInteger(count) && count >= 1 && count <= 50 &&
    Number.isSafeInteger(batchMl) && batchMl > 0 && Number.isSafeInteger(servingMl) && servingMl > 0
    ? Math.floor(count * batchMl / servingMl) : null;

  return <>
    <label>Minuman
      <select name="recipeVersionId" required value={recipe?.id ?? ""} onChange={event => setRecipeId(event.target.value)}>
        <option value="" disabled>Pilih minuman</option>
        {recipes.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </label>
    <label>Jumlah batch<input name="batchCount" type="number" min="1" max="50" step="1" inputMode="numeric"
      value={batchInput} onChange={event => setBatchInput(event.target.value)} required /></label>
    {cups !== null && <div className={styles.conversionPreview} role="status">
      <strong>{count} batch menghasilkan {cups} gelas {recipe?.name}.</strong>
    </div>}
    <p className={styles.help}>Di Kasir, setiap gelas yang dijual juga memerlukan satu cup dan satu tutup.</p>
    <details>
      <summary>Catat produksi sebelumnya</summary>
      <label>Waktu produksi (WIB)<input name="producedAt" type="datetime-local" max={nowInJakartaInput()} /></label>
    </details>
  </>;
}

function ingredientEntry(
  item: ReceiveItem,
  inputUnit: EntryUnit,
  quantity: string | number,
  unitsPerPack?: string,
  maxBaseQuantity?: number,
): ConversionResult {
  const useLiters = item.operatorStockUnit === "L";
  const converted = toBaseQuantity({
    baseUnit: item.unit,
    inputUnit: useLiters ? "liter" : inputUnit,
    quantity,
    unitsPerPack,
    allowPack: unitsPerPack !== undefined,
    maxBaseQuantity,
  });
  if (!useLiters || converted.ok) return converted;
  if (maxBaseQuantity !== undefined && stockBaseQuantity(item, Number(quantity)) > maxBaseQuantity) {
    return { ok: false, error: `Jumlah terbuang melebihi stok tersedia (${litersNumber.format(stockDisplayQuantity(item, maxBaseQuantity))} L).` };
  }
  if (converted.error.includes("desimal")) return { ok: false, error: "Gunakan maksimal 6 angka desimal dalam L." };
  return converted;
}

export function OperatorActions({
  locationId,
  recipeVersions,
  countItems = [],
  countPlan,
  drinkClosePlan,
  receiveItems = [],
  preparedBatches = [],
  drinkStock = [],
  ingredientItems = [],
  expectedCashSales = 0,
  expectedQrisSales = 0,
  cashDay,
  onAction,
  onCommitted,
  visibleKinds = ["receive", "production", "waste", "count", "close"],
  defaultCountMode = "daily",
  requestedAction,
  onActionOpened,
}: Props) {
  const [active, setActive] = useState<ActionKind | null>(null);
  const dialogId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogTitleRef = useRef<HTMLHeadingElement>(null);
  const pendingRef = useRef(false);
  const stockActor = useStockActor();
  const stockPrefix = stockActor ? stockStoragePrefix(stockActor, locationId) : null;
  const [savedStock, setSavedStock] = useState<PendingStockMovement | null>(null);
  const acceptsStock = visibleKinds.includes("receive") || visibleKinds.includes("waste");
  const stockForm = active === "receive" || active === "waste";
  const recoveringStock = stockForm && Boolean(savedStock);
  useEffect(() => {
    if (!stockPrefix || !acceptsStock) return;
    const read = () => {
      try { setSavedStock(readPendingStock(stockPrefix, locationId)); }
      catch { /* Retrying in the form explains storage errors before a write. */ }
    };
    read();
    window.addEventListener("storage", read);
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener("focus", read);
    };
  }, [acceptsStock, stockPrefix, locationId]);
  const productionAttempt = useRef<{ signature: string; requestId: string } | null>(null);
  const adjustmentAttempt = useRef<{ signature: string; requestId: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [wasteTarget, setWasteTarget] = useState<"inventory" | "batch">("inventory");
  const [countedValues, setCountedValues] = useState<Record<string, string>>({});
  const [countPlanSnapshot, setCountPlanSnapshot] = useState<StockCountPlan | null>(null);
  const [countMode, setCountMode] = useState<"daily" | "full">("daily");
  const [emptyChecked, setEmptyChecked] = useState(false);
  const countAttempt = useRef<{ signature: string; requestId: string } | null>(null);
  const countSnapshot = countPlanSnapshot?.items.filter((item) => countMode === "full" || item.daily) ?? [];
  const [selectedReceiveId, setSelectedReceiveId] = useState("");
  const [receiveEntryUnit, setReceiveEntryUnit] = useState<EntryUnit>("base");
  const [receiveAmount, setReceiveAmount] = useState("");
  const [receivePackSize, setReceivePackSize] = useState("");
  const [wasteEntryUnit, setWasteEntryUnit] = useState<EntryUnit>("base");
  const [wasteAmount, setWasteAmount] = useState("");
  const [selectedWasteId, setSelectedWasteId] = useState("");
  const [selectedWasteBatchId, setSelectedWasteBatchId] = useState("");
  const [expiryOnly, setExpiryOnly] = useState(false);
  const [discardSnapshot, setDiscardSnapshot] = useState<PreparedBatch[]>([]);
  const [selectedDiscardIds, setSelectedDiscardIds] = useState<string[]>([]);
  const [discardReason, setDiscardReason] = useState<DiscardReason | "">("");
  const [adjustmentItem, setAdjustmentItem] = useState<CountItem | null>(null);
  const [adjustmentValue, setAdjustmentValue] = useState("");
  const [businessDate, setBusinessDate] = useState(() => localBusinessDate());
  const [closeSnapshot, setCloseSnapshot] = useState<DrinkClosePlan | null>(null);
  const [drinkValues, setDrinkValues] = useState<Record<string, string>>({});
  const closeSection = useRef<"drinks" | "cash">("drinks");
  const [openingEntered, setOpeningEntered] = useState(false);
  const [noDrinksChecked, setNoDrinksChecked] = useState(false);
  const closeAttempt = useRef<{ signature: string; requestId: string } | null>(null);
  const drinkCounts = countedDrinks(closeSnapshot, drinkValues, noDrinksChecked);
  const [reconciliationValues, setReconciliationValues] = useState({ opening: 0, cash: 0, qris: 0, other: 0, refund: 0 });
  const [reconciliationEntered, setReconciliationEntered] = useState({ cash: false, qris: false });
  const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
  const savedOpeningCash = cashDay?.openingCash ?? reconciliationValues.opening;
  const savedIncome = cashDay?.incomeTotal ?? reconciliationValues.other;
  const savedExpense = cashDay?.expenseTotal ?? 0;
  const expectedCash = expectedCashSales + savedOpeningCash + savedIncome - savedExpense - reconciliationValues.refund;
  const cashVariance = reconciliationValues.cash - expectedCash;
  const qrisVariance = reconciliationValues.qris - expectedQrisSales;

  const selectedReceiveItem = receiveItems.find((item) => item.id === selectedReceiveId);
  const selectedWasteItem = countItems.find((item) => item.id === selectedWasteId);
  const selectedWasteBatch = preparedBatches.find((batch) => batch.id === selectedWasteBatchId);
  const expiredDiscardIds = discardSnapshot.filter((batch) => batch.expired).map((batch) => batch.id);
  const expiredDiscardIdSet = new Set(expiredDiscardIds);
  const allSelectedExpired = selectedDiscardIds.length > 0 && selectedDiscardIds.every((id) => expiredDiscardIdSet.has(id));
  const stockOptions: CountItem[] = active === "adjust_batch"
    ? drinkStock.map((drink) => ({ id: drink.recipe_id, name: drink.name, unit: "batch", systemQuantity: drink.batch_count }))
    : ingredientItems;
  const adjustmentIsWhole = active === "adjust_batch" || wholeUnit(adjustmentItem?.unit ?? "");
  const receiveInLiters = selectedReceiveItem?.operatorStockUnit === "L";
  const wasteInLiters = wasteTarget === "inventory" && selectedWasteItem?.operatorStockUnit === "L";
  const receiveUnits = entryUnits(selectedReceiveItem?.unit ?? "", { allowPack: true });
  const receiveInput = receiveInLiters ? litersEntry : receiveUnits.find((unit) => unit.value === receiveEntryUnit) ?? receiveUnits[0];
  const wasteBaseUnit = wasteTarget === "batch" ? "ml" : selectedWasteItem?.unit ?? "";
  const wasteUnits = entryUnits(wasteBaseUnit, { preparedDrink: wasteTarget === "batch" });
  const wasteInput = wasteInLiters ? litersEntry : wasteUnits.find((unit) => unit.value === wasteEntryUnit) ?? wasteUnits[0];
  const receiveConversion = receiveAmount && selectedReceiveItem ? ingredientEntry(selectedReceiveItem, receiveEntryUnit, receiveAmount, receivePackSize) : null;
  const wasteConversion = !wasteAmount ? null : wasteTarget === "batch"
    ? selectedWasteBatch && toBaseQuantity({ baseUnit: wasteBaseUnit, inputUnit: wasteEntryUnit, quantity: wasteAmount, preparedDrink: true, maxBaseQuantity: selectedWasteBatch.remainingMl })
    : selectedWasteItem && ingredientEntry(selectedWasteItem, wasteEntryUnit, wasteAmount, undefined, selectedWasteItem.systemQuantity);
  const formatQuantity = (quantity: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 }).format(quantity);
  const completedCounts = countSnapshot.filter((item) => {
    const value = countedValues[item.id];
    return value !== undefined && value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
  }).length;

  function chooseAdjustment(item: CountItem | null) {
    setAdjustmentItem(item ? { ...item } : null);
    setAdjustmentValue(item ? String(stockDisplayQuantity(item, item.systemQuantity)) : "");
  }

  function chooseDiscard(ids: string[]) {
    setSelectedDiscardIds(ids);
    if (ids.length > 0 && ids.every((id) => expiredDiscardIdSet.has(id))) {
      setDiscardReason("expired");
    } else {
      setDiscardReason((reason) => ids.length > 0 && reason !== "expired" ? reason : "");
    }
  }

  function openAction(kind: ActionKind, expiredOnly = false) {
    if (pendingRef.current) return;
    setFeedback(null);
    if (stockPrefix && (kind === "receive" || kind === "waste")) {
      try { setSavedStock(readPendingStock(stockPrefix, locationId)); }
      catch {
        setFeedback({ tone: "error", message: "Penyimpanan perangkat belum bisa diakses. Aktifkan penyimpanan di browser lalu coba lagi." });
        return;
      }
    }
    setCountedValues({});
    setCountPlanSnapshot(kind === "count" ? countPlan ?? null : null);
    setCountMode(defaultCountMode);
    setEmptyChecked(false);
    countAttempt.current = null;
    setSelectedReceiveId("");
    setReceiveEntryUnit("base");
    setReceiveAmount("");
    setReceivePackSize("");
    setWasteEntryUnit("base");
    setWasteAmount("");
    setSelectedWasteId("");
    setSelectedWasteBatchId("");
    const discardRows = kind === "discard"
      ? (expiredOnly ? preparedBatches.filter((batch) => batch.expired && batch.remainingMl > 0) : preparedBatches)
      : [];
    setExpiryOnly(expiredOnly);
    setDiscardSnapshot(discardRows);
    setSelectedDiscardIds(expiredOnly ? discardRows.map((batch) => batch.id) : []);
    setDiscardReason(expiredOnly && discardRows.length ? "expired" : "");
    const defaultDrink = kind === "adjust_batch" && drinkStock.length === 1 ? drinkStock[0] : null;
    chooseAdjustment(defaultDrink
      ? { id: defaultDrink.recipe_id, name: defaultDrink.name, unit: "batch", systemQuantity: defaultDrink.batch_count }
      : kind === "adjust_ingredient" && ingredientItems.length === 1 ? ingredientItems[0] : null);
    setWasteTarget("inventory");
    if (kind === "close") {
      setOpeningEntered(Boolean(cashDay));
      setCloseSnapshot(drinkClosePlan ?? null);
      setDrinkValues({});
      setNoDrinksChecked(false);
    }
    setBusinessDate(cashDay?.businessDate ?? drinkClosePlan?.business_date ?? countPlan?.business_date ?? localBusinessDate());
    setReconciliationValues({ opening: cashDay?.openingCash ?? 0, cash: 0, qris: 0, other: 0, refund: 0 });
    setReconciliationEntered({ cash: false, qris: false });
    setActive(kind);
  }

  function focusCloseSection(section: "drinks" | "cash") {
    const heading = dialogRef.current?.querySelector<HTMLElement>(`[data-close-section="${section}"]`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }

  function closeAction() {
    if (!pendingRef.current) setActive(null);
  }

  const openRequestedAction = useEffectEvent((kind: "receive" | "production" | "discard_expired") => {
    if (kind === "discard_expired") {
      openAction("discard", true);
      onActionOpened?.();
      return;
    }
    const trigger = dialogRef.current?.parentElement?.querySelector<HTMLButtonElement>(`button[data-kind="${kind}"]`);
    trigger?.focus({ preventScroll: true });
    openAction(kind);
    onActionOpened?.();
  });
  useEffect(() => {
    if (requestedAction) openRequestedAction(requestedAction);
  }, [requestedAction]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (active) {
      if (!dialog.open) dialog.showModal();
      const frame = window.requestAnimationFrame(() => {
        if (active === "close" && closeSection.current === "cash") focusCloseSection("cash");
        else dialogTitleRef.current?.focus();
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (dialog.open) dialog.close();
  }, [active]);

  useEffect(() => {
    if (active && feedback?.tone === "error") {
      const alert = dialogRef.current?.querySelector<HTMLElement>('[role="alert"]');
      alert?.focus();
    }
  }, [active, feedback]);

  async function commit(action: OperatorAction) {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFeedback(null);
    let stockSent = false;
    try {
      let serverMessage: string | undefined;
      if (stockMovementAction(action)) {
        if (!stockPrefix && !onAction) throw new Error("Masuk kembali sebelum mencatat stok.");
        if (stockPrefix) {
          let previous: PendingStockMovement | null = null;
          try {
            previous = readPendingStock(stockPrefix, locationId);
            if (previous && previous.action.requestId !== action.requestId) {
              setSavedStock(previous);
              setFeedback({ tone: "neutral", message: "Pastikan pencatatan sebelumnya selesai lebih dulu." });
              return;
            }
            if (!previous) {
              const item = action.kind === "receive"
                ? receiveItems.find((entry) => entry.id === action.itemId)
                : action.kind === "waste" ? countItems.find((entry) => entry.id === action.itemId) : null;
              const label = action.kind === "batch_waste"
                ? `${preparedBatches.find((batch) => batch.id === action.batchId)?.name ?? "Minuman"} · ${formatQuantity(action.mlWasted)} mL`
                : `${item?.name ?? "Stok"} · ${item ? litersNumber.format(stockDisplayQuantity(item, action.quantity)) + " " + stockDisplayUnit(item) : formatQuantity(action.quantity)}`;
              previous = { action, label };
              rememberStock(stockPrefix, previous);
            }
          } catch {
            throw new Error("Pencatatan belum dikirim. Aktifkan penyimpanan di browser lalu coba lagi.");
          }
          setSavedStock(previous);
        }
        stockSent = true;
      }
      if (onAction) {
        const result = await onAction(action);
        if (!result.ok)
          throw new Error(result.message || "Aksi belum dapat disimpan.");
      } else if (action.kind === "production") {
        const { error } = await createClient().rpc(
          OPERATOR_RPC.createProductionBatches,
          {
            p_location_id: action.locationId,
            p_recipe_version_id: action.recipeVersionId,
            p_produced_at: action.producedAt,
            p_batch_count: action.batchCount,
            p_request_id: action.requestId,
          },
        );
        if (error) throw error;
      } else if (stockMovementAction(action)) {
        const { data, error } = await createClient().rpc(OPERATOR_RPC.recordStockMovement, {
          p_location_id: action.locationId,
          p_request_id: action.requestId,
          p_kind: action.kind,
          p_expected_actor_id: stockActor,
          ...(action.kind === "receive" && action.purchaseTotal !== undefined ? { p_purchase_total: action.purchaseTotal } : {}),
          p_subject_id: action.kind === "batch_waste" ? action.batchId : action.itemId,
          p_quantity: action.kind === "batch_waste" ? action.mlWasted : action.quantity,
          p_reference: action.kind === "receive" ? action.reference || null : null,
          p_note: action.kind === "receive" ? action.note || null : [action.reason, action.note].filter(Boolean).join(" · "),
        });
        if (error) throw error;
        if (typeof data !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data)) throw new Error("Konfirmasi stok belum diterima.");
      } else if (action.kind === "discard_batches") {
        const { data, error } = await createClient().rpc(OPERATOR_RPC.discardRemainingBatches, {
          p_location_id: action.locationId,
          p_batch_ids: action.batchIds,
          p_reason: action.reason,
        });
        if (error) throw error;
        if (!Number.isInteger(data) || data < 0 || data > action.batchIds.length) {
          throw new Error("Konfirmasi pembuangan belum diterima. Periksa kembali stok sebelum mencoba lagi.");
        }
        const discarded = Number(data);
        serverMessage = discarded > 0
          ? `${discarded} batch dikeluarkan dari stok.`
          : "Batch terpilih sudah tidak ada di stok.";
      } else if (action.kind === "adjust_batch") {
        const { error } = await createClient().rpc(OPERATOR_RPC.adjustBatchStock, {
          p_location_id: action.locationId,
          p_recipe_id: action.recipeId,
          p_expected_count: action.expectedCount,
          p_target_count: action.targetCount,
          p_request_id: action.requestId,
        });
        if (error) throw error;
      } else if (action.kind === "adjust_ingredient") {
        const { error } = await createClient().rpc(OPERATOR_RPC.adjustIngredientStock, {
          p_location_id: action.locationId,
          p_item_id: action.itemId,
          p_expected_quantity: action.expectedQuantity,
          p_target_quantity: action.targetQuantity,
          p_request_id: action.requestId,
        });
        if (error) throw error;
      } else if (action.kind === "stock_opname") {
        const { error } = await createClient().rpc(
          OPERATOR_RPC.completeStockOpname,
          {
            p_location_id: action.locationId,
            p_mode: action.mode,
            p_business_date: action.businessDate,
            p_request_id: action.requestId,
            p_lines: action.counts.map((count) => ({
              item_id: count.itemId,
              physical_quantity: count.physicalQuantity,
              expected_quantity: count.expectedQuantity,
              expected_updated_at: count.updatedAt,
            })),
            p_note: action.note || null,
          },
        );
        if (error) throw error;
      } else {
        const { data, error } = await createClient().rpc(OPERATOR_RPC.closeDay, {
          p_location_id: action.locationId,
          p_business_date: action.businessDate,
          p_opening_cash: action.openingCash,
          p_actual_cash: action.actualCash,
          p_actual_qris: action.actualQris,
          p_other_cash_in: action.otherCashIn,
          p_cash_refund: action.cashRefund,
          p_note: action.note || null,
          p_drink_counts: action.drinkCounts,
          p_request_id: action.requestId,
        });
        if (error) throw error;
        if (!data || data.business_date !== action.businessDate || !data.closed_at ||
          typeof data.cash_variance !== "number" || typeof data.qris_variance !== "number") {
          throw new Error("Konfirmasi Tutup Hari belum diterima. Coba simpan lagi dengan isian yang sama.");
        }
        serverMessage = `Sisa minuman dan Tutup Hari tersimpan. Selisih tunai ${rupiah.format(data.cash_variance)}, QRIS ${rupiah.format(data.qris_variance)}.`;
        closeAttempt.current = null;
      }
      if (action.kind === "production") productionAttempt.current = null;
      if (action.kind === "adjust_batch" || action.kind === "adjust_ingredient") adjustmentAttempt.current = null;
      const messages = {
        receive: "Penerimaan stok berhasil dicatat.",
        production: "Produksi berhasil dicatat.",
        waste: "Stok terbuang berhasil dicatat.",
        batch_waste: "Minuman terbuang berhasil dicatat.",
        discard_batches: "Batch dikeluarkan dari stok.",
        adjust_batch: "Stok batch berhasil diperbarui.",
        adjust_ingredient: "Stok bahan berhasil diperbarui.",
        stock_opname: "Stok opname berhasil disimpan.",
        close_day: "Rekonsiliasi harian berhasil disimpan.",
      };
      if (stockPrefix && stockMovementAction(action)) {
        forgetStock(stockPrefix, action.requestId);
        setSavedStock(null);
      }
      const successMessage = serverMessage ?? messages[action.kind];
      setFeedback({ tone: "success", message: successMessage });
      setActive(null);
      try {
        await onCommitted?.();
      } catch {
        setFeedback({ tone: "neutral", message: `${successMessage} Ringkasan belum diperbarui. Muat ulang halaman untuk melihat stok terbaru.` });
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "object" && error && "message" in error && typeof error.message === "string"
            ? error.message
            : "Terjadi kesalahan. Coba lagi.";
      let userMessage = message;
      if (stockSent && stockPrefix && stockMovementAction(action)) {
        const code = typeof error === "object" && error && "code" in error ? String(error.code) : "";
        if (message.includes("not authorized") || message.includes("stock account changed") ||
            code === "PGRST301" || code === "42501") {
          userMessage = "Masuk kembali dengan akun yang membuat pencatatan ini untuk memastikan statusnya.";
        } else if (code === "P0001" || code.startsWith("22") || code.startsWith("23")) {
          try { forgetStock(stockPrefix, action.requestId); setSavedStock(null); } catch { /* Replaying remains safe. */ }
          if (message.includes("insufficient")) userMessage = "Stok yang tersedia lebih sedikit dari jumlah terbuang. Periksa jumlahnya.";
          else if (message.includes("not active")) userMessage = "Akses gerobak sudah berubah. Masuk kembali untuk memeriksa stok.";
          else userMessage = "Pencatatan ditolak. Periksa item dan jumlahnya, lalu coba lagi.";
        } else {
          userMessage = "Konfirmasi stok belum diterima. Setelah sinyal kembali, lanjutkan pencatatan yang sama.";
        }
      } else if (action.kind === "close_day") {
        if (message.includes("drink stock changed") || message.includes("drink menu changed")) {
          userMessage = "Stok minuman berubah. Buka kembali Tutup hari dan periksa sisa porsi terbaru.";
          setActive(null);
          try { await onCommitted?.(); } catch { /* The next open reads a fresh plan. */ }
        } else if (message.includes("already closed") || message.includes("day is closed") || message.includes("already used")) {
          userMessage = "Penutupan sudah tercatat atau berubah. Periksa hasil yang tersimpan.";
          try { await onCommitted?.(); } catch { /* A subsequent reload confirms the saved day. */ }
        } else if (message.includes("date") || message.includes("day changed")) {
          userMessage = "Tanggal operasional sudah berubah. Buka kembali Tutup hari untuk memuat tanggal terbaru.";
          setActive(null);
          try { await onCommitted?.(); } catch { /* Keep the date error visible. */ }
        } else if (message.includes("variance") || message.includes("note") || message.includes("explain cash")) {
          userMessage = "Isi catatan jika tunai atau QRIS berbeda dari penjualan yang tercatat.";
        } else if (message.includes("unresolved payment") || message.includes("opening cash")) {
          userMessage = "Catatan kas berubah. Periksa modal awal dan jenis pembayaran sebelum menutup hari.";
          setActive(null);
          try { await onCommitted?.(); } catch { /* The next open refreshes the day. */ }
        } else if (message.includes("invalid drink count")) {
          userMessage = "Periksa sisa setiap menu. Gunakan jumlah porsi utuh, termasuk 0 jika habis.";
        } else if (message.includes("not authorized")) {
          userMessage = "Akses lokasi berubah. Masuk kembali untuk memeriksa Tutup Hari.";
        } else {
          userMessage = "Penutupan belum terkonfirmasi. Periksa koneksi dan simpan lagi dengan isian yang sama.";
        }
      } else if (message.includes("stock count day") || message.includes("stock changed after count")) {
        userMessage = message.includes("stock changed") ? "Stok berubah saat diperiksa. Buka kembali Hitung fisik untuk mencocokkan jumlah terbaru." : "Hari operasional sudah berganti atau sudah ditutup. Kembali lalu periksa tanggal terbaru.";
        try { await onCommitted?.(); } catch { /* Keep the conflict visible. */ }
      } else if (message.includes("stock changed")) {
        userMessage = "Stok baru saja berubah. Tutup lalu buka lagi formulir untuk mencocokkan jumlah terbaru.";
        try { await onCommitted?.(); } catch { /* Keep the stock conflict visible. */ }
      } else if (message.includes("insufficient inventory for recipe item") ||
        (action.kind === "adjust_batch" && message.includes("insufficient inventory"))) {
        userMessage = "Bahannya belum cukup. Cek stok bahan, lalu coba lagi.";
      } else if (message.includes("only the active Master Recipe version")) {
        userMessage = "Resep baru saja diperbarui. Perbarui halaman lalu pilih minumannya lagi.";
      } else if (message.includes("batch has not expired")) {
        userMessage = "Ada batch yang belum kedaluwarsa. Kembali lalu periksa daftar terbaru.";
        try { await onCommitted?.(); } catch { /* Keep the selection error visible. */ }
      } else if (message.includes("permission") || message.includes("function")) {
        userMessage = "Aksi belum tersedia untuk akunmu. Hubungi admin Kawansela.";
      }
      setFeedback({ tone: "error", message: userMessage });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function receiveSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const quantity = Number(form.get("quantity"));
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setFeedback({
        tone: "error",
        message: "Jumlah penerimaan harus lebih dari nol.",
      });
      return;
    }
    const itemId = String(form.get("itemId") || "");
    const item = receiveItems.find((entry) => entry.id === itemId);
    if (!item) {
      setFeedback({ tone: "error", message: "Pilih item yang benar." });
      return;
    }
    const converted = ingredientEntry(item, receiveEntryUnit, quantity, String(form.get("unitsPerPack") ?? ""));
    if (!converted.ok) {
      setFeedback({ tone: "error", message: converted.error });
      return;
    }
    const purchaseValue = String(form.get("purchaseTotal") ?? "").trim();
    const purchaseTotal = purchaseValue ? Number(purchaseValue) : undefined;
    if (purchaseTotal !== undefined && (!Number.isSafeInteger(purchaseTotal) || purchaseTotal <= 0 || purchaseTotal > 999999999999)) {
      setFeedback({ tone: "error", message: "Isi total harga item ini dalam rupiah bulat, lebih dari nol." });
      return;
    }
    void commit({
      kind: "receive",
      purchaseTotal,
      requestId: crypto.randomUUID(),
      locationId,
      itemId,
      quantity: converted.quantity,
      reference: String(form.get("reference") || ""),
      note: String(form.get("note") || ""),
    });
  }

  function productionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const batchCount = Number(form.get("batchCount"));
    if (!Number.isInteger(batchCount) || batchCount < 1 || batchCount > 50) {
      setFeedback({ tone: "error", message: "Jumlah batch harus berupa angka antara 1 dan 50." });
      return;
    }
    const recipeVersionId = String(form.get("recipeVersionId") ?? "");
    const enteredTime = String(form.get("producedAt") ?? "");
    const producedAt = enteredTime ? jakartaInputToIso(enteredTime) : null;
    if (!recipeVersions.some((recipe) => recipe.id === recipeVersionId)) {
      setFeedback({ tone: "error", message: "Pilih resep aktif sebelum menyimpan produksi." });
      return;
    }
    if (enteredTime && (!producedAt || Date.parse(producedAt) > Date.now() + 60_000)) {
      setFeedback({ tone: "error", message: "Periksa waktu produksi. Waktu harus valid dan sudah terjadi (WIB)." });
      return;
    }
    const signature = JSON.stringify([locationId, recipeVersionId, batchCount, producedAt]);
    if (productionAttempt.current?.signature !== signature) {
      productionAttempt.current = { signature, requestId: crypto.randomUUID() };
    }
    void commit({
      kind: "production",
      locationId,
      recipeVersionId,
      producedAt,
      batchCount,
      requestId: productionAttempt.current.requestId,
    });
  }

  function discardSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedDiscardIds.length || !discardReason || (discardReason === "expired" && !allSelectedExpired)) return;
    if (expiryOnly) {
      const latest = new Map(preparedBatches.map((batch) => [batch.id, batch]));
      const changed = discardSnapshot.some((batch) => selectedDiscardIds.includes(batch.id) &&
        (!latest.get(batch.id)?.expired || latest.get(batch.id)?.remainingMl !== batch.remainingMl));
      if (changed) {
        const available = preparedBatches.filter((batch) => batch.expired && batch.remainingMl > 0);
        const remaining = available.filter((batch) => selectedDiscardIds.includes(batch.id)).map((batch) => batch.id);
        setDiscardSnapshot(available);
        setSelectedDiscardIds(remaining);
        setDiscardReason(remaining.length ? "expired" : "");
        setFeedback({ tone: "neutral", message: "Stok berubah. Periksa kembali batch yang masih tersisa sebelum membuang." });
        return;
      }
    }
    void commit({ kind: "discard_batches", locationId, batchIds: selectedDiscardIds, reason: discardReason });
  }

  function adjustmentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adjustmentItem || (active !== "adjust_batch" && active !== "adjust_ingredient")) return;
    const target = stockBaseQuantity(adjustmentItem, Number(adjustmentValue));
    const max = active === "adjust_batch" ? maxBatchCount : maxIngredientQuantity;
    if (!adjustmentValue.trim() || !Number.isFinite(target) || target < 0 || target > max || (adjustmentIsWhole && !Number.isInteger(target))) {
      setFeedback({ tone: "error", message: "Masukkan jumlah stok yang valid." });
      return;
    }

    const { id, systemQuantity } = adjustmentItem;
    if (active === "adjust_batch" && target - systemQuantity > maxBatchIncrease) {
      setFeedback({ tone: "error", message: "Tambahkan maksimal 50 batch sekali simpan." });
      return;
    }
    const signature = JSON.stringify([active, locationId, id, systemQuantity, target]);
    if (adjustmentAttempt.current?.signature !== signature) {
      adjustmentAttempt.current = { signature, requestId: crypto.randomUUID() };
    }
    const { requestId } = adjustmentAttempt.current;
    if (active === "adjust_batch") {
      void commit({ kind: active, locationId, recipeId: id, expectedCount: systemQuantity, targetCount: target, requestId });
    } else {
      void commit({ kind: active, locationId, itemId: id, expectedQuantity: systemQuantity, targetQuantity: target, requestId });
    }
  }

  function wasteSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const quantity = Number(form.get("quantity"));
    const reason = String(form.get("reason"));
    const note = String(form.get("note") || "").trim();
    if (!["expired", "spill", "damaged", "remake", "other"].includes(reason)) {
      setFeedback({ tone: "error", message: "Pilih alasan stok dibuang." });
      return;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setFeedback({ tone: "error", message: "Jumlah waste harus lebih dari nol." });
      return;
    }
    if (reason === "other" && !note) {
      setFeedback({ tone: "error", message: "Isi catatan untuk alasan Lainnya." });
      return;
    }
    if (wasteTarget === "batch") {
      const batch = preparedBatches.find((entry) => entry.id === form.get("batchId"));
      if (!batch) {
        setFeedback({ tone: "error", message: "Pilih batch yang benar." });
        return;
      }
      const converted = toBaseQuantity({ baseUnit: "ml", inputUnit: String(form.get("entryUnit") ?? "base"), quantity, preparedDrink: true, maxBaseQuantity: batch.remainingMl });
      if (!converted.ok) {
        setFeedback({ tone: "error", message: converted.error });
        return;
      }
      void commit({
        kind: "batch_waste",
        requestId: crypto.randomUUID(),
        locationId,
        batchId: batch.id,
        mlWasted: converted.quantity,
        reason,
        note,
      });
      return;
    }
    const item = countItems.find((entry) => entry.id === form.get("itemId"));
    if (!item) {
      setFeedback({ tone: "error", message: "Pilih item yang benar." });
      return;
    }
    const converted = ingredientEntry(item, wasteEntryUnit, quantity, undefined, item.systemQuantity);
    if (!converted.ok) {
      setFeedback({ tone: "error", message: converted.error });
      return;
    }
    void commit({
      kind: "waste",
      requestId: crypto.randomUUID(),
      locationId,
      itemId: item.id,
      quantity: converted.quantity,
      unit: item.unit,
      reason,
      note,
    });
  }
  function countSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!countPlanSnapshot || (!countSnapshot.length && !emptyChecked) || countSnapshot.some((item) => !String(form.get(`count:${item.id}`) ?? "").trim())) {
      setFeedback({ tone: "error", message: "Hitung dan isi setiap item. Masukkan 0 hanya jika item sudah dihitung dan habis." });
      return;
    }
    const counts = countSnapshot.map((item) => ({
      itemId: item.id,
      physicalQuantity: stockBaseQuantity(item, Number(form.get(`count:${item.id}`))),
      expectedQuantity: item.systemQuantity,
      updatedAt: item.updatedAt,
    }));
    if (
      counts.some(
        (count) =>
          !Number.isFinite(count.physicalQuantity) ||
          count.physicalQuantity < 0 ||
          count.physicalQuantity > maxIngredientQuantity ||
          (wholeUnit(countSnapshot.find((item) => item.id === count.itemId)?.unit ?? "") && !Number.isInteger(count.physicalQuantity)),
      )
    ) {
      setFeedback({
        tone: "error",
        message: "Isi jumlah fisik dengan angka nol atau lebih.",
      });
      return;
    }
    const note = String(form.get("note") || "");
    const signature = JSON.stringify([locationId, countPlanSnapshot.business_date, countMode, counts, note]);
    if (countAttempt.current?.signature !== signature) countAttempt.current = { signature, requestId: crypto.randomUUID() };
    void commit({
      kind: "stock_opname",
      businessDate: countPlanSnapshot.business_date,
      requestId: countAttempt.current.requestId,
      locationId,
      mode: countMode,
      counts,
      note,
    });
  }
  function closeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (["openingCash", "actualCash", "actualQris", "otherCashIn", "cashRefund"].some((key) => !String(form.get(key) ?? "").trim())) {
      setFeedback({ tone: "error", message: "Isi semua kolom uang. Gunakan 0 hanya jika sudah diperiksa dan nilainya nol." });
      return;
    }
    const readMoney = (key: string) => Number(form.get(key));
    const values = [
      "openingCash",
      "actualCash",
      "actualQris",
      "otherCashIn",
      "cashRefund",
    ].map(readMoney);
    if (!drinkCounts || !closeSnapshot || closeSnapshot.business_date !== businessDate) {
      setFeedback({ tone: "error", message: "Periksa sisa minuman di dapur. Isi jumlah porsi untuk setiap menu, termasuk 0 jika habis." });
      return;
    }
    const activeDate = localBusinessDate(cashDay?.timezone ?? closeSnapshot.timezone);
    if (businessDate !== activeDate || String(form.get("businessDate")) !== businessDate) {
      setFeedback({ tone: "error", message: "Tanggal operasional sudah berganti. Tutup formulir dan muat ulang halaman sebelum tutup hari." });
      return;
    }
    if (values.some((value) => !Number.isSafeInteger(value) || value < 0)) {
      setFeedback({
        tone: "error",
        message: "Isi semua nilai uang dengan angka nol atau lebih.",
      });
      return;
    }
    if (cashDay && (values[0] !== cashDay.openingCash || values[3] !== 0)) {
      setFeedback({ tone: "error", message: "Modal awal dan pergerakan kas mengikuti catatan buka hari. Muat ulang untuk memeriksa angka terbaru." });
      return;
    }
    const note = String(form.get("note") ?? "").trim();
    const cashDifference = values[1] - (expectedCashSales + (cashDay?.openingCash ?? values[0]) + (cashDay?.incomeTotal ?? values[3]) - (cashDay?.expenseTotal ?? 0) - values[4]);
    const qrisDifference = values[2] - expectedQrisSales;
    if ((cashDifference !== 0 || qrisDifference !== 0) && !note) {
      setFeedback({ tone: "error", message: "Jelaskan selisih tunai atau QRIS sebelum menyimpan tutup hari." });
      return;
    }
    const signature = JSON.stringify([locationId, businessDate, values, note, drinkCounts]);
    if (closeAttempt.current?.signature !== signature) {
      closeAttempt.current = { signature, requestId: crypto.randomUUID() };
    }
    void commit({
      kind: "close_day",
      requestId: closeAttempt.current.requestId,
      drinkCounts,
      locationId,
      businessDate: String(form.get("businessDate")),
      openingCash: values[0],
      actualCash: values[1],
      actualQris: values[2],
      otherCashIn: values[3],
      cashRefund: values[4],
      note,
    });
  }

  const submitLabels: Record<ActionKind, string> = {
    receive: "Simpan stok masuk", production: "Simpan produksi", waste: "Simpan stok terbuang",
    discard: expiryOnly ? `Buang ${selectedDiscardIds.length} batch` :
      selectedDiscardIds.length ? `Keluarkan ${selectedDiscardIds.length} batch` : "Keluarkan batch",
    adjust_batch: "Simpan stok", adjust_ingredient: "Simpan stok",
    count: "Simpan hasil hitung", close: "Simpan tutup hari",
  };
  const submitActions = {
    receive: receiveSubmit, production: productionSubmit, waste: wasteSubmit, discard: discardSubmit,
    adjust_batch: adjustmentSubmit, adjust_ingredient: adjustmentSubmit, count: countSubmit, close: closeSubmit,
  };
  const adjustmentOpen = active === "adjust_batch" || active === "adjust_ingredient";
  const compactAction = active === "production" || active === "discard" || adjustmentOpen;
  const cannotSubmit = pending ||
    (active === "close" && !drinkCounts) ||
    (active === "receive" && receiveItems.length === 0) ||
    (active === "production" && recipeVersions.length === 0) ||
    (active === "discard" && (!selectedDiscardIds.length || !discardReason)) ||
    (adjustmentOpen && (!adjustmentItem || !adjustmentValue.trim())) ||
    (active === "waste" && (wasteTarget === "inventory" ? countItems.length === 0 : preparedBatches.length === 0)) ||
    (active === "count" && (!countPlanSnapshot || (!countSnapshot.length && !emptyChecked) || completedCounts !== countSnapshot.length));

  return (
    <section className={styles.wrap} aria-label="Aksi operasional">
      {feedback && !active ? (
        <div className={`${styles.feedback} ${feedback.tone === "success" ? styles.success : feedback.tone === "error" ? styles.error : ""}`} role="status">
          {feedback.message}
        </div>
      ) : null}
      <div className={`${styles.grid} ${visibleKinds.length === 1 ? styles.singleAction : ""}`}>
        {visibleKinds.map((kind) => kind === "close" && drinkClosePlan ? (
          <div key={kind} className={styles.closeChoices}>
            <button type="button" data-kind="close" className={styles.closeChoice} onClick={() => { closeSection.current = "drinks"; openAction("close"); }}>
              <strong>Sisa minuman jadi</strong>
              <span>{drinkClosePlan.drinks.length ? "Stok sistem · " + drinkClosePlan.drinks.slice(0, 2).map(d => `${d.name} · ${d.expected_cups} porsi`).join(" / ") : "Periksa sisa minuman di dapur"}{drinkClosePlan.drinks.length > 2 ? ` / +${drinkClosePlan.drinks.length - 2} menu` : ""}</span>
            </button>
            <button type="button" className={styles.closeChoice} onClick={() => { closeSection.current = "cash"; openAction("close"); }}>
              <strong>Tunai &amp; QRIS</strong><span>Cocokkan uang di laci dan pembayaran QRIS</span>
            </button>
          </div>
        ) : (
          <button className={styles.card} data-kind={kind} type="button" key={kind} onClick={() => openAction(kind)} disabled={
            (kind === "production" && !recipeVersions.length) ||
            (kind === "discard" && !preparedBatches.length) ||
            (kind === "adjust_batch" && !drinkStock.length) ||
            (kind === "adjust_ingredient" && !ingredientItems.length)
          }>
            <strong>{actionDetails[kind].title}</strong>
            {savedStock && ((kind === "receive" && savedStock.action.kind === "receive") ||
              (kind === "waste" && savedStock.action.kind !== "receive")) ? <span>Menunggu konfirmasi</span> : null}
            {actionDetails[kind].summary ? <span>{actionDetails[kind].summary}</span> : null}
          </button>
        ))}
      </div>
      <dialog
        ref={dialogRef}
        className={styles.dialog}
        aria-labelledby={`${dialogId}-title`}
        aria-describedby={`${dialogId}-description`}
        onCancel={(event) => { event.preventDefault(); closeAction(); }}
      >
        {active ? (
          <form
            key={active}
            className={styles.form}
            aria-busy={pending}
            onSubmit={recoveringStock && savedStock
              ? (event) => { event.preventDefault(); void commit(savedStock.action); }
              : submitActions[active]}
          >
            <div className={styles.formHeader}>
              <button className={styles.back} type="button" disabled={pending} onClick={closeAction}>
                <span aria-hidden="true">←</span> Kembali
              </button>
              <div>
                {compactAction || active === "close" ? null : <span className={styles.eyebrow}>{active === "receive" ? "STOK DAPUR" : "OPERASIONAL GEROBAK"}</span>}
                <h3 id={`${dialogId}-title`} ref={dialogTitleRef} tabIndex={-1}>{active === "discard" && expiryOnly ? "Buang batch kedaluwarsa" : actionDetails[active].title}</h3>
              </div>
            </div>
            <p id={`${dialogId}-description`} className={styles.help}>{actionDetails[active].detail}</p>
            {!recoveringStock && (active === "production" || active === "receive") &&
              <StockInputGuide topic={active === "production" ? "produce" : "receive"} />}
            {feedback ? (
              <div className={`${styles.feedback} ${feedback.tone === "error" ? styles.error : styles.success}`} role={feedback.tone === "error" ? "alert" : "status"} tabIndex={-1}>{feedback.message}</div>
            ) : null}
            {recoveringStock && savedStock ? (
              <div className={styles.reconciliationPreview} role="status">
                <strong>{savedStock.action.kind === "receive" ? "Stok masuk" : "Stok terbuang"} menunggu konfirmasi</strong>
                <span>{savedStock.label}</span>
              </div>
            ) : null}
            <fieldset className={styles.fields} disabled={pending || recoveringStock} hidden={recoveringStock}>
              {active === "receive" ? (
                <>
                  <label>Item yang diterima
                    <select name="itemId" required value={selectedReceiveId} onChange={(event) => { setSelectedReceiveId(event.target.value); setReceiveEntryUnit("base"); setReceiveAmount(""); setReceivePackSize(""); }}>
                      <option value="" disabled>Pilih bahan atau kemasan</option>
                      {receiveItems.map((item) => <option key={item.id} value={item.id}>{item.name} · {stockDisplayUnit(item)}</option>)}
                    </select>
                  </label>
                  <div className={receiveInLiters ? undefined : styles.quantityGrid}>
                    <label>{receiveInLiters ? "Jumlah diterima (L)" : "Jumlah diterima"}
                      <input name="quantity" type="number" min={receiveInput.min} step={receiveInput.step} inputMode={receiveInput.step === "1" ? "numeric" : "decimal"} aria-describedby={selectedReceiveItem ? `${dialogId}-receive-unit-help` : undefined} placeholder="Isi jumlah" value={receiveAmount} onChange={(event) => setReceiveAmount(event.target.value)} disabled={!selectedReceiveItem} required />
                    </label>
                    {!receiveInLiters ? <label>Satuan
                      <select name="entryUnit" value={receiveEntryUnit} onChange={(event) => { setReceiveEntryUnit(event.target.value as EntryUnit); setReceiveAmount(""); setReceivePackSize(""); }} disabled={!selectedReceiveItem}>
                        {receiveUnits.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
                      </select>
                    </label> : null}
                  </div>
                  {receiveEntryUnit === "pack" ? <label>Isi setiap pak ({selectedReceiveItem?.unit})
                    <input name="unitsPerPack" type="number" min="1" step="1" inputMode="numeric" value={receivePackSize} onChange={(event) => setReceivePackSize(event.target.value)} placeholder="Cek jumlah pada kemasan" required />
                  </label> : null}
                  {selectedReceiveItem && <p className={styles.help} id={`${dialogId}-receive-unit-help`}>
                    {receiveInLiters ? "Untuk 1 liter, isi 1." : receiveEntryUnit === "pack" ? "Lihat isi satu pak pada kemasan." : receiveEntryUnit === "liter" ? "Masukkan jumlah dalam liter." : receiveEntryUnit === "kilogram" ? "Masukkan jumlah dalam kilogram." : unitHelp(selectedReceiveItem.unit)}
                  </p>}
                  {selectedReceiveItem && receiveConversion && (
                    <div className={`${styles.conversionPreview} ${!receiveConversion.ok ? styles.conversionError : ""}`} role="status">
                      {receiveConversion.ok
                        ? `Stok ${selectedReceiveItem.name} akan bertambah ${litersNumber.format(stockDisplayQuantity(selectedReceiveItem, receiveConversion.quantity))} ${stockDisplayUnit(selectedReceiveItem)}.`
                        : receiveConversion.error}
                    </div>
                  )}
                  <details>
                    <summary>Harga beli dan nota (opsional)</summary>
                    <label>Total harga untuk item ini (Rp)
                      <input key={selectedReceiveId} name="purchaseTotal" type="number" inputMode="numeric" min="1" max="999999999999" step="1" placeholder="Mis. 40000" disabled={!selectedReceiveItem} aria-describedby={`${dialogId}-purchase-help`} />
                    </label>
                    <p id={`${dialogId}-purchase-help`} className={styles.help}>Isi total untuk seluruh jumlah item yang diterima. Harga ini dipakai untuk menghitung HPP.</p>
                    <label>Nomor nota / surat jalan<input name="reference" maxLength={180} placeholder="Contoh INV-1024" /></label>
                    <label>Catatan<textarea name="note" rows={2} maxLength={1000} /></label>
                  </details>
                  {!receiveItems.length ? <p className={styles.help}>Belum ada item yang dapat diterima. Hubungi admin Kawansela.</p> : null}
                </>
              ) : null}

              {active === "production" ? <ProductionFields recipes={recipeVersions} /> : null}

              {active === "discard" ? (
                <>
                  <div>
                    {!expiryOnly && expiredDiscardIds.length ? (
                      <button className={`${styles.secondary} ${styles.expiryShortcut}`} type="button" onClick={() => chooseDiscard(expiredDiscardIds)}>
                        Pilih semua kedaluwarsa
                      </button>
                    ) : null}
                    <fieldset className={styles.discardPicker}>
                      <legend>Batch yang dibuang</legend>
                      <div className={styles.discardList}>
                        {discardSnapshot.map((batch) => (
                          <label key={batch.id} className={styles.discardRow}>
                            <input
                              type="checkbox"
                              checked={selectedDiscardIds.includes(batch.id)}
                              onChange={(event) => chooseDiscard(event.target.checked
                                ? [...selectedDiscardIds, batch.id]
                                : selectedDiscardIds.filter((id) => id !== batch.id))}
                            />
                            <span>{batch.name}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  </div>
                  <label>Alasan
                    <select required disabled={expiryOnly || !selectedDiscardIds.length} value={discardReason} onChange={(event) => setDiscardReason(event.target.value as DiscardReason | "")}>
                      <option value="" disabled>Pilih alasan</option>
                      {Object.entries(discardReasons).map(([value, label]) => (
                        <option key={value} value={value} disabled={value === "expired" && !allSelectedExpired}>{label}</option>
                      ))}
                    </select>
                  </label>
                </>
              ) : null}

              {adjustmentOpen ? (
                <>
                  <label>{active === "adjust_batch" ? "Minuman" : "Bahan atau kemasan"}
                    <select
                      required
                      value={adjustmentItem?.id ?? ""}
                      onChange={(event) => chooseAdjustment(stockOptions.find((item) => item.id === event.target.value) ?? null)}
                    >
                      <option value="" disabled>{active === "adjust_batch" ? "Pilih minuman" : "Pilih bahan atau kemasan"}</option>
                      {adjustmentItem && !stockOptions.some((item) => item.id === adjustmentItem.id) ? (
                        <option value={adjustmentItem.id}>{adjustmentItem.name}</option>
                      ) : null}
                      {stockOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                  <label>{adjustmentItem ? `Jumlah fisik (${stockDisplayUnit(adjustmentItem)})` : "Jumlah fisik"}
                    <input
                      type="number"
                      required
                      disabled={!adjustmentItem}
                      min="0"
                      max={active === "adjust_batch" ? maxBatchCount : adjustmentItem ? stockDisplayQuantity(adjustmentItem, maxIngredientQuantity) : undefined}
                      step={adjustmentIsWhole ? "1" : adjustmentItem?.operatorStockUnit === "L" ? litersEntry.step : "0.001"}
                      inputMode={adjustmentIsWhole ? "numeric" : "decimal"}
                      value={adjustmentValue}
                      onChange={(event) => setAdjustmentValue(event.target.value)}
                    />
                  </label>
                  {adjustmentItem ? (
                    <p className={styles.help} aria-live="polite">
                      Stok tercatat {formatQuantity(stockDisplayQuantity(adjustmentItem, adjustmentItem.systemQuantity))} {stockDisplayUnit(adjustmentItem)}.
                      {adjustmentValue.trim() && Number.isFinite(Number(adjustmentValue)) && Number(adjustmentValue) >= 0
                        ? ` Setelah simpan ${formatQuantity(Number(adjustmentValue))} ${stockDisplayUnit(adjustmentItem)}.`
                        : ""}
                    </p>
                  ) : null}
                  {active === "adjust_batch" && adjustmentItem && adjustmentValue.trim() && Number(adjustmentValue) < adjustmentItem.systemQuantity ? (
                    <p className={styles.help}>Batch terbaru akan dikeluarkan dulu.</p>
                  ) : null}
                </>
              ) : null}

              {active === "waste" ? (
                <>
                  <div className={styles.wasteChoice} role="group" aria-label="Jenis stok yang dibuang">
                    <button className={wasteTarget === "inventory" ? styles.choiceActive : styles.choice} type="button" aria-pressed={wasteTarget === "inventory"} onClick={() => { setWasteTarget("inventory"); setWasteEntryUnit("base"); setWasteAmount(""); }}>Bahan / kemasan</button>
                    <button className={wasteTarget === "batch" ? styles.choiceActive : styles.choice} type="button" aria-pressed={wasteTarget === "batch"} onClick={() => { setWasteTarget("batch"); setWasteEntryUnit("base"); setWasteAmount(""); }}>Minuman siap jual</button>
                  </div>
                  {wasteTarget === "inventory" ? (
                    <label>Item yang dibuang
                      <select name="itemId" required value={selectedWasteId} onChange={(event) => { setSelectedWasteId(event.target.value); setWasteEntryUnit("base"); setWasteAmount(""); }}>
                        <option value="" disabled>Pilih bahan atau kemasan</option>
                        {countItems.map((item) => <option key={item.id} value={item.id}>{item.name} · tersedia {stockDisplayQuantity(item, item.systemQuantity)} {stockDisplayUnit(item)}</option>)}
                      </select>
                    </label>
                  ) : (
                    <label>Batch yang dibuang
                      <select name="batchId" required value={selectedWasteBatchId} onChange={(event) => { setSelectedWasteBatchId(event.target.value); setWasteEntryUnit("base"); setWasteAmount(""); }}>
                        <option value="" disabled>Pilih batch minuman</option>
                        {preparedBatches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name} · {batch.remainingMl} ml · #{batch.id.slice(0, 6)}</option>)}
                      </select>
                    </label>
                  )}
                  <div className={wasteInLiters ? undefined : styles.quantityGrid}>
                    <label>{wasteInLiters ? "Jumlah dibuang (L)" : "Jumlah dibuang"}
                      <input name="quantity" type="number" min={wasteInput.min} step={wasteInput.step} inputMode={wasteInput.step === "1" ? "numeric" : "decimal"} placeholder="Isi jumlah" value={wasteAmount} onChange={(event) => setWasteAmount(event.target.value)} disabled={wasteTarget === "batch" ? !selectedWasteBatch : !selectedWasteItem} aria-describedby={wasteInLiters ? undefined : "waste-unit-help waste-conversion"} required />
                    </label>
                    {!wasteInLiters ? <label>Satuan
                      <select name="entryUnit" value={wasteEntryUnit} onChange={(event) => { setWasteEntryUnit(event.target.value as EntryUnit); setWasteAmount(""); }} disabled={wasteTarget === "batch" ? !selectedWasteBatch : !selectedWasteItem}>
                        {wasteUnits.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
                      </select>
                    </label> : null}
                  </div>
                  {!wasteInLiters ? <p className={styles.help} id="waste-unit-help">Masukkan jumlah yang dibuang, bukan sisa stok. {wasteEntryUnit === "glass" ? "Gunakan gelas utuh atau setengah gelas (0,5). Untuk volume lain, pilih ml." : wasteTarget === "batch" ? "Gunakan ml bulat untuk volume sebagian gelas." : wasteEntryUnit === "liter" ? "1 liter = 1.000 ml." : wasteEntryUnit === "kilogram" ? "1 kg = 1.000 g." : unitHelp(selectedWasteItem?.unit ?? "")}</p> : null}
                  {!wasteInLiters || (wasteConversion && !wasteConversion.ok) ? (
                    <div className={`${styles.conversionPreview} ${wasteConversion && !wasteConversion.ok ? styles.conversionError : ""}`} id="waste-conversion" role="status">
                      {wasteConversion ? wasteConversion.ok ? `Stok berkurang: ${formatQuantity(wasteConversion.quantity)} ${wasteBaseUnit}` : wasteConversion.error : "Pilih stok, lalu masukkan jumlah dan satuannya."}
                    </div>
                  ) : null}
                  <label>Alasan
                    <select name="reason" defaultValue="" required>
                      <option value="" disabled>Pilih alasan</option><option value="expired">Kedaluwarsa</option><option value="spill">Tumpah</option><option value="damaged">Rusak</option><option value="remake">Salah buat</option><option value="other">Lainnya</option>
                    </select>
                  </label>
                  <label>Catatan <span className={styles.optional}>(wajib jika memilih Lainnya)</span><textarea name="note" rows={2} maxLength={1000} /></label>
                </>
              ) : null}

              {active === "count" ? (
                <>
                  <label>Jenis pemeriksaan
                    <select name="mode" value={countMode} onChange={(event) => { setCountMode(event.target.value === "full" ? "full" : "daily"); setEmptyChecked(false); }}>
                      <option value="daily">Pemeriksaan harian</option><option value="full">Pemeriksaan lengkap</option>
                    </select>
                  </label>
                  <p className={styles.help}>{countMode === "daily" ? "Hitung cup, tutup, dan stok yang bergerak hari ini." : "Hitung semua bahan dan kemasan gerobak."} Isi 0 kalau stok fisiknya habis.</p>
                  {countSnapshot.length > 0 && <div className={styles.countProgress} role="status">{completedCounts} dari {countSnapshot.length} item sudah diisi</div>}
                  <div className={styles.countList}>
                    {countSnapshot.map((item) => {
                      const value = countedValues[item.id] ?? "";
                      const valid = value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
                      const unit = stockDisplayUnit(item);
                      const displayedQuantity = stockDisplayQuantity(item, item.systemQuantity);
                      const format = item.operatorStockUnit === "L" ? litersNumber.format : formatQuantity;
                      return <label key={item.id} className={styles.countRow}>
                        <span><strong>{item.name}</strong><small>Stok sistem: {format(displayedQuantity)} {unit}</small><small>{valid ? `Selisih: ${format(Number(value) - displayedQuantity)} ${unit}` : "Belum dihitung"}</small></span>
                        <span className={styles.countInput}><input name={`count:${item.id}`} aria-label={`Jumlah fisik ${item.name} dalam ${unit}`} type="number" min="0" max={stockDisplayQuantity(item, maxIngredientQuantity)} step={wholeUnit(item.unit) ? "1" : item.operatorStockUnit === "L" ? litersEntry.step : "0.001"} inputMode={wholeUnit(item.unit) ? "numeric" : "decimal"} value={value} onChange={(event) => setCountedValues((values) => ({ ...values, [item.id]: event.target.value }))} placeholder="Isi hasil" required /><span>{unit}</span></span>
                      </label>;
                    })}
                    {!countPlanSnapshot ? <p role="alert">Daftar hitung belum tersedia. Kembali lalu muat ulang.</p> : !countSnapshot.length ? (
                      <label><span>Daftar hitung kosong.</span><span><input type="checkbox" checked={emptyChecked} onChange={(event) => setEmptyChecked(event.target.checked)} /> Saya sudah memeriksa gerobak dan tidak ada item untuk dihitung.</span></label>
                    ) : null}
                  </div>
                  <p className={styles.help}>Selisih di layar memakai stok saat formulir dibuka. Sistem memeriksa stok terbaru saat menyimpan.</p>
                  <label>Catatan pemeriksaan <span className={styles.optional}>(opsional)</span><textarea name="note" rows={2} maxLength={1000} /></label>
                </>
              ) : null}

              {active === "close" ? (
                <>
                  <input name="businessDate" type="hidden" value={businessDate} />
                  <p className={styles.help}><time dateTime={businessDate}>
                    {new Date(businessDate + "T12:00:00Z").toLocaleDateString("id-ID", { dateStyle: "long", timeZone: "UTC" })}
                  </time></p>
                  <div className={styles.closeDrinks}>
                    <h4 tabIndex={-1} data-close-section="drinks">Sisa minuman jadi</h4>
                    <p className={styles.help}>Isi sisa minuman di wadah untuk setiap menu, termasuk saat stok sistem 0. Jika habis, isi 0.</p>
                    {closeSnapshot?.drinks.map(drink => {
                      const value = drinkValues[drink.recipe_id] ?? "";
                      const actual = Number(value);
                      const variance = /^\d+$/.test(value) && actual <= 2147483647
                        ? actual - drink.expected_cups : null;
                      const batchPortions = drink.portions_per_batch;
                      return <div className={styles.closeMenuItem} key={drink.recipe_id}>
                        <label className={styles.closeDrinkRow}>
                        <span>{drink.name}<small>Stok sistem: {drink.expected_cups} porsi</small>
                          <small aria-live="polite" data-variance={variance !== null && variance !== 0}>
                            {variance === null ? "Selisih —" : variance === 0 ? "Sesuai" :
                              `Selisih ${variance > 0 ? "+" : ""}${variance} porsi`}
                          </small>
                        </span>
                        <span className={styles.physicalCount}>
                          <small>Realisasi (porsi)</small>
                          <input type="number" inputMode="numeric" min="0" max="2147483647" step="1" required
                            aria-label={`Realisasi ${drink.name} (porsi)`} placeholder="Isi jumlah" value={value}
                            onChange={event => setDrinkValues({ ...drinkValues, [drink.recipe_id]: event.target.value })} />
                        </span>
                        </label>
                        {batchPortions && Number.isSafeInteger(batchPortions) && batchPortions > 0 ? (
                          <button type="button" className={styles.addCountBatch} aria-label={`Tambah satu batch ${drink.name}, ${batchPortions} porsi`}
                            disabled={!Number.isSafeInteger(actual) || actual < 0 || actual + batchPortions > 2147483647}
                            onClick={() => setDrinkValues(values => ({ ...values, [drink.recipe_id]: String(Number(values[drink.recipe_id] || 0) + batchPortions) }))}>
                            +1 batch ({batchPortions} porsi)
                          </button>
                        ) : null}
                      </div>;
                    })}
                    {closeSnapshot && !closeSnapshot.drinks.length && <label className={styles.closeNoDrinks}>
                      <input type="checkbox" required checked={noDrinksChecked} onChange={(event) => setNoDrinksChecked(event.target.checked)} />
                      <span>Belum ada menu minuman untuk dihitung. Saya sudah memeriksa dapur dan tidak ada sisa minuman.</span>
                    </label>}
                  </div>
                  <h4 className={styles.closePaymentHeading} tabIndex={-1} data-close-section="cash">Tunai &amp; QRIS</h4>
                  {!cashDay && <p className={styles.help}>Modal awal belum tercatat. Isi uang tunai yang ada sebelum jualan hari ini. Isi 0 jika mulai tanpa uang tunai.</p>}
                  <div className={styles.moneyGrid}>
                    <label>Modal tunai awal (Rp)<input name="openingCash" type="number" min="0" step="1" inputMode="numeric" defaultValue={cashDay?.openingCash ?? ""} placeholder="Uang sebelum mulai jualan" readOnly={Boolean(cashDay)} onChange={(event) => { setOpeningEntered(event.target.value !== ""); setReconciliationValues((value) => ({ ...value, opening: Number(event.target.value) || 0 })); }} required /></label>
                    <label>Seluruh uang fisik (Rp)<input name="actualCash" type="number" min="0" step="1" inputMode="numeric" placeholder="Hasil hitung uang, termasuk modal" onChange={(event) => { setReconciliationValues((value) => ({ ...value, cash: Number(event.target.value) || 0 })); setReconciliationEntered((value) => ({ ...value, cash: event.target.value !== "" })); }} required /></label>
                    <label>QRIS menurut penyedia (Rp)<input name="actualQris" type="number" min="0" step="1" inputMode="numeric" placeholder="Dari laporan QRIS hari ini" onChange={(event) => { setReconciliationValues((value) => ({ ...value, qris: Number(event.target.value) || 0 })); setReconciliationEntered((value) => ({ ...value, qris: event.target.value !== "" })); }} required /></label>
                    <input name="otherCashIn" type="hidden" value="0" />
                    <label>Refund tunai di luar POS (Rp)<input name="cashRefund" type="number" min="0" step="1" inputMode="numeric" defaultValue="0" onChange={(event) => setReconciliationValues((value) => ({ ...value, refund: Number(event.target.value) || 0 }))} aria-describedby="refund-help" required /></label>
                  </div>
                  <p id="refund-help" className={styles.help}>Untuk QRIS, gunakan total pembayaran sebelum biaya penyedia. {cashDay ? "Pengeluaran mengikuti catatan kas yang sudah disimpan." : "Catat pengeluaran atau uang masuk lain di Catatan kas hari ini sebelum menyimpan penutupan."}</p>
                  <div className={styles.reconciliationPreview} aria-live="polite">
                    <strong>Periksa sebelum menyimpan</strong>
                    {cashDay ? <><span>Modal awal tersimpan: {rupiah.format(cashDay.openingCash)}</span><span>Penjualan tunai bersih: +{rupiah.format(expectedCashSales)}</span><span>Kas masuk tercatat: +{rupiah.format(cashDay.incomeTotal)}</span><span>Pengeluaran tercatat: −{rupiah.format(cashDay.expenseTotal)}</span>{reconciliationValues.refund ? <span>Refund di luar POS: −{rupiah.format(reconciliationValues.refund)}</span> : null}</> : null}
                    <span>Tunai seharusnya: {openingEntered ? rupiah.format(expectedCash) : "Isi modal awal"}</span>
                    <span>Tunai dihitung: {reconciliationEntered.cash ? rupiah.format(reconciliationValues.cash) : "Belum diisi"} · selisih {reconciliationEntered.cash && openingEntered ? rupiah.format(cashVariance) : "—"}</span>
                    <span>QRIS dari POS: {rupiah.format(expectedQrisSales)}</span>
                    <span>QRIS menurut penyedia: {reconciliationEntered.qris ? rupiah.format(reconciliationValues.qris) : "Belum diisi"} · selisih {reconciliationEntered.qris ? rupiah.format(qrisVariance) : "—"}</span>
                    <small>Sistem menghitung ulang dari transaksi terbaru saat menyimpan.</small>
                  </div>
                  <label>Catatan / penjelasan selisih<textarea name="note" rows={3} maxLength={1000} required={(reconciliationEntered.cash && cashVariance !== 0) || (reconciliationEntered.qris && qrisVariance !== 0)} placeholder="Jelaskan jika uang tunai atau QRIS berbeda dari angka sistem" /></label>
                </>
              ) : null}
            </fieldset>
            <div className={styles.formFooter}>
              {active === "close" && closeSection.current === "cash" && !drinkCounts && <button type="button" className={styles.sectionLink} onClick={() => focusCloseSection("drinks")}>Lengkapi sisa minuman</button>}
              <button className={styles.primary} type="submit" disabled={recoveringStock ? pending : cannotSubmit}>{pending ? "Menyimpan…" : recoveringStock ? "Lanjutkan pencatatan" : submitLabels[active]}</button>
            </div>
            {pending ? <p className={styles.help} role="status">Tunggu sampai penyimpanan selesai sebelum menutup formulir.</p> : null}
          </form>
        ) : null}
      </dialog>
    </section>
  );
}

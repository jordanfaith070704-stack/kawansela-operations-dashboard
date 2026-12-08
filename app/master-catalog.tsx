"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./master-catalog.module.css";

type CatalogTab = "recipes" | "inventory" | "items";
type Supplier = {
  id: string;
  name: string;
  lead_days: number;
  is_active: boolean;
};
type Item = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  category: "ingredient" | "packaging";
  supplier_id: string | null;
  standard_unit_cost: number;
  operator_stock_unit: "L" | null;
  operator_stock_tracked: boolean;
};
type RecipeLine = {
  item_id: string;
  quantity: number;
  inventory_items: Pick<
    Item,
    "id" | "name" | "unit" | "standard_unit_cost"
  > | null;
};
type RecipeVersion = {
  id: string;
  version: number;
  batch_ml: number;
  serving_ml: number;
  carry_days: number;
  note: string;
  published_at: string;
  recipe_version_lines: RecipeLine[];
};
type Recipe = {
  id: string;
  name: string;
  selling_price: number;
  active_version: number;
  recipe_versions: RecipeVersion[];
};
type Notice = { tone: "success" | "error"; text: string } | null;
type ItemDraft = {
  sku: string;
  name: string;
  unit: string;
  category: Item["category"];
  supplierId: string;
  cost: string;
};

const emptyItemDraft: ItemDraft = { sku: "", name: "", unit: "", category: "ingredient", supplierId: "", cost: "" };
const itemUnits = [
  { unit: "L", label: "Liter (L)" },
  { unit: "ml", label: "Mililiter (mL)" },
  { unit: "g", label: "Gram (g)" },
  { unit: "kg", label: "Kilogram (kg)" },
  { unit: "pcs", label: "Buah (pcs)" },
];
const itemMoney = new Intl.NumberFormat("id-ID", {
  style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});

function itemUnit(item: Item) {
  return item.operator_stock_unit ?? (item.unit.toLowerCase() === "ml" ? "ml" : item.unit);
}

function unitLabel(unit: string) {
  return unit === "ml" ? "mL" : unit;
}

function unitCost(item: Item) {
  return item.operator_stock_unit === "L" ? Math.round(Number(item.standard_unit_cost) * 1000) : Number(item.standard_unit_cost);
}

const cupAndLid = [
  { sku: "CUP-12OZ", label: "Cup 12 oz" },
  { sku: "LID-12OZ", label: "Tutup 12 oz" },
];

function missingPrices(items: Item[], ingredientIds: Set<string>) {
  const missing = items.filter((item) => ingredientIds.has(item.id) && item.operator_stock_tracked && !(Number(item.standard_unit_cost) > 0)).map((item) => item.name);
  for (const { sku, label } of cupAndLid) {
    const item = items.find((entry) => entry.sku === sku && entry.category === "packaging");
    if (!item || !(Number(item.standard_unit_cost) > 0)) missing.push(item?.name ?? label);
  }
  return missing;
}

function IngredientPrice({ item }: { item: Item }) {
  if (!item.operator_stock_tracked) return <>Tidak dihitung</>;
  const cost = unitCost(item);
  if (!(cost > 0)) return <>Belum diisi</>;
  return <>{itemMoney.format(cost)}<small>per {unitLabel(itemUnit(item))}</small></>;
}

function skuForName(name: string) {
  return name.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
}

const money = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});
const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 });

function latestVersion(recipe: Recipe) {
  return (
    recipe.recipe_versions.find(
      (version) => version.version === recipe.active_version,
    ) ?? recipe.recipe_versions[0]
  );
}

function apiError(error: { message?: string } | null, fallback: string) {
  if (!error) return fallback;
  if (error.message?.toLowerCase().includes("permission"))
    return "Akses Master diperlukan untuk tindakan ini.";
  return fallback;
}

export function MasterCatalog({
  initialTab = "recipes",
  onBack,
}: {
  initialTab?: CatalogTab;
  onBack?: () => void;
}) {
  const [tab, setTab] = useState<CatalogTab>(initialTab);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>("");
  const [editingRecipeName, setEditingRecipeName] = useState(false);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingSupplierId, setEditingSupplierId] = useState("");
  const [supplierDraft, setSupplierDraft] = useState({ name: "", leadDays: "" });
  const [editingItemId, setEditingItemId] = useState("");
  const [itemDraft, setItemDraft] = useState<ItemDraft>(emptyItemDraft);
  const [itemSearch, setItemSearch] = useState("");
  const [onlyMissingPrice, setOnlyMissingPrice] = useState(false);
  const focusedItems = initialTab === "items";
  const editingStockItem = tab !== "recipes" && Boolean(editingItemId);
  const previouslyEditingStockItem = useRef(false);
  const itemEditorHeading = useRef<HTMLHeadingElement>(null);
  const itemListHeading = useRef<HTMLHeadingElement>(null);
  const currentItem = items.find((item) => item.id === editingItemId);
  const requiredPackaging = cupAndLid.some((item) => item.sku === currentItem?.sku);
  const unpricedCount = items.filter((item) => item.operator_stock_tracked && !(Number(item.standard_unit_cost) > 0)).length;
  const itemSearchText = itemSearch.trim().toLocaleLowerCase("id-ID");
  const matchingItems = items.filter((item) => (!onlyMissingPrice || (item.operator_stock_tracked && !(Number(item.standard_unit_cost) > 0))) && `${item.name} ${item.sku}`.toLocaleLowerCase("id-ID").includes(itemSearchText));
  const [notice, setNotice] = useState<Notice>(null);
  const [draft, setDraft] = useState<{
    name: string;
    price: string;
    carryDays: string;
    note: string;
    quantities: Record<string, string>;
  }>({ name: "", price: "", carryDays: "1", note: "", quantities: {} });
  const [newDraft, setNewDraft] = useState<{
    name: string;
    price: string;
    carryDays: string;
    note: string;
    quantities: Record<string, string>;
  }>({ name: "", price: "", carryDays: "1", note: "", quantities: {} });

  const creatingRecipe = selectedRecipeId === "__new__";
  const selectedRecipe = creatingRecipe
    ? undefined
    : recipes.find((recipe) => recipe.id === selectedRecipeId);
  const selectedVersion = selectedRecipe
    ? latestVersion(selectedRecipe)
    : undefined;
  const sortedVersions = useMemo(
    () =>
      selectedRecipe?.recipe_versions
        .slice()
        .sort((a, b) => b.version - a.version) ?? [],
    [selectedRecipe],
  );

  async function loadCatalog() {
    setLoading(true);
    setCatalogError(false);
    try {
      const response = await fetch("/api/admin/catalog", { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        setNotice({ tone: "error", text: "Masuk dengan akun Master untuk membuka katalog." });
        setCatalogError(true);
        return false;
      }
      if (!response.ok) throw new Error("catalog_unavailable");
      const catalog = await response.json() as {
        items?: Item[]; suppliers?: Supplier[]; recipes?: Recipe[];
      };
      const nextItems = catalog.items ?? [];
      const nextRecipes = catalog.recipes ?? [];
      setItems(nextItems);
      setSuppliers(catalog.suppliers ?? []);
      setRecipes(nextRecipes);
      setSelectedRecipeId((current) =>
        current === "__new__" || nextRecipes.some((recipe) => recipe.id === current) ? current : "",
      );
      return true;
    } catch {
      setNotice({ tone: "error", text: "Katalog Master tidak dapat dimuat. Coba muat ulang." });
      setCatalogError(true);
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCatalog();
  }, []);

  useEffect(() => {
    if (previouslyEditingStockItem.current === editingStockItem) return;
    previouslyEditingStockItem.current = editingStockItem;
    (editingStockItem ? itemEditorHeading : itemListHeading).current?.focus();
  }, [editingStockItem]);

  useEffect(() => {
    if (!selectedRecipe || !selectedVersion) return;
    setDraft({
      name: selectedRecipe.name,
      price: String(selectedRecipe.selling_price),
      carryDays: String(selectedVersion.carry_days),
      note: "",
      quantities: Object.fromEntries(
        selectedVersion.recipe_version_lines.map((line) => [
          line.item_id,
          String(line.quantity),
        ]),
      ),
    });
  }, [selectedRecipeId, recipes]);

  async function saveRecipeName() {
    if (!selectedRecipe || !draft.name.trim()) {
      setNotice({ tone: "error", text: "Nama produk tidak boleh kosong." });
      return;
    }
    setSaving(true);
    setNotice(null);
    const { error } = await createClient()
      .from("recipes")
      .update({ name: draft.name.trim() })
      .eq("id", selectedRecipe.id);
    setSaving(false);
    if (error) {
      setNotice({
        tone: "error",
        text: apiError(error, "Nama produk belum dapat disimpan."),
      });
      return;
    }
    setEditingRecipeName(false);
    setNotice({ tone: "success", text: "Nama produk berhasil diubah." });
    await loadCatalog();
  }

  function changeQuantity(itemId: string, value: string) {
    setDraft((current) => ({
      ...current,
      quantities: { ...current.quantities, [itemId]: value },
    }));
  }

  function beginRecipeNameEdit(recipe: Recipe) {
    setSelectedRecipeId(recipe.id);
    setDraft((current) => ({ ...current, name: recipe.name }));
    setEditingRecipeName(true);
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRecipe) return;
    const price = Number(draft.price);
    const carryDays = Number(draft.carryDays);
    const lines = Object.entries(draft.quantities)
      .map(([item_id, quantity]) => ({ item_id, quantity: Number(quantity) }))
      .filter((line) => Number.isFinite(line.quantity) && line.quantity > 0);
    if (
      !draft.name.trim() ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isInteger(carryDays) ||
      carryDays < 0 ||
      carryDays > 7 ||
      !draft.note.trim() ||
      !lines.length
    ) {
      setNotice({
        tone: "error",
        text: "Isi harga, batas simpan, alasan perubahan, dan minimal satu bahan.",
      });
      return;
    }
    setSaving(true);
    setNotice(null);
    const { error } = await createClient().rpc("publish_recipe_version", {
      p_recipe_id: selectedRecipe.id,
      p_name: draft.name.trim(),
      p_selling_price: price,
      p_carry_days: carryDays,
      p_note: draft.note.trim(),
      p_lines: lines,
    });
    setSaving(false);
    if (error) {
      setNotice({
        tone: "error",
        text: apiError(
          error,
          "Versi resep belum dapat diterbitkan. Periksa data lalu coba lagi.",
        ),
      });
      return;
    }
    setNotice({
      tone: "success",
      text: `${draft.name.trim()} diterbitkan sebagai versi baru. Batch lama tidak berubah.`,
    });
    await loadCatalog();
  }

  async function createRecipe(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const price = Number(newDraft.price);
    const carryDays = Number(newDraft.carryDays);
    const lines = Object.entries(newDraft.quantities)
      .map(([item_id, quantity]) => ({ item_id, quantity: Number(quantity) }))
      .filter((line) => Number.isFinite(line.quantity) && line.quantity > 0);
    if (
      !newDraft.name.trim() ||
      !Number.isFinite(price) ||
      price < 0 ||
      !Number.isInteger(carryDays) ||
      carryDays < 0 ||
      carryDays > 7 ||
      !newDraft.note.trim() ||
      !lines.length
    ) {
      setNotice({
        tone: "error",
        text: "Isi nama produk, harga, batas simpan, catatan, dan minimal satu bahan.",
      });
      return;
    }
    setSaving(true);
    setNotice(null);
    const { error } = await createClient().rpc("publish_recipe_version", {
      p_recipe_id: null,
      p_name: newDraft.name.trim(),
      p_selling_price: price,
      p_carry_days: carryDays,
      p_note: newDraft.note.trim(),
      p_lines: lines,
    });
    setSaving(false);
    if (error) {
      setNotice({
        tone: "error",
        text: apiError(
          error,
          "Resep belum dapat diterbitkan. Periksa data lalu coba lagi.",
        ),
      });
      return;
    }
    setNotice({
      tone: "success",
      text: `${newDraft.name.trim()} diterbitkan sebagai versi 1.`,
    });
    setNewDraft({
      name: "",
      price: "",
      carryDays: "1",
      note: "",
      quantities: {},
    });
    setSelectedRecipeId("");
    await loadCatalog();
  }

  async function addSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const name = String(form.get("supplier_name") ?? "").trim();
    const leadDays = Number(form.get("lead_days"));
    if (!name || !Number.isInteger(leadDays) || leadDays < 0) {
      setNotice({
        tone: "error",
        text: "Masukkan nama pemasok dan lead time yang valid.",
      });
      return;
    }
    setSaving(true);
    setNotice(null);
    const { error } = await createClient()
      .from("suppliers")
      .insert({ name, lead_days: leadDays, is_active: true });
    setSaving(false);
    if (error) {
      setNotice({
        tone: "error",
        text:
          error.code === "23505"
            ? "Pemasok dengan nama ini sudah ada."
            : apiError(error, "Pemasok belum dapat disimpan."),
      });
      return;
    }
    formElement.reset();
    setNotice({ tone: "success", text: "Pemasok ditambahkan." });
    await loadCatalog();
  }

  function beginSupplierEdit(supplier: Supplier) {
    setEditingSupplierId(supplier.id);
    setSupplierDraft({ name: supplier.name, leadDays: String(supplier.lead_days) });
    setNotice(null);
  }

  async function saveSupplier(supplierId: string) {
    const name = supplierDraft.name.trim();
    const leadDays = Number(supplierDraft.leadDays);
    if (!name || !Number.isInteger(leadDays) || leadDays < 0) {
      setNotice({ tone: "error", text: "Masukkan nama pemasok dan lead time yang valid." });
      return;
    }
    setSaving(true);
    const { error } = await createClient().from("suppliers").update({ name, lead_days: leadDays }).eq("id", supplierId);
    setSaving(false);
    if (error) {
      setNotice({ tone: "error", text: error.code === "23505" ? "Nama pemasok sudah digunakan." : apiError(error, "Perubahan pemasok belum dapat disimpan.") });
      return;
    }
    setEditingSupplierId("");
    setNotice({ tone: "success", text: "Pemasok diperbarui." });
    await loadCatalog();
  }

  async function removeSupplier(supplier: Supplier) {
    if (!window.confirm(`Hapus ${supplier.name}? Jika sudah dipakai oleh item, pemasok akan dinonaktifkan agar riwayat tetap aman.`)) return;
    setSaving(true);
    const isUsed = items.some((item) => item.supplier_id === supplier.id);
    const query = isUsed
      ? createClient().from("suppliers").update({ is_active: false }).eq("id", supplier.id)
      : createClient().from("suppliers").delete().eq("id", supplier.id);
    const { error } = await query;
    setSaving(false);
    if (error) {
      setNotice({ tone: "error", text: apiError(error, "Pemasok belum dapat dihapus.") });
      return;
    }
    setEditingSupplierId("");
    setNotice({ tone: "success", text: isUsed ? "Pemasok dinonaktifkan; riwayat item tetap tersimpan." : "Pemasok dihapus." });
    await loadCatalog();
  }

  async function toggleSupplier(supplier: Supplier) {
    setSaving(true);
    const { error } = await createClient().from("suppliers").update({ is_active: !supplier.is_active }).eq("id", supplier.id);
    setSaving(false);
    if (error) setNotice({ tone: "error", text: "Status pemasok belum dapat diubah." });
    else {
      setNotice({ tone: "success", text: supplier.is_active ? "Pemasok dinonaktifkan." : "Pemasok diaktifkan kembali." });
      await loadCatalog();
    }
  }

  function openNewItem() {
    setEditingItemId("__new__");
    setItemDraft(emptyItemDraft);
    setNotice(null);
  }

  function beginItemEdit(item: Item) {
    setEditingItemId(item.id);
    setItemDraft({
      sku: item.sku,
      name: item.name,
      unit: itemUnit(item),
      category: item.category,
      supplierId: item.supplier_id ?? "",
      cost: Number(item.standard_unit_cost) > 0 ? String(unitCost(item)) : "",
    });
    setNotice(null);
  }

  function closeItemEditor() {
    setEditingItemId("");
    setNotice(null);
  }

  function changeItemUnit(unit: string) {
    setItemDraft((current) => {
      const wasVolume = current.unit === "L" || current.unit === "ml";
      const isVolume = unit === "L" || unit === "ml";
      let cost = current.cost;
      if (cost && wasVolume && isVolume) {
        const displayedCost = Number(cost);
        cost = unit === "L" ? String(Math.round(displayedCost * 1000)) : String((displayedCost / 1000).toFixed(2));
      } else if (current.unit && current.unit !== unit) cost = "";
      return { ...current, unit, cost };
    });
  }

  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const creating = editingItemId === "__new__";
    const name = itemDraft.name.trim();
    const sku = itemDraft.sku.trim().toUpperCase() || skuForName(name);
    const displayedCost = Number(itemDraft.cost);
    const baseCost = itemDraft.unit === "L" ? displayedCost / 1000 : displayedCost;
    const cost = Math.round(baseCost * 100) / 100;
    if (
      !name || !sku || !itemDraft.unit || (!creating && !currentItem) ||
      !Number.isFinite(cost) || cost < 0 || cost > 999_999_999_999.99 ||
      Math.abs(cost - baseCost) >= 0.000001
    ) {
      setNotice({ tone: "error", text: "Periksa nama, kode, satuan, dan biaya. Jika memakai liter, isi biaya dalam kelipatan Rp10." });
      return;
    }
    const duplicate = items.find((item) => item.id !== editingItemId && item.sku.trim().toUpperCase() === sku);
    if (duplicate) {
      setNotice({ tone: "error", text: `Kode ${sku} sudah dipakai oleh ${duplicate.name}. Buka item tersebut untuk mengubahnya.` });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const table = createClient().from("inventory_items");
      const values = {
        sku,
        name,
        category: itemDraft.category,
        supplier_id: itemDraft.supplierId || null,
        standard_unit_cost: cost,
        operator_stock_unit: itemDraft.unit === "L" ? "L" : null,
      };
      const query = creating
        ? table.insert({ ...values, unit: itemDraft.unit === "L" ? "ml" : itemDraft.unit, operator_default_stock: true, operator_stock_tracked: true })
        : table.update(values).eq("id", editingItemId);
      const { error } = await query.select("id").single();
      if (error) {
        setNotice({
          tone: "error",
          text: error.code === "23505" ? `Kode ${sku} sudah terdaftar. Buka item tersebut untuk mengubahnya.`
            : apiError(error, "Item belum dapat disimpan. Periksa data dan coba lagi."),
        });
        return;
      }
      setEditingItemId("");
      if (creating) setItemSearch("");
      const refreshed = await loadCatalog();
      setNotice({
        tone: refreshed ? "success" : "error",
        text: refreshed
          ? `${name} ${creating ? "ditambahkan ke katalog" : "diperbarui"}.`
          : `${name} tersimpan. Muat ulang untuk memperbarui daftar.`,
      });
    } catch {
      setNotice({ tone: "error", text: "Hasil simpan belum bisa dikonfirmasi. Muat ulang katalog sebelum mencoba lagi." });
      setCatalogError(true);
    } finally {
      setSaving(false);
    }
  }

  function recipeCosts(recipe: Recipe) {
    const version = latestVersion(recipe);
    if (!version || !version.recipe_version_lines.length || version.serving_ml <= 0 || version.batch_ml <= 0) return null;
    const ingredientIds = new Set(version.recipe_version_lines.map((line) => line.item_id));
    if (missingPrices(items, ingredientIds).length || version.recipe_version_lines.some((line) => !line.inventory_items)) return null;
    const batch = version.recipe_version_lines.reduce((total, line) => {
      const item = items.find((entry) => entry.id === line.item_id);
      return total + (item?.operator_stock_tracked ? Number(line.quantity) * Number(item.standard_unit_cost) : 0);
    }, 0);
    const perGlass = batch / (version.batch_ml / version.serving_ml);
    const packaging = items.filter((item) => item.category === "packaging" && cupAndLid.some((entry) => entry.sku === item.sku)).reduce((total, item) => total + Number(item.standard_unit_cost), 0);
    const cup = perGlass + packaging;
    const price = Number(recipe.selling_price);
    const profit = price - cup;
    return { batch, perGlass, packaging, cup, profit, margin: price > 0 ? profit / price * 100 : null };
  }

  const selectedCosts = selectedRecipe && recipeCosts(selectedRecipe);
  const draftQuantities = creatingRecipe ? newDraft.quantities : draft.quantities;
  const draftIngredients = new Set(Object.keys(draftQuantities).filter((id) => Number(draftQuantities[id]) > 0));
  const pendingPrices = draftIngredients.size ? missingPrices(items, draftIngredients) : [];
  const priceNotice = pendingPrices.length > 0 && (
    <p className={styles.priceNotice} role="status">
      <strong>Harga modal belum lengkap</strong> {pendingPrices.join(", ")}. Isi harga di Bahan &amp; kemasan sebelum produksi agar biaya batch tercatat lengkap.
    </p>
  );

  return (
    <section className={styles.catalog} aria-label="Master katalog">
      {focusedItems && onBack && !editingStockItem ? (
        <button type="button" className={styles.catalogBack} onClick={onBack}>← Kembali</button>
      ) : null}
      {!focusedItems && !editingStockItem ? <div className={styles.tabs} role="tablist" aria-label="Master katalog">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "recipes"}
          className={tab === "recipes" ? styles.tabActive : styles.tab}
          onClick={() => setTab("recipes")}
        >
          Resep Master
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "inventory"}
          className={tab === "inventory" ? styles.tabActive : styles.tab}
          onClick={() => setTab("inventory")}
        >
          Bahan & kemasan
        </button>
      </div> : null}
      {notice ? (
        <div
          className={`${styles.notice} ${notice.tone === "error" ? styles.noticeError : styles.noticeSuccess}`}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.text}
        </div>
      ) : null}

      {catalogError ? (
        <button type="button" className={styles.catalogBack} disabled={loading || saving} onClick={() => { setNotice(null); void loadCatalog(); }}>
          Muat ulang katalog
        </button>
      ) : null}

      {tab === "recipes" ? <details className={styles.guide}>
        <summary>Panduan input resep + contoh Americano</summary>
          <div>
            <p><strong>Contoh Americano 1.200 mL:</strong> 160 mL espresso concentrate + 1.040 mL air = 8 gelas × 150 mL.</p>
            <p>Jika concentrate Rp100.000 per L, isi biaya <strong>Rp100.000 per L</strong> di katalog bahan. Bahan per cup Rp2.000; cup + lid Rp730; total COGS contoh Rp2.730/cup.</p>
            <p>Untuk mengubah resep, buka kartu produk lalu terbitkan versi baru. Histori batch lama tidak berubah.</p>
          </div>
      </details> : null}

      {tab === "recipes" ? (
        <div className={styles.recipeLayout}>
          <aside className={styles.recipeList} aria-label="Daftar resep">
            <div className={styles.listHead}>
              <span>RESEP AKTIF</span>
              <small>{loading ? "Memuat…" : `${recipes.length} produk`}</small>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRecipeId("__new__")}
              className={
                creatingRecipe ? styles.recipeActive : styles.recipeButton
              }
            >
              <strong>+ Resep baru</strong>
              <span>Terbitkan versi pertama</span>
            </button>
            {recipes.map((recipe) => {
              const costs = recipeCosts(recipe);
              return <div className={styles.recipeCard} key={recipe.id}>
                <button
                  type="button"
                  onClick={() => {
                    setEditingRecipeName(false);
                    setSelectedRecipeId(recipe.id);
                  }}
                  className={
                    recipe.id === selectedRecipe?.id
                      ? styles.recipeActive
                      : styles.recipeButton
                  }
                >
                  <strong>{recipe.name}</strong>
                  <span>
                    {costs ? `${money.format(costs.cup)} modal/gelas` : "Harga modal belum lengkap"}
                  </span>
                  <small>{money.format(Number(recipe.selling_price))}{costs?.margin != null ? ` · margin ${number.format(costs.margin)}%` : ""}</small>
                </button>
                <button
                  type="button"
                  className={styles.recipeQuickEdit}
                  onClick={() => beginRecipeNameEdit(recipe)}
                >
                  Edit nama
                </button>
              </div>;
            })}
            {!loading && !recipes.length ? (
              <p className={styles.muted}>
                Belum ada resep. Pilih “Resep baru”.
              </p>
            ) : null}
          </aside>
          {selectedRecipeId ? <div className={styles.recipeContent}>
            {loading ? (
              <div className={styles.loading}>Memuat Resep Master…</div>
            ) : creatingRecipe ? (
              <form className={styles.editor} onSubmit={createRecipe}>
                <button type="button" className={styles.backButton} disabled={saving} onClick={() => setSelectedRecipeId("")}>← Kembali ke daftar resep</button>
                <div className={styles.editorHead}>
                  <div>
                    <div className={styles.eyebrow}>RESEP BARU</div>
                    <h3>Terbitkan versi pertama</h3>
                  </div>
                  <p>Standar ini akan dipakai untuk produksi 1.200 mL.</p>
                </div>
                <div className={styles.formGrid}>
                  <label>
                    Nama produk
                    <input
                      value={newDraft.name}
                      onChange={(event) =>
                        setNewDraft((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                      placeholder="Americano"
                      required
                    />
                  </label>
                  <label>
                    Harga jual
                    <input
                      value={newDraft.price}
                      onChange={(event) =>
                        setNewDraft((current) => ({
                          ...current,
                          price: event.target.value,
                        }))
                      }
                      type="number"
                      min="0"
                      step="1"
                      required
                    />
                  </label>
                  <label>
                    Batas simpan (hari)
                    <input
                      value={newDraft.carryDays}
                      onChange={(event) =>
                        setNewDraft((current) => ({
                          ...current,
                          carryDays: event.target.value,
                        }))
                      }
                      type="number"
                      min="0"
                      max="7"
                      step="1"
                      required
                    />
                  </label>
                </div>
                <div className={styles.tableWrap}>
                  <table>
                    <thead>
                      <tr>
                        <th>Bahan per batch</th>
                        <th>Unit</th>
                        <th>Jumlah tepat</th>
                        <th>Biaya standar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items
                        .filter((item) => item.category === "ingredient")
                        .map((item) => (
                          <tr key={item.id}>
                            <td>
                              <strong>{item.name}</strong>
                              <small>{item.sku}</small>
                            </td>
                            <td>{item.unit}</td>
                            <td>
                              <input
                                aria-label={`Jumlah ${item.name}`}
                                value={newDraft.quantities[item.id] ?? ""}
                                onChange={(event) =>
                                  setNewDraft((current) => ({
                                    ...current,
                                    quantities: {
                                      ...current.quantities,
                                      [item.id]: event.target.value,
                                    },
                                  }))
                                }
                                type="number"
                                min="0"
                                step="0.001"
                                placeholder="0"
                              />
                            </td>
                            <td>
                              <IngredientPrice item={item} />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
                {!items.some((item) => item.category === "ingredient") ? (
                  <p className={styles.muted}>
                    Tambahkan bahan baku di Bahan &amp; kemasan terlebih dahulu.
                  </p>
                ) : null}
                <label className={styles.note}>
                  Catatan versi
                  <textarea
                    value={newDraft.note}
                    onChange={(event) =>
                      setNewDraft((current) => ({
                        ...current,
                        note: event.target.value,
                      }))
                    }
                    rows={3}
                    placeholder="Contoh: Standar awal peluncuran."
                    required
                  />
                </label>
                {priceNotice}
                <div className={styles.formFooter}>
                  <span>
                    1.200 mL per batch · 150 mL per porsi · 8 porsi teoritis.
                  </span>
                  <button
                    type="submit"
                    disabled={
                      saving ||
                      !items.some((item) => item.category === "ingredient")
                    }
                  >
                    {saving ? "Menerbitkan…" : "Terbitkan versi 1"}
                  </button>
                </div>
              </form>
            ) : selectedRecipe && selectedVersion ? (
              <>
                <button type="button" className={styles.backButton} disabled={saving} onClick={() => setSelectedRecipeId("")}>← Kembali ke daftar resep</button>
                <header className={styles.recipeHeader}>
                  <div>
                    <div className={styles.eyebrow}>
                      RESEP AKTIF · V{selectedVersion.version}
                    </div>
                    {editingRecipeName ? (
                      <div className={styles.recipeNameEditor}>
                        <input
                          aria-label="Nama produk"
                          value={draft.name}
                          onChange={(event) =>
                            setDraft((current) => ({
                              ...current,
                              name: event.target.value,
                            }))
                          }
                          autoFocus
                        />
                        <button type="button" onClick={() => void saveRecipeName()} disabled={saving}>
                          {saving ? "Menyimpan…" : "Simpan nama"}
                        </button>
                        <button type="button" className={styles.secondaryButton} onClick={() => {
                          setDraft((current) => ({ ...current, name: selectedRecipe.name }));
                          setEditingRecipeName(false);
                        }} disabled={saving}>
                          Batal
                        </button>
                      </div>
                    ) : (
                      <div className={styles.recipeNameLine}>
                        <h2>{selectedRecipe.name}</h2>
                        <button type="button" className={styles.tableEdit} onClick={() => setEditingRecipeName(true)}>
                          Edit nama
                        </button>
                      </div>
                    )}
                    <p>
                      {number.format(selectedVersion.batch_ml)} mL per batch · {number.format(selectedVersion.serving_ml)} mL per porsi.
                      Publikasi hanya memengaruhi produksi berikutnya.
                    </p>
                  </div>
                  <div className={styles.versionTag}>
                    Aktif
                    <br />
                    <strong>V{selectedVersion.version}</strong>
                  </div>
                </header>
                <div className={styles.specs}>
                  <div>
                    <span>Batch</span>
                    <strong>{selectedVersion.batch_ml} ml</strong>
                  </div>
                  <div>
                    <span>Porsi</span>
                    <strong>{selectedVersion.serving_ml} ml</strong>
                  </div>
                  <div>
                    <span>Batas simpan</span>
                    <strong>{selectedVersion.carry_days} hari</strong>
                  </div>
                  <div>
                    <span>Harga jual</span>
                    <strong>
                      {money.format(Number(selectedRecipe.selling_price))}
                    </strong>
                  </div>
                </div>
                {selectedCosts ? <section className={styles.costSummary} aria-label="Ringkasan biaya per cup">
                  <div><span>Biaya bahan / batch</span><strong>{money.format(selectedCosts.batch)}</strong></div>
                  <div><span>Bahan / cup</span><strong>{money.format(selectedCosts.perGlass)}</strong></div>
                  <div><span>Cup + lid</span><strong>{money.format(selectedCosts.packaging)}</strong></div>
                  <div className={styles.costTotal}><span>Total COGS / cup</span><strong>{money.format(selectedCosts.cup)}</strong></div>
                  <div><span>Laba kotor / cup</span><strong>{money.format(selectedCosts.profit)}</strong></div>
                  <div><span>Margin kotor</span><strong>{selectedCosts.margin === null ? "—" : `${number.format(selectedCosts.margin)}%`}</strong></div>
                </section> : <p className={styles.priceNotice}><strong>Perhitungan modal belum tersedia.</strong> Periksa kelengkapan resep dan harga bahan serta kemasan.</p>}
                <form className={styles.editor} onSubmit={publish}>
                  <div className={styles.editorHead}>
                    <div>
                      <div className={styles.eyebrow}>TERBITKAN VERSI BARU</div>
                      <h3>Ubah standar produksi berikutnya</h3>
                    </div>
                    <p>Versi aktif dan histori batch tidak ditimpa.</p>
                  </div>
                  <div className={styles.formGrid}>
                    <label>
                      Nama produk
                      <input
                        value={draft.name}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            name: event.target.value,
                          }))
                        }
                        required
                      />
                    </label>
                    <label>
                      Harga jual
                      <input
                        value={draft.price}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            price: event.target.value,
                          }))
                        }
                        inputMode="decimal"
                        type="number"
                        min="0"
                        step="1"
                        required
                      />
                    </label>
                    <label>
                      Batas simpan (hari)
                      <input
                        value={draft.carryDays}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            carryDays: event.target.value,
                          }))
                        }
                        type="number"
                        min="0"
                        max="7"
                        step="1"
                        required
                      />
                    </label>
                  </div>
                  <div className={styles.tableWrap}>
                    <table>
                      <thead>
                        <tr>
                          <th>Bahan per batch</th>
                          <th>Unit</th>
                          <th>Jumlah</th>
                          <th>Biaya standar</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items
                          .filter((item) => item.category === "ingredient")
                          .map((item) => (
                            <tr key={item.id}>
                              <td>
                                <strong>{item.name}</strong>
                                <small>{item.sku}</small>
                              </td>
                              <td>{item.unit}</td>
                              <td>
                                <input
                                  aria-label={`Jumlah ${item.name}`}
                                  value={draft.quantities[item.id] ?? ""}
                                  onChange={(event) =>
                                    changeQuantity(item.id, event.target.value)
                                  }
                                  type="number"
                                  min="0"
                                  step="0.001"
                                  placeholder="0"
                                />
                              </td>
                              <td>
                                <IngredientPrice item={item} />
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                  <label className={styles.note}>
                    Alasan perubahan
                    <textarea
                      value={draft.note}
                      onChange={(event) =>
                        setDraft((current) => ({
                          ...current,
                          note: event.target.value,
                        }))
                      }
                      rows={3}
                      placeholder="Contoh: Sesuaikan susu untuk konsistensi rasa."
                      required
                    />
                  </label>
                  {priceNotice}
                  <div className={styles.formFooter}>
                    <span>
                      Versi {selectedVersion.version + 1} akan dipakai untuk
                      batch baru.
                    </span>
                    <button type="submit" disabled={saving}>
                      {saving
                        ? "Menerbitkan…"
                        : `Terbitkan versi ${selectedVersion.version + 1}`}
                    </button>
                  </div>
                </form>
                <section className={styles.history}>
                  <div className={styles.editorHead}>
                    <div>
                      <div className={styles.eyebrow}>RIWAYAT VERSI</div>
                      <h3>Catatan perubahan</h3>
                    </div>
                  </div>
                  {sortedVersions.map((version) => (
                    <article className={styles.historyRow} key={version.id}>
                      <div>
                        <strong>
                          Versi {version.version}
                          {version.version === selectedRecipe.active_version
                            ? " · Aktif"
                            : ""}
                        </strong>
                        <span>
                          {new Intl.DateTimeFormat("id-ID", {
                            dateStyle: "medium",
                            timeStyle: "short",
                          }).format(new Date(version.published_at))}{" "}
                          · Batas simpan {version.carry_days} hari
                        </span>
                      </div>
                      <p>{version.note}</p>
                    </article>
                  ))}
                </section>
              </>
            ) : (
              <div className={styles.loading}>
                Pilih resep untuk melihat detail.
              </div>
            )}
          </div> : null}
        </div>
      ) : (
        <div className={styles.itemCatalog}>
          {editingStockItem ? (
            <section className={styles.itemCatalogPanel}>
              <button type="button" className={styles.catalogBack} disabled={saving} onClick={closeItemEditor}>← Kembali ke daftar bahan</button>
              <h2 ref={itemEditorHeading} tabIndex={-1}>{currentItem ? `Edit ${currentItem.name}` : "Tambah bahan atau kemasan"}</h2>
              <form id="master-item-editor" aria-label={currentItem ? "Edit item katalog" : "Tambah bahan atau kemasan"} className={styles.stockEditor} onSubmit={saveItem}>
                <label>Nama item
                  <input value={itemDraft.name} onChange={(event) => setItemDraft((current) => ({ ...current, name: event.target.value }))} maxLength={120} disabled={saving} required />
                </label>
                <label>Kategori
                  <select value={itemDraft.category} onChange={(event) => setItemDraft((current) => ({ ...current, category: event.target.value as Item["category"] }))} disabled={saving || requiredPackaging}>
                    <option value="ingredient">Bahan baku</option>
                    <option value="packaging">Kemasan</option>
                  </select>
                </label>
                <label>Satuan stok
                  {currentItem && currentItem.unit.toLowerCase() !== "ml" ? (
                    <input value={unitLabel(itemDraft.unit)} readOnly />
                  ) : (
                    <select value={itemDraft.unit} onChange={(event) => changeItemUnit(event.target.value)} disabled={saving} required>
                      <option value="" disabled>Pilih satuan</option>
                      {itemUnits.filter(({ unit }) => !currentItem || unit === "L" || unit === "ml").map(({ unit, label }) => (
                        <option key={unit} value={unit}>{label}</option>
                      ))}
                    </select>
                  )}
                </label>
                <label>Biaya standar {itemDraft.unit ? `(Rp per ${unitLabel(itemDraft.unit)})` : "(Rp)"}
                  <input value={itemDraft.cost} onChange={(event) => setItemDraft((current) => ({ ...current, cost: event.target.value }))} type="number" inputMode="decimal" min="0" step={itemDraft.unit === "L" ? "10" : "0.01"} placeholder="Opsional" disabled={saving || !itemDraft.unit} />
                  {itemDraft.unit === "L" ? <small>Kelipatan Rp10.</small> : null}
                </label>
                <details className={styles.itemOptions}>
                  <summary>Kode item dan pemasok</summary>
                  <div className={styles.stockEditor}>
                    <label>Kode item (SKU)
                      <input value={itemDraft.sku} onChange={(event) => setItemDraft((current) => ({ ...current, sku: event.target.value }))} maxLength={80} placeholder={skuForName(itemDraft.name) || "Otomatis dari nama item"} readOnly={requiredPackaging} disabled={saving} />
                    </label>
                    <label>Pemasok
                      <select value={itemDraft.supplierId} onChange={(event) => setItemDraft((current) => ({ ...current, supplierId: event.target.value }))} disabled={saving}>
                        <option value="">Tanpa pemasok</option>
                        {suppliers.filter((supplier) => supplier.is_active || supplier.id === itemDraft.supplierId).map((supplier) => (
                          <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                </details>
                <div className={styles.stockEditorFooter}>
                  <button type="button" className={styles.catalogBack} disabled={saving} onClick={closeItemEditor}>Batal</button>
                  <button type="submit" className={styles.stockPrimary} disabled={saving || loading || catalogError}>{saving ? "Menyimpan…" : currentItem ? "Simpan perubahan" : "Simpan item"}</button>
                </div>
              </form>
            </section>
          ) : (
            <>
              <section className={styles.itemCatalogPanel} aria-label="Katalog bahan dan kemasan">
                <div className={styles.stockHeader}>
                  <div>
                    <h2 ref={itemListHeading} tabIndex={-1}>Daftar bahan & kemasan</h2>
                    <p>Tambah item untuk dipakai di stok gerobak.</p>
                  </div>
                  <button type="button" className={styles.stockPrimary} disabled={loading || catalogError || saving} onClick={openNewItem}>
                    Tambah bahan atau kemasan
                  </button>
                </div>
                {items.length ? (
                  <label className={styles.stockSearch}>Cari item atau kode
                    <input type="search" value={itemSearch} onChange={(event) => setItemSearch(event.target.value)} placeholder="Contoh: Susu" />
                  </label>
                ) : null}
                {unpricedCount > 0 || onlyMissingPrice ? (
                  <label className={styles.priceFilter}>
                    <input type="checkbox" checked={onlyMissingPrice} onChange={(event) => setOnlyMissingPrice(event.target.checked)} />
                    Harga modal belum diisi ({unpricedCount})
                  </label>
                ) : null}
                {matchingItems.length > 0 ? (
                  <ul className={styles.stockList}>
                    {matchingItems.map((item) => (
                      <li className={styles.stockListItem} key={item.id}>
                        <div>
                          <strong>{item.name}</strong>
                          <small>{item.category === "ingredient" ? "Bahan baku" : "Kemasan"} · {unitLabel(itemUnit(item))} · {item.sku}</small>
                          <small>{item.operator_stock_tracked === false ? "Tidak dihitung dalam stok gerobak" : unitCost(item) > 0 ? `${itemMoney.format(unitCost(item))} / ${unitLabel(itemUnit(item))}` : "Biaya belum diisi"}</small>
                        </div>
                        <button type="button" className={styles.catalogBack} disabled={loading || saving || catalogError} aria-label={`Edit ${item.name}`} onClick={() => beginItemEdit(item)}>Edit</button>
                      </li>
                    ))}
                  </ul>
                ) : !catalogError ? (
                  <p className={styles.stockEmpty}>{loading ? "Memuat bahan dan kemasan…" : itemSearchText || onlyMissingPrice ? "Tidak ada item yang cocok." : "Belum ada bahan atau kemasan di katalog."}</p>
                ) : null}
              </section>
              <details className={styles.catalogSuppliers}>
                <summary>Pemasok</summary>
                <div>
                <form className={styles.inlineForm} onSubmit={addSupplier}>
                  <input name="supplier_name" placeholder="Nama pemasok" required />
                  <input
                    name="lead_days"
                    aria-label="Lead time hari"
                    type="number"
                    min="0"
                    step="1"
                    placeholder="Lead time"
                    required
                  />
                  <button disabled={saving} type="submit">
                    Tambah
                  </button>
                </form>
                <div className={styles.rows}>
                  {suppliers.map((supplier) => (
                    <div className={styles.row} key={supplier.id}>
                      {editingSupplierId === supplier.id ? (
                        <div className={styles.rowEditor}>
                          <input aria-label="Nama pemasok" value={supplierDraft.name} onChange={(event) => setSupplierDraft((current) => ({ ...current, name: event.target.value }))} />
                          <input aria-label="Lead time hari" type="number" min="0" step="1" value={supplierDraft.leadDays} onChange={(event) => setSupplierDraft((current) => ({ ...current, leadDays: event.target.value }))} />
                          <button type="button" disabled={saving} onClick={() => void saveSupplier(supplier.id)}>Simpan</button>
                          <button type="button" className={styles.secondaryButton} onClick={() => setEditingSupplierId("")}>Batal</button>
                        </div>
                      ) : (
                        <>
                          <div><strong>{supplier.name}</strong><small>{supplier.is_active ? "Aktif" : "Tidak aktif"} · {supplier.lead_days} hari</small></div>
                          <div className={styles.rowActions}>
                            <button type="button" onClick={() => beginSupplierEdit(supplier)}>Edit</button>
                            <button type="button" onClick={() => void toggleSupplier(supplier)}>{supplier.is_active ? "Nonaktifkan" : "Aktifkan"}</button>
                            <button type="button" className={styles.dangerButton} onClick={() => void removeSupplier(supplier)}>Hapus</button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                  {!loading && !suppliers.length ? (
                    <p className={styles.muted}>Belum ada pemasok.</p>
                  ) : null}
                </div>
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </section>
  );
}

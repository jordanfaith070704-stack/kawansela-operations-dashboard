"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { MasterCashReviews } from "./master-cash-reviews";
import { MasterSales } from "./master-sales";
import { SalesView } from "./sales-view";
import { OperatorOperations } from "./operator-operations";
import styles from "./location-detail.module.css";

export type MasterCartSection = "Rekonsiliasi" | "Struk" | "Stok" | "Produksi" | "Tutup Hari";

type Location = {
  id: string;
  code: string;
  name: string;
  city: string;
  timezone: string;
  is_active: boolean;
  opening_date: string | null;
};
type InventoryRow = {
  item_id: string;
  quantity: number;
  par_level: number;
  lead_days: number;
  sku: string;
  name: string;
  unit: string;
};
type CatalogItem = { id: string; sku: string; name: string; unit: string; operator_stock_unit: "L" | null };
type Reconciliation = {
  business_date: string;
  expected_cash: number;
  expected_qris: number;
  cash_variance: number | null;
  qris_variance: number | null;
  closed_at: string | null;
  invalidated_at: string | null;
};

const number = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const money = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function LocationDetail({
  location,
  initialSection,
  closeDate,
  onBack,
  backLabel,
  onArchived,
  onOpenAccounts,
}: {
  location: Location;
  initialSection?: MasterCartSection;
  closeDate?: string;
  onBack: () => void;
  backLabel?: string;
  onArchived: () => void;
  onOpenAccounts?: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [batch, setBatch] = useState({ count: 0, portions: 0 });
  const [qris, setQris] = useState<{ provider: string; reference: string | null } | null>(null);
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [leadDrafts, setLeadDrafts] = useState<Record<string, number>>({});
  const [savingLead, setSavingLead] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [sectionStack, setSectionStack] = useState<(MasterCartSection | null)[]>([initialSection ?? null]);
  const section = sectionStack[sectionStack.length - 1];
  const [receiptDate, setReceiptDate] = useState<string>();
  const [reviewDate, setReviewDate] = useState(closeDate);
  const openSection = (next: MasterCartSection, date?: string) => {
    if (next === "Struk") setReceiptDate(date);
    setSectionStack((stack) => [...stack, next]);
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const load = useCallback(async () => {
    try {
    const db = createClient();
    const [inventoryResult, catalogResult, batchResult, paymentResult, closeResult] =
      await Promise.all([
        db
          .from("location_inventory")
          .select("item_id,quantity,par_level,lead_days")
          .eq("location_id", location.id),
        db.from("inventory_items").select("id,sku,name,unit,operator_stock_unit").eq("operator_stock_tracked", true).order("name"),
        db.rpc("get_operator_drink_stock", { p_location_id: location.id }),
        db
          .from("payment_profiles")
          .select("provider,static_qris_reference")
          .eq("location_id", location.id)
          .eq("is_active", true)
          .maybeSingle(),
        db
          .from("daily_reconciliations")
          .select("business_date,expected_cash,expected_qris,cash_variance,qris_variance,closed_at,invalidated_at")
          .eq("location_id", location.id)
          .order("business_date", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
    const firstError = [inventoryResult, catalogResult, batchResult, paymentResult, closeResult]
      .map((result) => result.error)
      .find(Boolean);
    if (firstError) {
      setError("Data operasional belum dapat dimuat. Coba muat ulang.");
    } else {
      setError("");
      const locationRows = inventoryResult.data ?? [];
      const catalogRows = (catalogResult.data ?? []) as CatalogItem[];
      const combined = catalogRows.map((item) => {
        const stored = locationRows.find((row) => row.item_id === item.id);
        return {
          item_id: item.id,
          name: item.name,
          sku: item.sku,
          unit: item.operator_stock_unit ?? item.unit,
          quantity: Number(stored?.quantity ?? 0) / (item.operator_stock_unit === "L" ? 1000 : 1),
          par_level: Number(stored?.par_level ?? 0) / (item.operator_stock_unit === "L" ? 1000 : 1),
          lead_days: Number(stored?.lead_days ?? 1),
        };
      });
      setInventory(combined);
      const menu = (batchResult.data ?? []) as { ready_cups: number; batch_count: number }[];
      setBatch({
        count: menu.reduce((total, row) => total + Number(row.batch_count), 0),
        portions: menu.reduce((total, row) => total + Number(row.ready_cups), 0),
      });
      setQris(
        paymentResult.data
          ? {
              provider: paymentResult.data.provider,
              reference: paymentResult.data.static_qris_reference,
            }
          : null,
      );
      setReconciliation((closeResult.data as Reconciliation | null) ?? null);
    }
    } catch { setError("Data operasional belum dapat dimuat. Coba muat ulang."); }
    setLoading(false);
  }, [location.id]);

  useEffect(() => {
    if (section) return;
    void load();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, section]);

  const lowStock = useMemo(
    () => inventory.filter((row) => row.par_level > 0 && row.quantity <= row.par_level),
    [inventory],
  );
  const packaging = (sku: string) => Math.floor(inventory.find((row) => row.sku === sku)?.quantity ?? 0);
  const sellable = Math.min(batch.portions, packaging("CUP-12OZ"), packaging("LID-12OZ"));
  const available = !error && !loading;
  const qrisLabel = qris ? qris.provider.replaceAll("_", " ").toUpperCase() : "MANUAL";
  const qrisSummary = qris ? "Dikonfigurasi" : "Dicatat manual";
  const qrisDetail = qris?.reference ?? "Operator mencatat pembayaran yang telah diterima.";
  const closeLabel = !reconciliation?.closed_at
    ? "Belum ditutup"
    : reconciliation.invalidated_at
      ? "Perlu ditinjau ulang"
      : "Selesai";

  async function saveLeadTime(itemId: string) {
    setSavingLead(itemId);
    setActionMessage("");
    const { error: saveError } = await createClient().rpc("set_location_lead_time", {
      p_location_id: location.id,
      p_item_id: itemId,
      p_lead_days: leadDrafts[itemId] ?? inventory.find((row) => row.item_id === itemId)?.lead_days ?? 1,
    });
    setSavingLead("");
    if (saveError) setActionMessage("Lead time belum dapat disimpan.");
    else {
      setActionMessage("Lead time lokasi berhasil disimpan.");
      await load();
    }
  }

  async function archiveLocation() {
    if (!window.confirm(`Hapus ${location.code} dari lokasi aktif? Operator tidak dapat lagi memakai cart ini. Riwayat penjualan, stok, COGS, dan audit tetap tersimpan.`)) return;
    if (archiving) return;
    setArchiving(true);
    setActionMessage("");
    try {
      const { error: archiveError } = await createClient().rpc("archive_location", {
        p_location_id: location.id,
      });
      if (archiveError) {
        setActionMessage("Cart belum dapat dihapus dari daftar aktif.");
        return;
      }
      onArchived();
    } catch {
      setActionMessage("Koneksi terlalu lama. Cart belum diubah.");
    } finally {
      setArchiving(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <section className={styles.heading} data-location-report="">
        <button data-ui="back" type="button" onClick={() => {
          if (sectionStack.length > 1) setSectionStack((stack) => stack.slice(0, -1));
          else onBack();
        }} className={styles.back}>
          ← Kembali ke {sectionStack.length > 1 ? (sectionStack[sectionStack.length - 2] ?? "detail gerobak") : backLabel ?? "daftar lokasi"}
        </button>
        <div className={styles.titleRow}>
          <div>
            <span>{section ? section.toLocaleUpperCase("id-ID") : "LAPORAN LOKASI"}</span>
            <h2>{location.name}</h2>
            <p>{location.code} · {location.city} · {location.timezone}</p>
          </div>
          <div className={styles.headingActions}>
            <span className={styles.state} data-active={location.is_active}>{location.is_active ? "AKTIF" : "BELUM SIAP"}</span>
          </div>
        </div>
      </section>

      {section === "Rekonsiliasi" ? <MasterCashReviews locationId={location.id} selectedDate={reviewDate} showAll={() => setReviewDate(undefined)} onReceipts={(date) => openSection("Struk", date)} /> : section === "Struk" ? <SalesView locationId={location.id} initialHistoryOpen initialReceiptDate={receiptDate} /> : section ? (
        <OperatorOperations key={section} view={section} locationId={location.id} />
      ) : <>
      <MasterSales locationId={location.id} demo={location.code==="DEMO-001"} />
      <h3 className={styles.opsTitle}>Operasional saat ini</h3>
      <nav className={styles.cartActions} aria-label="Operasional gerobak">
        {onOpenAccounts ? <button type="button" onClick={onOpenAccounts}>Kelola operator</button> : null}
        {(["Struk", "Rekonsiliasi", "Stok", "Produksi", "Tutup Hari"] as const).map((area) => (
          <button type="button" key={area} onClick={() => openSection(area)}>{area === "Struk" ? "Laporan & struk" : area}</button>
        ))}
      </nav>
      {actionMessage ? <div className={styles.notice} role="status">{actionMessage}</div> : null}

      {error ? (
        <div className={styles.error} role="alert">
          <span>{error}</span>
          <button data-ui="compact" type="button" onClick={() => void load()}>Coba lagi</button>
        </div>
      ) : null}

      <section className={styles.metrics} aria-busy={loading}>
        <article>
          <span>QRIS</span>
          <strong>{available ? qrisSummary : "—"}</strong>
          <small>{available ? qrisDetail : ""}</small>
        </article>
        <article>
          <span>SIAP DIJUAL</span>
          <strong>{available ? `${number.format(sellable)} gelas` : "—"}</strong>
          <small>{available ? `${batch.count} batch · ${batch.portions} porsi minuman · ${packaging("CUP-12OZ")} cup · ${packaging("LID-12OZ")} tutup` : ""}</small>
        </article>
        <article>
          <span>STOK PERLU DIPERIKSA</span>
          <strong>{available ? lowStock.length : "—"}</strong>
          <small>{available ? `${inventory.length} item stok tercatat` : ""}</small>
        </article>
      </section>

      <section className={styles.statusGrid}>
        <article className={styles.panel}>
          <h3>Status operasional</h3>
          <dl>
            <div><dt>Kasir</dt><dd>{location.is_active ? "Aktif" : "Nonaktif"}</dd></div>
            <div><dt>QRIS</dt><dd>{available ? qrisLabel : "—"}</dd></div>
            <div><dt>Tutup hari terakhir</dt><dd>{available ? closeLabel : "—"}</dd></div>
          </dl>
        </article>
        <article className={styles.panel}>
          <h3>Rekonsiliasi terakhir</h3>
          {!available ? <p className={styles.empty}>{error ? "Rekonsiliasi belum tersedia." : "Memuat rekonsiliasi…"}</p> : reconciliation ? (
            <dl>
              <div><dt>Tanggal</dt><dd>{reconciliation.business_date}</dd></div>
              <div><dt>Kas sistem</dt><dd>{money.format(reconciliation.expected_cash)}</dd></div>
              <div><dt>QRIS sistem</dt><dd>{money.format(reconciliation.expected_qris)}</dd></div>
              <div><dt>Selisih tunai</dt><dd>{reconciliation.cash_variance == null ? "—" : money.format(reconciliation.cash_variance)}</dd></div>
              <div><dt>Selisih QRIS</dt><dd>{reconciliation.qris_variance == null ? "—" : money.format(reconciliation.qris_variance)}</dd></div>
            </dl>
          ) : (
            <p className={styles.empty}>Lokasi ini belum pernah ditutup.</p>
          )}
          <button className={styles.historyLink} type="button" onClick={() => openSection("Rekonsiliasi")}>Riwayat stok minuman &amp; kas →</button>
        </article>
      </section>

      {lowStock.length ? (
        <section className={styles.panel}>
          <h3>Stok perlu diperiksa</h3>
          <div className={styles.stockList}>
            {lowStock.slice(0, 8).map((row, index) => (
              <div key={`${row.item_id}-${index}`}>
                <span>{row.name}</span>
                <strong>{number.format(row.quantity)} {row.unit}</strong>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <details className={styles.advanced}>
        <summary>Pengaturan waktu pengiriman</summary>
        <section className={styles.panel}>
        <h3>Waktu pengiriman bahan</h3>
        <p className={styles.supporting}>Atur waktu pengiriman untuk lokasi ini. Nilainya dapat berbeda dari lokasi lain.</p>
        {inventory.length ? (
          <div className={styles.leadList}>
            {inventory.map((row) => (
              <div key={row.item_id}>
                <span>{row.name}</span>
                <label>
                  <input
                    type="number"
                    min="0"
                    max="120"
                    value={leadDrafts[row.item_id] ?? row.lead_days}
                    onChange={(event) => setLeadDrafts((current) => ({
                      ...current,
                      [row.item_id]: Number(event.target.value),
                    }))}
                    aria-label={`Lead time ${row.name}`}
                  />
                  hari
                </label>
                <button data-ui="compact"
                  type="button"
                  disabled={savingLead === row.item_id}
                  onClick={() => void saveLeadTime(row.item_id)}
                >
                  {savingLead === row.item_id ? "Menyimpan…" : "Simpan"}
                </button>
              </div>
            ))}
          </div>
        ) : <p className={styles.empty}>Tambahkan item stok untuk mengatur lead time.</p>}
      </section>

      </details>

      <details className={styles.advanced}>
        <summary>Pengaturan lanjutan</summary>
        <section className={styles.dangerZone}>
          <div>
            <span>PENGELOLAAN CART</span>
            <h3>Hapus dari lokasi aktif</h3>
            <p>
              Akses operator dihentikan. Data historis tetap tersedia untuk
              laporan dan audit.
            </p>
          </div>
          <button data-ui="danger" type="button" disabled={archiving} onClick={() => void archiveLocation()}>
            {archiving ? "Menghapus…" : "Hapus cart"}
          </button>
        </section>
      </details>
      </>}
    </div>
  );
}

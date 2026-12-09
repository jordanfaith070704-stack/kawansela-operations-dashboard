"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { SalesView } from "./sales-view";
import { OperatorBusinessReport } from "./operator-business-report";
import styles from "./master-reports.module.css";

type AuditRow = {
  id: string;
  action: string;
  entity_type: string;
  created_at: string;
  location_id: string | null;
  locations: { code: string; timezone: string } | null;
  payment_reason: string | null;
  previous_method: string | null;
  payment_method: string | null;
};

export function MasterReports({ onOpenCart, onOpenBusiness }: { onOpenCart: (locationId: string) => void; onOpenBusiness: () => void }) {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const { data, error: queryError } = await createClient()
        .from("audit_logs")
        .select("id,action,entity_type,created_at,location_id,locations(code,timezone),payment_reason:after_data->>reason,previous_method:after_data->>previous_method,payment_method:after_data->>payment_method")
        .order("created_at", { ascending: false })
        .limit(50).abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (queryError) throw queryError;
      setRows((data ?? []) as unknown as AuditRow[]);
      setError("");
    } catch {
      if (!controller.signal.aborted) setError("Riwayat perubahan tidak dapat dimuat.");
    } finally {
      if (request.current === controller) { request.current = null; setLoading(false); }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      request.current?.abort();
      request.current = null;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, open]);

  return (
    <div className={styles.wrap}>
      <button type="button" className={styles.sheetLink} onClick={onOpenBusiness}>
        <span><strong>Edukasi usaha</strong><small>Saran per lokasi dan spreadsheet penjualan.</small></span>
        <span aria-hidden="true">→</span>
      </button>
      <SalesView locationId={null} master onOpenCart={onOpenCart} />

      <details className={styles.auditDetails} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary><span>Audit operasional</span><strong>Lihat aktivitas terbaru →</strong></summary>
      <section className={styles.audit}>
        <div className={styles.heading}>
          <div>
            <span>AUDIT OPERASIONAL</span>
            <h2>Perubahan terakhir</h2>
            <p>Aktivitas penting dari seluruh lokasi.</p>
          </div>
          <button type="button" onClick={() => void load()} disabled={loading}>
            {loading ? "Memuat…" : "Muat ulang"}
          </button>
        </div>
        {error ? (
          <div className={styles.error} role="alert">
            {error}{" "}
            <button type="button" onClick={() => void load()}>
              Coba lagi
            </button>
          </div>
        ) : null}
        {!error && !loading && rows.length === 0 ? (
          <div className={styles.empty}>Belum ada perubahan operasional.</div>
        ) : null}
        {!error && rows.length > 0 ? (
          <div className={styles.list}>
            {rows.map((row) => (
              <div className={styles.row} key={row.id}>
                <div>
                  <strong>
                    {row.action === "CORRECT_PAYMENT" ? "Koreksi pembayaran struk" : `${labelAction(row.action)} · ${labelEntity(row.entity_type)}`}
                  </strong>
                  <small>{row.locations?.code ?? "Master"}</small>
                  {row.action === "CORRECT_PAYMENT" && row.previous_method && row.payment_method && (
                    <p className={styles.correction}>{row.previous_method === "cash" ? "Tunai" : "QRIS"} → {row.payment_method === "cash" ? "Tunai" : "QRIS"}{row.payment_reason ? ` · ${row.payment_reason}` : ""}</p>
                  )}
                </div>
                <time dateTime={row.created_at}>
                  {new Date(row.created_at).toLocaleString("id-ID", { timeZone: row.locations?.timezone ?? "Asia/Jakarta", dateStyle: "short", timeStyle: "short" })}
                </time>
              </div>
            ))}
          </div>
        ) : null}
      </section>
      </details>
    </div>
  );
}

function labelAction(action: string) {
  if (action === "INSERT") return "Dibuat";
  if (action === "CREATE_OPERATOR") return "Akun operator dibuat";
  if (action === "INVITE_OPERATOR") return "Undangan operator dibuat";
  if (action === "operator_access_suspended") return "Akses operator dinonaktifkan";
  if (action === "operator_access_restored") return "Akses operator diaktifkan kembali";
  if (action === "UPDATE") return "Diubah";
  if (action === "DELETE") return "Dihapus";
  return action.replaceAll("_", " ");
}

function labelEntity(entity: string) {
  const labels: Record<string, string> = {
    production_batches: "batch produksi",
    inventory_movements: "pergerakan stok",
    sales: "penjualan",
    recipe_versions: "versi resep",
    stock_counts: "stok opname",
    daily_reconciliations: "tutup hari",
    locations: "lokasi",
    memberships: "akses gerobak",
    pos_connections: "koneksi POS",
    payment_profiles: "profil pembayaran",
  };
  return labels[entity] ?? entity.replaceAll("_", " ");
}

type BusinessLocation = { id: string; code: string; name: string };

export function MasterBusinessReport() {
  const [locations, setLocations] = useState<BusinessLocation[]>([]);
  const [selected, setSelected] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState("loading");
    async function load() {
      try {
        const { data, error } = await createClient().from("locations")
          .select("id,code,name").eq("is_active", true).is("archived_at", null)
          .order("name").abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error) throw error;
        const active: BusinessLocation[] = data ?? [];
        setLocations(active);
        setSelected(active.length === 1 ? active[0].id : "");
        setState("ready");
      } catch {
        if (!controller.signal.aborted) setState("error");
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  return (
    <section className={styles.wrap}>
      <a className={styles.sheetLink}
        href="https://docs.google.com/spreadsheets/d/1RVWjgQBtap4ZEYDLmMK4uTUmoHHSLoJwASODdH8Ux7Q/edit#gid=1011395627"
        target="_blank" rel="noopener noreferrer">
        <span><strong>Spreadsheet penjualan</strong><small>Analisis penjualan per lokasi dan menu di Google Sheets.</small></span>
        <span aria-hidden="true">↗</span>
      </a>
      <div className={styles.locationFilter}>
        {state === "loading" && <p role="status">Memuat lokasi…</p>}
        {state === "error" && <p role="alert">Lokasi belum bisa dimuat. <button type="button" onClick={() => setAttempt(n => n + 1)}>Coba lagi</button></p>}
        {state === "ready" && (locations.length ? <label>Lihat usaha per lokasi
          <select value={selected} onChange={event => setSelected(event.target.value)}>
            <option value="">Pilih lokasi</option>
            {locations.map(location => <option key={location.id} value={location.id}>{location.name} · {location.code}</option>)}
          </select>
        </label> : <p>Belum ada lokasi aktif.</p>)}
      </div>
      {selected && <OperatorBusinessReport key={selected} locationId={selected} showSalesExport={false} />}
    </section>
  );
}

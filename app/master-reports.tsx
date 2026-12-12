"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { SalesView } from "./sales-view";
import type { CoachTool } from "./coach-tools";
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

export function MasterReports({ onOpenCart }: { onOpenCart: (locationId: string) => void }) {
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
          <button data-ui="compact" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? "Memuat…" : "Muat ulang"}
          </button>
        </div>
        {error ? (
          <div className={styles.error} role="alert">
            {error}{" "}
            <button data-ui="compact" type="button" onClick={() => void load()}>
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

const sheetUrl = "https://docs.google.com/spreadsheets/d/1RVWjgQBtap4ZEYDLmMK4uTUmoHHSLoJwASODdH8Ux7Q/edit#gid=1011395627";

export function MasterBusinessReport({ tool, onOpenTool }: { tool?: CoachTool; onOpenTool: (tool: CoachTool) => void }) {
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
        setSelected((active.find(location => location.code !== "DEMO-001") ?? active[0])?.id ?? "");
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
      {!selected && state !== "loading" && <a className={styles.sheetLink}
        href={sheetUrl}
        target="_blank" rel="noopener noreferrer">
        <span><strong>Spreadsheet penjualan</strong><small>Analisis penjualan per lokasi dan menu di Google Sheets.</small></span>
        <ExternalLink aria-hidden="true" size={18} />
      </a>}
      <div className={styles.locationFilter}>
        {state === "loading" && <p role="status">Memuat lokasi…</p>}
        {state === "error" && <p role="alert">Lokasi belum bisa dimuat. <button data-ui="compact" type="button" onClick={() => setAttempt(n => n + 1)}>Coba lagi</button></p>}
        {state === "ready" && (locations.length ? <label>Lihat usaha per lokasi
          <select value={selected} onChange={event => setSelected(event.target.value)}>
            {locations.map(location => <option key={location.id} value={location.id}>{location.name} · {location.code}</option>)}
          </select>
        </label> : <p>Belum ada lokasi aktif.</p>)}
      </div>
      {selected && <OperatorBusinessReport key={selected} locationId={selected} tool={tool} onOpenTool={onOpenTool} sheetUrl={sheetUrl} />}
    </section>
  );
}

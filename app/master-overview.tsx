"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./operator-home.module.css";

import overview from "./master-overview.module.css";

type Location = {
  id: string;
  code: string;
  name: string;
  city: string;
  is_active: boolean;
};
type SalesRollup = { cups: number; revenue: number };
const rupiah = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export function MasterOverview({ onOpenAccounts, onOpenInventory }: {
  onOpenAccounts: () => void;
  onOpenInventory: () => void;
}) {
  const [ready, setReady] = useState(false);
  const [sales, setSales] = useState({ cups: 0, revenue: 0 });
  const [locations, setLocations] = useState<Location[]>([]);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    try {
      const db = createClient();
      const [salesResult, locationsResult] = await Promise.all([
        db.rpc("get_sales_rollup", { p_location_id: null, p_period: "day" }).abortSignal(controller.signal),
        db
          .from("locations")
          .select("id,code,name,city,is_active")
          .is("archived_at", null)
          .order("code").abortSignal(controller.signal),
      ]);
      if (controller.signal.aborted) return;
      if (salesResult.error || locationsResult.error) throw salesResult.error ?? locationsResult.error;
      const saleRows = (salesResult.data ?? []) as SalesRollup[];
      const locationRows = locationsResult.data;
      setSales(
        saleRows.reduce(
          (total, sale) => ({
            cups: total.cups + Number(sale.cups),
            revenue: total.revenue + Number(sale.revenue),
          }),
          { cups: 0, revenue: 0 },
        ),
      );
      setLocations(locationRows ?? []);
      setReady(true);
    } catch {
      if (!controller.signal.aborted) {
        setError("Ringkasan jaringan belum bisa diperbarui.");
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, []);
  useEffect(() => {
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
  }, [load]);
  const active = locations.filter((location) => location.is_active).length;
  return (
    <div className={styles.wrap}>
      <nav className={overview.shortcuts} aria-label="Pintasan Master">
        <button type="button" onClick={onOpenAccounts}>Kelola akun <span aria-hidden="true">→</span></button>
        <button type="button" onClick={onOpenInventory}>Bahan &amp; kemasan <span aria-hidden="true">→</span></button>
      </nav>
      {error ? (
        <section className={styles.error} role="alert">
          <span>{error}{ready ? " Menampilkan data terakhir." : ""}</span>
          <button
            className={styles.retry}
            type="button"
            onClick={() => void load()}
          >
            Coba lagi
          </button>
        </section>
      ) : null}
      <section className={styles.numbers}>
        <article className={styles.number}>
          <span>OMZET JARINGAN HARI INI</span>
          <strong>{ready ? rupiah.format(sales.revenue) : "—"}</strong>
        </article>
        <article className={styles.number}>
          <span>GELAS TERJUAL HARI INI</span>
          <strong>{ready ? sales.cups : "—"}</strong>
        </article>
        <article className={styles.number}>
          <span>LOKASI AKTIF</span>
          <strong>{ready ? active : "—"}</strong>
          <small>
            {ready ? `${locations.length} lokasi terdaftar` : null}
          </small>
        </article>
      </section>
      <section className={styles.grid}>
        <article className={styles.panel}>
          <div className={styles.panelHead}>
            <div>
              <h3>Status lokasi</h3>
            </div>
          </div>
          {!ready ? (
            <div className={styles.empty}>{error ? "Ringkasan lokasi belum tersedia." : "Memuat lokasi…"}</div>
          ) : locations.length ? (
            locations.map((location) => (
              <div className={styles.row} key={location.id}>
                <div>
                  <strong>{location.code} · {location.name}</strong>
                  <small>{location.city}</small>
                </div>
                <span className={styles.state}>{location.is_active ? "AKTIF" : "NONAKTIF"}</span>
              </div>
            ))
          ) : (
            <div className={styles.empty}>
              Belum ada lokasi. Tambahkan dari halaman Lokasi.
            </div>
          )}
        </article>
      </section>
    </div>
  );
}

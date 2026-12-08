"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./operator-home.module.css";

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

export function MasterOverview() {
  const [ready, setReady] = useState(false);
  const [sales, setSales] = useState({ cups: 0, revenue: 0 });
  const [locations, setLocations] = useState<Location[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async (initial = false) => {
      if (initial) setReady(false);
      setError("");
      const db = createClient();
      const [salesResult, locationsResult] = await Promise.all([
        db.rpc("get_sales_rollup", { p_location_id: null, p_period: "day" }),
        db
          .from("locations")
          .select("id,code,name,city,is_active")
          .is("archived_at", null)
          .order("code"),
      ]);
      if (salesResult.error || locationsResult.error) {
        setError("Ringkasan jaringan tidak dapat dimuat. Periksa koneksi lalu coba lagi.");
        setReady(true);
        return;
      }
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
  }, []);
  useEffect(() => {
    void load(true);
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
  }, [load]);
  const active = locations.filter((location) => location.is_active).length;
  return (
    <div className={styles.wrap}>
      {error ? (
        <section className={styles.error} role="alert">
          <span>{error}</span>
          <button
            className={styles.retry}
            type="button"
            onClick={() => window.location.reload()}
          >
            Coba lagi
          </button>
        </section>
      ) : null}
      <section className={styles.numbers}>
        <article className={styles.number}>
          <span>OMZET JARINGAN HARI INI</span>
          <strong>{ready ? rupiah.format(sales.revenue) : "—"}</strong>
          <small>Transaksi valid</small>
        </article>
        <article className={styles.number}>
          <span>CUP HARI INI</span>
          <strong>{ready ? sales.cups : "—"}</strong>
          <small>Penjualan yang diproses</small>
        </article>
        <article className={styles.number}>
          <span>LOKASI AKTIF</span>
          <strong>{ready ? active : "—"}</strong>
          <small>
            {ready ? `${locations.length} lokasi terdaftar` : "Memuat lokasi"}
          </small>
        </article>
      </section>
      <section className={styles.grid}>
        <article className={styles.panel}>
          <div className={styles.panelHead}>
            <div>
              <h3>Status lokasi</h3>
              <p>Status kasir di setiap lokasi.</p>
            </div>
          </div>
          {!ready ? (
            <div className={styles.empty}>Memuat lokasi…</div>
          ) : error ? (
            <div className={styles.empty}>Ringkasan lokasi belum tersedia.</div>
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

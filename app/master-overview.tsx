"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { MasterCartSection } from "./location-detail";
import styles from "./master-overview.module.css";

type Cart = {
  location_id: string;
  code: string;
  name: string;
  city: string;
  sold_cups: number;
  revenue: number;
  drink_portions: number;
  cups_available: number;
  lids_available: number;
  close_date: string | null;
  cash_variance: number | null;
  qris_variance: number | null;
  close_invalidated: boolean;
};

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const count = new Intl.NumberFormat("id-ID");
const dateLabel = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function needsCashReview(cart: Cart) {
  return cart.close_invalidated || Number(cart.cash_variance) !== 0 || Number(cart.qris_variance) !== 0;
}
function available(cart: Cart) {
  return Math.min(Number(cart.drink_portions), Number(cart.cups_available), Number(cart.lids_available));
}
function packagingLimitsSales(cart: Cart) {
  return available(cart) < Number(cart.drink_portions);
}
function needsAttention(cart: Cart) {
  return needsCashReview(cart) || !available(cart) || packagingLimitsSales(cart);
}

export function MasterOverview({ onOpenAccounts, onAddAccount, onOpenInventory, onOpenCart, onOpenLocations }: {
  onOpenAccounts: () => void;
  onAddAccount: () => void;
  onOpenInventory: () => void;
  onOpenCart: (id: string, section?: MasterCartSection, closeDate?: string) => void;
  onOpenLocations: () => void;
}) {
  const [carts, setCarts] = useState<Cart[] | null>(null);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    try {
      const { data, error: failure } = await createClient().rpc("get_master_cart_overview").abortSignal(controller.signal);
      if (controller.signal.aborted) return;
      if (failure || !Array.isArray(data)) throw new Error("overview unavailable");
      setCarts(data as Cart[]);
      setError(false);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, []);
  useEffect(() => {
    const visible = () => { if (document.visibilityState === "visible") void load(); };
    void load();
    const timer = window.setInterval(visible, 30_000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      request.current?.abort();
      request.current = null;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [load]);

  const ordered = (carts ?? []).slice().sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.code.localeCompare(b.code));
  const flagged = ordered.filter(needsAttention).length;
  const total = ordered.reduce((sum, cart) => ({
    revenue: sum.revenue + Number(cart.revenue), cups: sum.cups + Number(cart.sold_cups),
  }), { revenue: 0, cups: 0 });
  return (
    <div className={styles.wrap}>
      {error && <div className={styles.error} role="alert">
        <span>Ringkasan belum bisa diperbarui.{carts ? " Angka di bawah memakai data terakhir." : ""}</span>
        <button type="button" onClick={() => void load()}>Coba lagi</button>
      </div>}
      <section aria-label="Penjualan bruto hari ini di gerobak aktif" className={styles.summary}>
        <div><span>Omzet bruto hari ini</span><strong>{carts ? rupiah.format(total.revenue) : "—"}</strong></div>
        <div><span>Gelas terjual</span><strong>{carts ? count.format(total.cups) : "—"}</strong></div>
        <div><span>Gerobak aktif</span><strong>{carts ? count.format(carts.length) : "—"}</strong></div>
      </section>
      <nav className={styles.shortcuts} aria-label="Pintasan Master">
        <button type="button" className={styles.addOperator} onClick={onAddAccount}>Tambah operator <span aria-hidden="true">+</span></button>
        <button type="button" onClick={onOpenAccounts}>Kelola akun <span aria-hidden="true">→</span></button>
        <button type="button" onClick={onOpenInventory}>Bahan &amp; kemasan <span aria-hidden="true">→</span></button>
      </nav>
      <section aria-labelledby="master-carts-heading">
        <div className={styles.heading}><h2 id="master-carts-heading">Gerobak hari ini</h2>
          {flagged > 0 && <span>{flagged} perlu dicek</span>}
        </div>
        {carts === null ? <p className={styles.empty}>{error ? "Data gerobak belum tersedia." : "Memuat gerobak…"}</p>
          : !carts.length ? <div className={styles.empty}>Belum ada gerobak aktif. <button type="button" onClick={onOpenLocations}>Kelola lokasi</button></div>
          : <div className={styles.cartGrid}>{ordered.map((cart) => (
          <article className={styles.cart} key={cart.location_id}>
            <header>
              <div><h3>{cart.name}</h3><small>{cart.code} · {cart.city}</small></div>
              <button className={styles.detail} type="button" aria-label={`Lihat detail ${cart.name}`} onClick={() => onOpenCart(cart.location_id)}>Detail <span aria-hidden="true">→</span></button>
            </header>
            <dl className={styles.figures}>
              <div><dt>Terjual hari ini</dt><dd>{count.format(cart.sold_cups)} gelas</dd><small>{rupiah.format(cart.revenue)}</small></div>
              <div><dt>Siap dijual</dt><dd>{count.format(available(cart))} gelas</dd><small>{count.format(cart.drink_portions)} porsi minuman</small></div>
            </dl>
            {packagingLimitsSales(cart) ? <p className={styles.flag}>Kemasan tersisa {count.format(cart.cups_available)} cup dan {count.format(cart.lids_available)} tutup.</p>
              : !Number(cart.drink_portions) ? <p className={styles.flag}>Belum ada porsi minuman siap jual.</p> : null}
            {cart.close_date && needsCashReview(cart) && <div className={styles.flag}>
              <strong>Tutup {dateLabel.format(new Date(cart.close_date + "T00:00:00Z"))}</strong>
              {cart.close_invalidated ? <span>Perlu ditinjau ulang.</span> : <>
                {Number(cart.cash_variance) !== 0 && <span>Selisih tunai {rupiah.format(cart.cash_variance!)}</span>}
                {Number(cart.qris_variance) !== 0 && <span>Selisih QRIS {rupiah.format(cart.qris_variance!)}</span>}
              </>}
              <button className={styles.reviewLink} type="button" onClick={() => onOpenCart(cart.location_id, "Rekonsiliasi", cart.close_date ?? undefined)}>Lihat rekonsiliasi →</button>
            </div>}
            <footer>
              <button type="button" onClick={() => onOpenCart(cart.location_id, "Struk")}>Lihat struk</button>
              <button type="button" onClick={() => onOpenCart(cart.location_id, "Stok")}>Cek stok</button>
            </footer>
          </article>))}</div>}
      </section>
    </div>
  );
}

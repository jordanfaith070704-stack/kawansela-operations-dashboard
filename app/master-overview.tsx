"use client";

import { Boxes, ChevronRight, Plus, ReceiptText, Search, Users, ClipboardCheck } from "lucide-react";
import { MasterSales, useMasterFilters } from "./master-sales";
import { KawanCart } from "./kawan-art";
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
  drink_close_date: string | null;
  drink_discrepancies: number | null;
};

const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const count = new Intl.NumberFormat("id-ID");
const dateLabel = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function needsCashReview(cart: Cart) {
  return cart.close_invalidated || Number(cart.cash_variance) !== 0 || Number(cart.qris_variance) !== 0;
}
function needsDrinkReview(cart: Cart) {
  return Boolean(cart.drink_close_date) && Number(cart.drink_discrepancies) > 0;
}
function reviewDates(cart: Cart) {
  const dates = new Set<string>();
  if (cart.drink_close_date && needsDrinkReview(cart)) dates.add(cart.drink_close_date);
  if (cart.close_date && needsCashReview(cart)) dates.add(cart.close_date);
  return [...dates];
}
function available(cart: Cart) {
  return Math.min(Number(cart.drink_portions), Number(cart.cups_available), Number(cart.lids_available));
}
function packagingLimitsSales(cart: Cart) {
  return available(cart) < Number(cart.drink_portions);
}
function needsAttention(cart: Cart) {
  return needsDrinkReview(cart) || needsCashReview(cart) || !available(cart) || packagingLimitsSales(cart);
}

export function MasterOverview({ onOpenAccounts, onAddAccount, onOpenInventory, onOpenCart, onOpenLocations }: {
  onOpenAccounts: () => void;
  onAddAccount: () => void;
  onOpenInventory: () => void;
  onOpenCart: (id: string, section?: MasterCartSection, closeDate?: string) => void;
  onOpenLocations: () => void;
}) {
  const [carts, setCarts] = useState<Cart[] | null>(null);
  const [desktop,setDesktop] = useState(false);
  const {selected,setSelected} = useMasterFilters();
  useEffect(() => {
    const media = window.matchMedia("(min-width: 900px)");
    const update = () => setDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [search, setSearch] = useState("");
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => {
      if (request.current !== controller) return;
      request.current = null;
      controller.abort();
      setError(true);
    }, 12_000);
    try {
      const { data, error: failure } = await createClient().rpc("get_master_cart_reviews").abortSignal(controller.signal);
      if (request.current !== controller) return;
      if (failure || !Array.isArray(data)) throw new Error("overview unavailable");
      setCarts(data as Cart[]);
      setError(false);
    } catch {
      if (request.current === controller) setError(true);
    } finally {
      window.clearTimeout(timer);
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

  const scope = desktop && carts?.some(row=>row.location_id===selected) ? selected : "";
  const visible = (carts ?? []).filter(row=>!scope || row.location_id===scope);
  const business = visible.filter(row => row.code!=="DEMO-001");
  const ordered = (desktop && !scope ? business : visible).slice().sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.code.localeCompare(b.code));
  const flagged = ordered.filter(needsAttention).length;
  const query = search.trim().toLocaleLowerCase("id-ID");
  const showSearch = ordered.length >= 5 || Boolean(search) || flaggedOnly;
  const matching = ordered.filter(cart => (!flaggedOnly || needsAttention(cart)) &&
    (!query || [cart.code, cart.name, cart.city].some(value => value?.toLocaleLowerCase("id-ID").includes(query))));
  const total = business.reduce((sum, cart) => ({
    revenue: sum.revenue + Number(cart.revenue), cups: sum.cups + Number(cart.sold_cups),
  }), { revenue: 0, cups: 0 });
  return (
    <div className={styles.wrap}>
      {error && <div className={styles.error} role="alert">
        <span>Ringkasan belum bisa diperbarui.{carts ? " Angka di bawah memakai data terakhir." : ""}</span>
        <button data-ui="compact" type="button" onClick={() => void load()}>Coba lagi</button>
      </div>}
      {desktop ? (selected && !carts && !error ? <p role="status">Memuat lokasi…</p> : <MasterSales sites={carts??[]} selected={scope} onOpen={onOpenCart}
        onSelect={(key)=>{setSelected(key);setFlaggedOnly(false);setSearch("");window.scrollTo({top:0,behavior:"instant"});}}/>)
      : <section aria-label="Penjualan bruto hari ini di gerobak aktif" className={styles.summary}>
        <div className={styles.revenue}>
          <div><span>Omzet bruto hari ini</span><strong>{carts ? rupiah.format(total.revenue) : "—"}</strong></div>
          <KawanCart />
        </div>
        <div><span>Gelas terjual bruto</span><strong>{carts ? count.format(total.cups) : "—"}</strong></div>
        <div><span>Gerobak usaha</span><strong>{carts ? count.format(business.length) : "—"}</strong></div>
      </section>}
      <nav className={styles.shortcuts} aria-label="Pintasan Master">
        <button type="button" className={styles.addOperator} onClick={onAddAccount}><Plus size={21} aria-hidden="true" />Tambah operator</button>
        <button type="button" onClick={onOpenAccounts}><Users size={20} aria-hidden="true" />Kelola akun</button>
        <button type="button" onClick={onOpenInventory}><Boxes size={20} aria-hidden="true" />Bahan &amp; kemasan</button>
      </nav>
      <section aria-labelledby="master-carts-heading">
        <div className={styles.heading}><h2 id="master-carts-heading">Operasional hari ini</h2>
          {showSearch ? <button type="button" className={styles.filter} aria-pressed={flaggedOnly}
            onClick={() => setFlaggedOnly(value => !value)}>{flaggedOnly && "✓ "}{flagged} perlu dicek</button>
            : flagged > 0 && <span>{flagged} perlu dicek</span>}
        </div>
        {showSearch && <div className={styles.searchBar}><Search size={19} aria-hidden="true"/><input className={styles.search} type="search" aria-label="Cari gerobak" autoComplete="off"
          value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari nama, kota, atau kode" /></div>}
        {carts === null ? <p className={styles.empty}>{error ? "Data gerobak belum tersedia." : "Memuat gerobak…"}</p>
          : !ordered.length ? <div className={styles.empty}>Belum ada gerobak aktif. <button data-ui="compact" type="button" onClick={onOpenLocations}>Kelola lokasi</button></div>
          : !matching.length ? <div className={styles.empty} role="status">
              {flaggedOnly && !flagged ? "Tidak ada gerobak yang perlu dicek." : "Tidak ada gerobak yang cocok."}{" "}
              <button data-ui="compact" type="button" onClick={() => { setSearch(""); setFlaggedOnly(false); }}>Tampilkan semua</button>
            </div>
          : <div className={styles.cartGrid}>{matching.map((cart) => (
          <article className={styles.cart} key={cart.location_id}>
            <header>
              <div><h3>{cart.name}</h3><small>{cart.code} · {cart.city}</small></div>
              <button className={styles.detail} type="button" aria-label={`Lihat detail ${cart.name}`} onClick={() => onOpenCart(cart.location_id)}>Laporan <ChevronRight aria-hidden="true" size={16}/></button>
            </header>
            <dl className={styles.figures}>
              <div><dt>Terjual hari ini · bruto</dt><dd>{count.format(cart.sold_cups)} gelas</dd><small>{rupiah.format(cart.revenue)}</small></div>
              <div><dt>Siap dijual</dt><dd>{count.format(available(cart))} gelas</dd><small>{count.format(cart.drink_portions)} porsi minuman</small></div>
            </dl>
            {packagingLimitsSales(cart) ? <p className={styles.flag}>Kemasan tersisa {count.format(cart.cups_available)} cup dan {count.format(cart.lids_available)} tutup.</p>
              : !Number(cart.drink_portions) ? <p className={styles.flag}>Belum ada porsi minuman siap jual.</p> : null}
            {reviewDates(cart).map(date => <div key={date} className={styles.flag}>
              <strong>Penutupan {dateLabel.format(new Date(date + "T00:00:00Z"))}</strong>
              {date === cart.drink_close_date && needsDrinkReview(cart) &&
                <span>Selisih stok minuman pada {cart.drink_discrepancies} menu</span>}
              {date === cart.close_date && (cart.close_invalidated ? <span>Kas perlu ditinjau ulang.</span> : <>
                {Number(cart.cash_variance) !== 0 && <span>Selisih tunai {rupiah.format(cart.cash_variance!)}</span>}
                {Number(cart.qris_variance) !== 0 && <span>Selisih QRIS {rupiah.format(cart.qris_variance!)}</span>}
              </>)}
              <button className={styles.reviewLink} type="button" onClick={() => onOpenCart(cart.location_id, "Rekonsiliasi", date)}>Periksa tanggal ini →</button>
            </div>)}
            <footer>
              <button type="button" onClick={() => onOpenCart(cart.location_id, "Struk")}><ReceiptText aria-hidden="true" size={17}/>Struk</button>
              <button type="button" onClick={() => onOpenCart(cart.location_id, "Rekonsiliasi")}><ClipboardCheck aria-hidden="true" size={17}/>Rekonsiliasi</button>
              <button type="button" onClick={() => onOpenCart(cart.location_id, "Stok")}><Boxes aria-hidden="true" size={17}/>Cek stok</button>
            </footer>
          </article>))}</div>}
      </section>
    </div>
  );
}

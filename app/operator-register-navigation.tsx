"use client";

import {
  BookOpen, BookOpenCheck, ChefHat, ClipboardCheck, Clock3,
  LogOut, Package, ReceiptText, ScanLine, SlidersHorizontal, Tags,
} from "lucide-react";
import styles from "./operator-register-navigation.module.css";

const settingsItems = [
  { icon: Clock3, view: "Hari Ini", label: "Ringkasan hari ini" },
  { icon: Package, view: "Harga bahan baku", label: "Ubah harga bahan baku" },
  { icon: Tags, view: "Harga jual", label: "Ubah harga jual" },
  { icon: ChefHat, view: "Resep", label: "Resep minuman" },
  { icon: ClipboardCheck, view: "Tutup Hari", label: "Tutup hari" },
  { icon: Package, view: "Audit stok", label: "Audit stok mingguan" },
  { icon: BookOpenCheck, view: "Panduan operator", label: "Panduan operator" },
] as const;

const tabs = [
  { view: "Kasir", label: "Kasir", icon: ScanLine },
  { view: "Stok", label: "Stok", icon: Package },
  { view: "Penjualan", label: "Laporan", icon: ReceiptText },
  { view: "Coach", label: "Coach", icon: BookOpen },
  { view: "Pengaturan", label: "Pengaturan", icon: SlidersHorizontal },
] as const;

type RegisterDestination = (typeof tabs)[number]["view"] | (typeof settingsItems)[number]["view"];
type RegisterNavigate = (view: RegisterDestination) => void;

export function OperatorRegisterNavigation({
  active,
  parentTab,
  onNavigate,
}: {
  active: string;
  parentTab?: string;
  onNavigate: RegisterNavigate;
}) {
  const section = parentTab ?? active;
  return (
    <nav className={styles.bottomNav} aria-label="Navigasi operator">
      {tabs.map(({ view, label, icon: Icon }) => (
        <button key={view} type="button" aria-current={view === section ? (!parentTab && view === active ? "page" : "location") : undefined}
          onClick={() => onNavigate(view)}>
          <Icon aria-hidden="true" size={22} strokeWidth={2} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

export function OperatorRegisterSettings({
  locationName,
  onNavigate,
  onSignOut,
}: {
  locationName: string;
  onNavigate: RegisterNavigate;
  onSignOut?: () => void;
}) {
  return (
    <div className={styles.settings}>
      <nav aria-label="Menu pengaturan">
        <ul className={styles.list}>
          {settingsItems.map(({ view, label, icon: Icon }) => (
            <li key={view}>
              <button className={styles.item} type="button" onClick={() => onNavigate(view)}>
                <span className={styles.itemIcon}><Icon size={20} aria-hidden="true" /></span>
                <span>{label}</span>
                <span className={styles.chevron} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <dl className={styles.cartIdentity}>
        <dt>Lokasi</dt>
        <dd>{locationName}</dd>
      </dl>
      {onSignOut ? (
        <button className={styles.signOut} type="button" onClick={onSignOut}>
          <LogOut size={17} aria-hidden="true" />Keluar dari akun
        </button>
      ) : null}
    </div>
  );
}

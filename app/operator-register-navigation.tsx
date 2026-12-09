"use client";

import styles from "./operator-register-navigation.module.css";

const settingsItems = [
  { view: "Hari Ini", label: "Ringkasan hari ini" },
  { view: "Harga jual", label: "Ubah harga jual" },
  { view: "Resep", label: "Resep minuman" },
  { view: "Tutup Hari", label: "Tutup hari" },
  { view: "Audit stok", label: "Audit stok mingguan" },
  { view: "Panduan operator", label: "Panduan operator" },
] as const;

const tabs = [
  { view: "Kasir", label: "Kasir", icon: "M5 3h13v8H5z M4 13h14l3 5v3H3v-3z M8 17h3 M15 17h2" },
  { view: "Stok", label: "Stok", icon: "m3 7 9-4 9 4-9 4Z M3 7v10l9 4 9-4V7 M12 11v10" },
  { view: "Penjualan", label: "Laporan", icon: "M6 3h12v18l-3-2-3 2-3-2-3 2Z M9 7h6 M9 11h6 M9 15h3" },
  { view: "Coach", label: "Coach", icon: "M3 17V6l9-3 9 3v11l-9-3z M12 3v11 M5 20l7-3 7 3" },
  { view: "Pengaturan", label: "Pengaturan", icon: "M4 7h8m4 0h4M4 12h4m4 0h8M4 17h9m4 0h3M12 5v4m-4 1v4m5 1v4" },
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
      {tabs.map(({ view, label, icon }) => (
        <button key={view} type="button" aria-current={view === section ? (!parentTab && view === active ? "page" : "location") : undefined}
          onClick={() => onNavigate(view)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={icon} />
          </svg>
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
          {settingsItems.map(({ view, label }) => (
            <li key={view}>
              <button className={styles.item} type="button" onClick={() => onNavigate(view)}>
                <span>{label}</span>
                <span className={styles.chevron} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <dl className={styles.cartIdentity}>
        <dt>Gerobak</dt>
        <dd>{locationName}</dd>
      </dl>
      {onSignOut ? (
        <button className={styles.signOut} type="button" onClick={onSignOut}>
          Keluar dari akun
        </button>
      ) : null}
    </div>
  );
}

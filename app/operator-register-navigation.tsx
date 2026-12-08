"use client";

import styles from "./operator-register-navigation.module.css";

const settingsItems = [
  { view: "Hari Ini", label: "Ringkasan hari ini" },
  { view: "Stok", label: "Stok minuman, bahan & kemasan" },
  { view: "Penjualan", label: "Laporan penjualan" },
  { view: "Resep", label: "Resep minuman" },
  { view: "Tutup Hari", label: "Tutup hari" },
] as const;

type RegisterDestination = "Kasir" | "Pengaturan" | (typeof settingsItems)[number]["view"];
type RegisterNavigate = (view: RegisterDestination) => void;

export function OperatorRegisterNavigation({
  active,
  onNavigate,
}: {
  active: string;
  onNavigate: RegisterNavigate;
}) {
  const inRegister = active === "Kasir";
  return (
    <nav aria-label="Navigasi operator">
      <button
        className={styles.headerAction}
        type="button"
        onClick={() => onNavigate(inRegister ? "Pengaturan" : "Kasir")}
      >
        {inRegister ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M5 7h7m4 0h3M5 12h3m4 0h7M5 17h8m4 0h2M12 5v4m-4 1v4m5 1v4" />
          </svg>
        ) : <span aria-hidden="true">←</span>}
        {inRegister ? "Pengaturan" : "Kembali ke kasir"}
      </button>
    </nav>
  );
}

export function OperatorRegisterSettings({
  onNavigate,
  onSignOut,
}: {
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
      {onSignOut ? (
        <button className={styles.signOut} type="button" onClick={onSignOut}>
          Keluar dari akun
        </button>
      ) : null}
    </div>
  );
}

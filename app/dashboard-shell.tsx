"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { LocationWizard } from "./location-wizard";
import { OperatorMenuPrices } from "./operator-menu-prices";
import { OperatorHome } from "./operator-home";
import { OperatorRegisterNavigation, OperatorRegisterSettings } from "./operator-register-navigation";
import { OperatorRegisterScreen } from "./operator-register-screen";
import { MasterOverview } from "./master-overview";
import { SalesView } from "./sales-view";
import { OperatorOperations } from "./operator-operations";
import { MasterCatalog } from "./master-catalog";
import { MasterReports } from "./master-reports";
import { AccountSettings } from "./account-settings";
import styles from "./shell-v10.module.css";

type Props = {
  master: boolean;
  operatorId?: string;
  locationTimeZone?: string;
  locationId: string | null;
  locationName: string;
  locationMeta: string;
};
type Section = {
  kicker: string;
  title: string;
  description: string;
  metrics: [string, string, string][];
};
const masterNav = [
  "Ringkasan",
  "Lokasi",
  "Resep Master",
  "Laporan & Audit",
  "Pengaturan Akun",
];
const master: Record<string, Section> = {
  Ringkasan: {
    kicker: "RINGKASAN JARINGAN",
    title: "Pantau lokasi dan pengecualian.",
    description: "Lihat status lokasi, stok, dan hal yang perlu ditindaklanjuti.",
    metrics: [
      ["Lokasi aktif", "Memuat data", "Data lokasi dari database"],
      ["Rekonsiliasi hari ini", "Memuat data", "Setelah operasional dimulai"],
    ],
  },
  Lokasi: {
    kicker: "PENGATURAN LOKASI",
    title: "Kelola lokasi dan akses operator.",
    description: "Tambahkan gerobak dan atur akses operator di setiap lokasi.",
    metrics: [],
  },
  "Resep Master": {
    kicker: "STANDAR RESEP",
    title: "Versi resep dan riwayat batch.",
    description:
      "Versi yang diterbitkan berlaku untuk produksi berikutnya. Batch dan COGS sebelumnya tidak berubah.",
    metrics: [
      ["Resep aktif", "Belum ada resep", "Tambahkan produk dan versi pertama"],
      ["Versi draf", "Belum ada draf", "Hanya Master yang dapat menerbitkan"],
      ["Riwayat", "Belum ada perubahan", "Setiap penerbitan diaudit"],
    ],
  },
  "Laporan & Audit": {
    kicker: "LAPORAN & AUDIT",
    title: "Laporan yang dapat ditelusuri.",
    description:
      "Tinjau penjualan, FIFO, waste, stok opname, QRIS, dan perubahan penting untuk setiap lokasi.",
    metrics: [
      ["Aktivitas", "Belum ada data", "Tindakan penting dicatat"],
      ["Margin", "Belum ada data", "Dari penjualan dan COGS"],
      ["Ekspor", "Belum ada data", "Tersedia setelah transaksi masuk"],
    ],
  },
  "Pengaturan Akun": {
    kicker: "PENGATURAN AKUN",
    title: "Kelola akses dengan aman.",
    description:
      "Ubah password Master, buat akun operator, dan pulihkan akses tanpa membuka konfigurasi backend.",
    metrics: [],
  },
};

export function DashboardShell({
  master: isMaster,
  operatorId,
  locationTimeZone,
  locationId,
  locationName,
  locationMeta,
}: Props) {
  const router = useRouter();
  const [active, setActive] = useState(isMaster ? masterNav[0] : "Kasir");
  const [selectedMasterLocationId, setSelectedMasterLocationId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousActive = useRef(active);
  const current = master[active];
  const pageTitle = !isMaster && active === "Penjualan" ? "Laporan penjualan" : active;
  const navigate = useCallback((view: string) => {
    setActive(view);
    window.scrollTo({ top: 0, behavior: "instant" });
  }, []);
  useEffect(() => {
    document.title = `${pageTitle} · Kawansela Operations`;
    if (previousActive.current !== active) headingRef.current?.focus({ preventScroll: true });
    previousActive.current = active;
  }, [active, pageTitle]);

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  return (
    <div className={`${styles.app} ${!isMaster ? styles.operatorShell : ""}`}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span aria-label="Kawansela">kawansela<span className={styles.brandDot}>.</span></span>
          {!isMaster ? <span className={styles.operatorLocation}>{locationName}</span> : null}
        </div>
        {isMaster && <nav className={styles.nav} aria-label="Navigasi utama">
          {masterNav.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === active}
              className={`${styles.navButton} ${item === active ? styles.navButtonActive : ""}`}
              onClick={() => navigate(item)}
            >
              {item}
            </button>
          ))}
        </nav>}
        {isMaster || !locationId ? (
          <div className={styles.account}>
            {isMaster ? locationName : null}
            <button className={styles.accountButton} type="button" onClick={signOut}>Keluar</button>
          </div>
        ) : null}
      </header>
      {isMaster ? (
        <div className={styles.context} aria-label="Konteks halaman">
          <span className="active">{current.kicker}</span>
          <span>{locationMeta}</span>
        </div>
      ) : null}
      {isMaster && <nav className={styles.mobileNav} aria-label="Navigasi seluler">
        {masterNav.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={item === active}
            className={item === active ? "active" : ""}
            onClick={() => navigate(item)}
          >
            {item}
          </button>
        ))}
      </nav>}
      <main className={styles.main}>
        <div className={styles.pageBar}>
          <div>
            {isMaster && <div className={styles.kicker}>KAWANSELA MASTER</div>}
            <h1 ref={headingRef} tabIndex={-1} className={styles.title}>{pageTitle}</h1>
          </div>
        </div>
        {!isMaster && locationId ? (
          <div hidden={active !== "Kasir"}>
            <OperatorRegisterScreen locationId={locationId} operatorId={operatorId} timeZone={locationTimeZone} active={active === "Kasir"} />
          </div>
        ) : null}
        {isMaster && active === "Ringkasan" ? (
          <MasterOverview />
        ) : isMaster && active === "Resep Master" ? (
          <MasterCatalog initialTab="recipes" />
        ) : isMaster && active === "Laporan & Audit" ? (
          <MasterReports onOpenCart={(selectedLocationId) => {
            setSelectedMasterLocationId(selectedLocationId);
            setActive("Lokasi");
          }} />
        ) : isMaster && active === "Pengaturan Akun" ? (
          <AccountSettings />
        ) : !isMaster && !locationId ? (
          <section className={styles.empty}>
            Hubungi Kawansela Master untuk mengatur lokasi akun ini.
          </section>
        ) : !isMaster && active === "Kasir" ? null : !isMaster && active === "Pengaturan" ? (
          <OperatorRegisterSettings onNavigate={navigate} onSignOut={signOut} />
        ) : !isMaster && active === "Harga jual" && locationId ? (
          <OperatorMenuPrices locationId={locationId} />
        ) : !isMaster && active === "Hari Ini" && locationId ? (
          <OperatorHome locationId={locationId} onNavigate={navigate} />
        ) : !isMaster && active === "Penjualan" && locationId ? (
          <SalesView locationId={locationId} />
        ) : !isMaster &&
          locationId &&
          ["Produksi", "Stok", "Resep", "Tutup Hari"].includes(active) ? (
          <OperatorOperations
            view={active as "Produksi" | "Stok" | "Resep" | "Tutup Hari"}
            locationId={locationId}
            onNavigate={navigate}
          />
        ) : (
          <>
            <section className={styles.lead}>
              <div className={styles.kicker}>{current.kicker}</div>
              <h2>{current.title}</h2>
              <p>{current.description}</p>
            </section>
            {isMaster && active === "Lokasi" ? (
              <LocationWizard initialLocationId={selectedMasterLocationId} />
            ) : (
              <>
                {current.metrics.length ? (
                  <section className={styles.grid}>
                    {current.metrics.map(([label, value, note]) => (
                      <article className={styles.panel} key={label}>
                        <div className={styles.panelLabel}>{label}</div>
                        <div className={styles.panelValue}>{value}</div>
                        <div className={styles.panelNote}>{note}</div>
                      </article>
                    ))}
                  </section>
                ) : null}
                <section className={styles.empty}>
                  Belum ada data operasional untuk halaman ini. Data akan muncul
                  setelah lokasi, standar, atau integrasi yang relevan
                  dikonfigurasi.
                </section>
              </>
            )}
          </>
        )}
      </main>
      {!isMaster && locationId ? <OperatorRegisterNavigation active={active} onNavigate={navigate} /> : null}
    </div>
  );
}

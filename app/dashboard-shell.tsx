"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { MasterCartSection } from "./location-detail";
import { LocationWizard } from "./location-wizard";
import { OperatorMenuPrices } from "./operator-menu-prices";
import { OperatorHome } from "./operator-home";
import { OperatorGuide } from "./operator-guide";
import { guideForPage, PageHelp } from "./operator-feature-guide";
import { OperatorRegisterNavigation, OperatorRegisterSettings } from "./operator-register-navigation";
import { OperatorRegisterScreen } from "./operator-register-screen";
import { MasterOverview } from "./master-overview";
import { SalesView } from "./sales-view";
import { coachTools, type CoachTool } from "./coach-tools";
import { OperatorBusinessReport } from "./operator-business-report";
import { OperatorOperations, type StockSection } from "./operator-operations";
import { MasterCatalog } from "./master-catalog";
import { MasterBusinessReport, MasterReports } from "./master-reports";
import { AccountSettings } from "./account-settings";
import styles from "./shell-v10.module.css";

type Props = {
  master: boolean;
  operatorId?: string;
  operatorGuidePending?: boolean | null;
  locationTimeZone?: string;
  locationId: string | null;
  locationName: string;
  locationMeta: string;
};
type DashboardSubview = {
  coachTool?: CoachTool;
  stockSection?: StockSection;
  guideStockAction?: "receive" | "production";
  recipeId?: string;
  masterCatalog?: "items";
  masterLocationId?: string;
  masterCartSection?: MasterCartSection;
  masterCloseDate?: string;
  masterAccountCartId?: string;
  masterAddAccount?: boolean;
};
type DashboardRoute = DashboardSubview & { view: string; parent?: DashboardRoute };

function backDestination(route: DashboardRoute) {
  if (route.view === "Kawan Coach" && route.coachTool) return coachTools[route.coachTool].title;
  if (route.view === "Stok") return route.stockSection === "supplies" ? "Bahan & kemasan" : "Stok minuman";
  if (route.view === "Hari Ini") return "Beranda";
  if (route.view === "Resep") return "daftar resep";
  if (route.view === "Laporan & Audit") return "Laporan";
  if (route.view === "Penjualan") return "Laporan penjualan";
  return route.view;
}

function rootView(route: DashboardRoute): string {
  if (route.view === "Stok" && route.parent?.view === "Panduan operator") return "Stok";
  return route.parent ? rootView(route.parent) : route.view;
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: "instant" });
}
const masterSections = {
  Ringkasan: "RINGKASAN JARINGAN",
  Lokasi: "PENGATURAN LOKASI",
  Katalog: "RESEP, BAHAN & KEMASAN",
  "Laporan & Audit": "LAPORAN & AUDIT",
  "Kawan Coach": "KAWAN COACH",
  "Pengaturan Akun": "PENGATURAN AKUN",
};
const masterNav = Object.keys(masterSections) as Array<keyof typeof masterSections>;
const masterMobileLabels = {
  Ringkasan: "Ringkasan", Lokasi: "Gerobak", Katalog: "Katalog",
  "Laporan & Audit": "Laporan", "Kawan Coach": "Kawan Coach", "Pengaturan Akun": "Akun",
};

export function DashboardShell({
  master: isMaster,
  operatorId,
  operatorGuidePending = false,
  locationTimeZone,
  locationId,
  locationName,
  locationMeta,
}: Props) {
  const router = useRouter();
  const [guidePending, setGuidePending] = useState(operatorGuidePending);
  const [route, setRoute] = useState<DashboardRoute>(() => {
    if (isMaster) return { view: masterNav[0] };
    return { view: operatorGuidePending && operatorId && locationId ? "Panduan operator" : "Kasir" };
  });
  const [stockRequest, setStockRequest] = useState<DashboardRoute | null>(null);
  const { view: active, parent, recipeId, stockSection = "drinks" } = route;
  const [editingPrice, setEditingPrice] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousRoute = useRef(route);
  const pageTitle = active === "Kawan Coach" && route.coachTool ? coachTools[route.coachTool].title
    : active === "Penjualan" ? "Laporan penjualan"
    : route.masterCatalog === "items" ? "Bahan & kemasan" : active;
  const help = !isMaster && locationId ? guideForPage(active, route.coachTool, stockSection === "supplies") : null;
  const backLabel = parent && !(active === "Harga jual" && editingPrice) ? backDestination(parent) : null;

  const navigate = useCallback((view: string) => {
    setRoute({ view });
    scrollToTop();
  }, []);
  const openChild = useCallback((view: string, subview?: DashboardSubview) => {
    setRoute((previous) => ({ ...subview, view, parent: previous }));
    scrollToTop();
  }, []);
  const goBack = useCallback(() => {
    setRoute((currentRoute) => currentRoute.parent ?? currentRoute);
    scrollToTop();
  }, []);

  function changeStockSection(section: StockSection) {
    if (stockSection === section) return;
    if (section === "supplies") {
      openChild("Stok", { stockSection: "supplies" });
    } else if (parent?.view === "Stok") {
      goBack();
    } else {
      setRoute((currentRoute) => ({ ...currentRoute, stockSection: "drinks" }));
      scrollToTop();
    }
  }

  useEffect(() => {
    document.title = `${pageTitle} · Kawansela Operations`;
    if (previousRoute.current.view === "Panduan operator" && previousRoute.current !== route) scrollToTop();
    if (previousRoute.current !== route) headingRef.current?.focus({ preventScroll: true });
    previousRoute.current = route;
  }, [route, pageTitle]);

  function leaveGuide(destination: "return" | "stock") {
    setGuidePending(false);
    setRoute(current => {
      if (current !== route) return current;
      if (destination === "stock") return { view: "Stok", stockSection: "supplies", parent: { view: "Stok" } };
      return current.parent ?? { view: "Kasir" };
    });
  }

  function openGuideStock(action: "receive" | "production") {
    const next: DashboardRoute = {
      view: "Stok", stockSection: action === "receive" ? "supplies" : "drinks",
      guideStockAction: action, parent: { ...route, guideStockAction: action },
    };
    setStockRequest(next);
    setRoute(next);
    scrollToTop();
  }

  function openAccountsForCart(id: string) {
    setRoute(previous => ({
      view: "Pengaturan Akun", masterAccountCartId: id,
      parent: { ...previous, masterLocationId: id },
    }));
    scrollToTop();
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }
  return (
    <div className={`${styles.app} ${isMaster ? styles.masterShell : styles.operatorShell}`}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span aria-label="Kawansela">kawansela<span className={styles.brandDot}>.</span></span>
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
            {isMaster ? <span className={styles.accountName}>{locationName}</span> : null}
            <button className={styles.accountButton} type="button" onClick={signOut}>Keluar</button>
          </div>
        ) : null}
      </header>
      {isMaster ? (
        <div className={styles.context} aria-label="Konteks halaman">
          <span className="active">{masterSections[active as keyof typeof masterSections]}</span>
          <span>{locationMeta}</span>
        </div>
      ) : null}
      <main className={styles.main}>
        <div className={styles.pageBar}>
          <div>
            {(!isMaster || active === "Kawan Coach") && backLabel ? (
              <button className={styles.operatorBack} type="button" onClick={goBack}>
                <span aria-hidden="true">←</span>
                Kembali ke {backLabel}
              </button>
            ) : null}
            {isMaster && <div className={styles.kicker}>KAWANSELA MASTER</div>}
            <h1 ref={headingRef} tabIndex={-1} className={styles.title}>{pageTitle}</h1>
          </div>
          {help && <PageHelp key={active + (help.lesson ?? "")} selection={help} />}
        </div>
        {!isMaster && locationId ? (
          <div hidden={active !== "Kasir"}>
            <OperatorRegisterScreen
              locationId={locationId}
              operatorId={operatorId}
              timeZone={locationTimeZone}
              active={active === "Kasir"}
              onOpenPackaging={() => openChild("Stok", { stockSection: "supplies" })}
            />
          </div>
        ) : null}
        {isMaster && active === "Ringkasan" ? (
          <MasterOverview
            onOpenCart={(id, section, closeDate) => openChild("Lokasi", { masterLocationId: id, masterCartSection: section, masterCloseDate: closeDate })}
            onOpenLocations={() => openChild("Lokasi")}
            onOpenAccounts={() => openChild("Pengaturan Akun")}
            onAddAccount={() => openChild("Pengaturan Akun", { masterAddAccount: true })}
            onOpenInventory={() => openChild("Katalog", { masterCatalog: "items" })}
          />
        ) : isMaster && active === "Katalog" ? (
          <MasterCatalog key={route.masterCatalog ?? "recipes"} initialTab={route.masterCatalog ?? "recipes"} onBack={parent ? goBack : undefined} />
        ) : isMaster && active === "Laporan & Audit" ? (
          <MasterReports onOpenCart={(id) => openChild("Lokasi", { masterLocationId: id })} />
        ) : isMaster && active === "Kawan Coach" ? (
          <MasterBusinessReport tool={route.coachTool} onOpenTool={coachTool => openChild("Kawan Coach", { coachTool })} />
        ) : isMaster && active === "Lokasi" ? (
          <LocationWizard key={route.masterLocationId ?? "list"} initialLocationId={route.masterLocationId} initialSection={route.masterCartSection} closeDate={route.masterCloseDate}
            onOpenAccountsForCart={openAccountsForCart} onBack={parent ? goBack : undefined} backLabel={parent?.view} />
        ) : isMaster && active === "Pengaturan Akun" ? (
          <AccountSettings
            initialLocationId={route.masterAccountCartId} initialAdd={route.masterAddAccount}
            onBack={parent ? goBack : undefined}
            backLabel={parent?.masterLocationId ? "gerobak" : parent?.view}
            onManageLocations={() => openChild("Lokasi")}
          />
        ) : !isMaster && !locationId ? (
          <section className={styles.empty}>
            Hubungi Kawansela Master untuk mengatur lokasi akun ini.
          </section>
        ) : !isMaster && active === "Kasir" ? null : !isMaster && active === "Pengaturan" ? (
          <OperatorRegisterSettings locationName={locationName} onNavigate={openChild} onSignOut={signOut} />
        ) : !isMaster && active === "Panduan operator" && operatorId ? (
          <OperatorGuide operatorId={operatorId} pending={guidePending !== false} startOnboarding={!parent && Boolean(guidePending)} onLeave={leaveGuide}
            initialStockAction={route.guideStockAction} onOpenStockAction={openGuideStock} />
        ) : !isMaster && active === "Harga jual" && locationId ? (
          <OperatorMenuPrices locationId={locationId} onEditingChange={setEditingPrice} />
        ) : !isMaster && active === "Hari Ini" && locationId ? (
          <OperatorHome locationId={locationId} onNavigate={openChild} />
        ) : !isMaster && active === "Penjualan" && locationId ? (
          <SalesView locationId={locationId} />
        ) : !isMaster && active === "Kawan Coach" && locationId ? (
          <OperatorBusinessReport key={locationId} locationId={locationId} tool={route.coachTool}
            onOpenTool={coachTool => openChild("Kawan Coach", { coachTool })} onDailyClose={() => openChild("Tutup Hari")}
            onOpenStock={(stockSection) => openChild("Stok", { stockSection })} onReceive={() => openGuideStock("receive")} />
        ) : !isMaster &&
          locationId &&
          ["Produksi", "Stok", "Resep", "Tutup Hari"].includes(active) ? (
          <OperatorOperations
            view={active as "Produksi" | "Stok" | "Resep" | "Tutup Hari"}
            locationId={locationId}
            navigation={{
              stockSection,
              requestedAction: stockRequest === route ? route.guideStockAction : undefined,
              onActionOpened: () => setStockRequest(null),
              recipeId,
              openStockSection: changeStockSection,
              openRecipe: (id) => openChild("Resep", { recipeId: id }),
              openView: openChild,
            }}
          />
        ) : null}
      </main>
      {isMaster && (
        <nav className={styles.mobileNav} aria-label="Navigasi Master">
          {masterNav.map((item) => (
            <button key={item} type="button" aria-current={item === active ? "page" : undefined} onClick={() => navigate(item)}>
              {masterMobileLabels[item]}
            </button>
          ))}
        </nav>
      )}
      {!isMaster && locationId ? (
        <OperatorRegisterNavigation active={active} parentTab={parent ? rootView(route) : undefined} onNavigate={navigate} />
      ) : null}
    </div>
  );
}

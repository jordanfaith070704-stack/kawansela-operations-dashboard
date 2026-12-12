"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { fetchJson } from "@/lib/fetch-json";
import { LocationStaff } from "./location-staff";
import styles from "./account-settings.module.css";

export type ManagedAccount = {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  storedDisplayName: string | null;
  locationId: string | null;
  role: "master" | "operator" | "location_manager";
  location: { code: string; name: string } | null;
  lastSignInAt: string | null;
  mustChangePassword: boolean;
  accessSuspended: boolean;
  accessVersion: number;
};
type Location = { id: string; code: string; name: string; is_active: boolean };
type View =
  | { kind: "list" }
  | { kind: "add"; fromShortcut?: boolean }
  | { kind: "master" }
  | { kind: "operator" | "reset" | "edit" | "access"; accountId: string };
type Message = { tone: "success" | "error"; text: string };

const signInDate = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });

function accountLocation(account: ManagedAccount) {
  return account.location ? `${account.location.name} · ${account.location.code}` : "Tanpa lokasi";
}

function accountRole(account: ManagedAccount) {
  return account.role === "location_manager" ? "Penanggung jawab lokasi" : "Operator";
}

function lastSignIn(account: ManagedAccount) {
  const date = Date.parse(account.lastSignInAt ?? "");
  return Number.isFinite(date) ? signInDate.format(date) : "Belum pernah masuk";
}

function BackButton({ onClick, children, disabled }: {
  onClick: () => void;
  children: string;
  disabled?: boolean;
}) {
  return (
    <button data-ui="back" type="button" className={styles.back} onClick={onClick} disabled={disabled}>
      <span aria-hidden="true">←</span> {children}
    </button>
  );
}

export function AccountSettings({ onBack, backLabel = "Ringkasan", onManageLocations, initialLocationId, initialAdd }: {
  onBack?: () => void;
  backLabel?: string;
  initialLocationId?: string;
  initialAdd?: boolean;
  onManageLocations?: () => void;
} = {}) {
  const router = useRouter();
  const [accounts, setAccounts] = useState<ManagedAccount[] | null>(null);
  const [locations, setLocations] = useState<Location[] | null>(null);
  const [currentEmail, setCurrentEmail] = useState("");
  const [loadError, setLoadError] = useState({ accounts: false, locations: false });
  const [pending, setPending] = useState("");
  const [creating, setCreating] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const [view, setView] = useState<View>(initialAdd ? { kind: "add", fromShortcut: true } : { kind: "list" });
  const [recoveryLink, setRecoveryLink] = useState("");
  const [query, setQuery] = useState("");
  const [cartFilter, setCartFilter] = useState(initialLocationId ?? "");
  const readVersion = useRef(0);
  const writing = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousView = useRef("list");

  const load = useCallback(async () => {
    const request = ++readVersion.current;
    setLoadError({ accounts: false, locations: false });
    const [accountsResult, locationsResult] = await Promise.allSettled([
      fetchJson<{ accounts?: ManagedAccount[]; currentEmail?: string }>("/api/admin/accounts", { cache: "no-store" }),
      fetchJson<{ locations?: Location[] }>("/api/admin/locations", { cache: "no-store" }),
    ]);
    if (readVersion.current !== request) return;
    const accountsFailed = accountsResult.status === "rejected" || !accountsResult.value.response.ok ||
      !Array.isArray(accountsResult.value.body.accounts);
    const locationsFailed = locationsResult.status === "rejected" || !locationsResult.value.response.ok ||
      !Array.isArray(locationsResult.value.body.locations);
    setLoadError({ accounts: accountsFailed, locations: locationsFailed });
    if (!accountsFailed && accountsResult.status === "fulfilled") {
      setAccounts(accountsResult.value.body.accounts ?? []);
      setCurrentEmail(accountsResult.value.body.currentEmail ?? "");
    }
    if (!locationsFailed && locationsResult.status === "fulfilled") {
      setLocations(locationsResult.value.body.locations ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { ++readVersion.current; };
  }, [load]);

  useEffect(() => {
    if (previousView.current !== view.kind) {
      window.scrollTo({ top: 0, behavior: "instant" });
      heading.current?.focus({ preventScroll: true });
    }
    previousView.current = view.kind;
  }, [view.kind]);

  function open(next: View) {
    setMessage(null);
    setRecoveryLink("");
    setView(next);
  }

  function beginWrite(action: string) {
    if (writing.current) return false;
    writing.current = true;
    setPending(action);
    setMessage(null);
    return true;
  }

  function finishWrite() {
    writing.current = false;
    setPending("");
  }

  async function changeMasterPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!beginWrite("master")) return;
    const form = new FormData(event.currentTarget);
    const currentPassword = String(form.get("currentPassword") ?? "");
    const newPassword = String(form.get("newPassword") ?? "");
    const confirmPassword = String(form.get("confirmPassword") ?? "");
    if (newPassword.length < 12 || newPassword !== confirmPassword) {
      setMessage({ tone: "error", text: "Kata sandi baru minimal 12 karakter dan kedua isian harus sama." });
      finishWrite();
      return;
    }

    try {
      const { response, body } = await fetchJson<{ changed?: boolean; error?: string }>("/api/admin/accounts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "change_self_password", currentPassword, newPassword }),
      });
      if (!response.ok || body.changed !== true) {
        setMessage({ tone: "error", text: body.error === "current_password_incorrect"
          ? "Kata sandi saat ini tidak sesuai." : "Perubahan kata sandi belum terkonfirmasi." });
        return;
      }
      await createClient().auth.signOut({ scope: "global" }).catch(() => undefined);
      router.replace("/login?message=Kata%20sandi%20berhasil%20diubah.%20Silakan%20masuk%20kembali.");
      router.refresh();
    } catch {
      setMessage({ tone: "error", text: "Perubahan kata sandi belum terkonfirmasi." });
    } finally {
      finishWrite();
    }
  }

  async function setTemporaryPassword(event: FormEvent<HTMLFormElement>, account: ManagedAccount) {
    event.preventDefault();
    if (!beginWrite("operator")) return;
    const form = event.currentTarget;
    const temporaryPassword = String(new FormData(form).get("temporaryPassword") ?? "");
    try {
      const { response, body } = await fetchJson<{ changed?: boolean; error?: string }>("/api/admin/accounts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "set_temporary_password", userId: account.userId, temporaryPassword }),
      });
      if (!response.ok || body.changed !== true) {
        setMessage({ tone: "error", text: body.error === "password_too_short"
          ? "Kata sandi sementara minimal 12 karakter." : "Perubahan kata sandi belum terkonfirmasi." });
        return;
      }
      form.reset();
      setView({ kind: "operator", accountId: account.id });
      setMessage({ tone: "success", text: "Kata sandi sementara tersimpan. Operator akan diminta menggantinya saat masuk." });
      void load();
    } catch {
      setMessage({ tone: "error", text: "Perubahan kata sandi belum terkonfirmasi." });
    } finally {
      finishWrite();
    }
  }

  async function editOperator(event: FormEvent<HTMLFormElement>, account: ManagedAccount) {
    event.preventDefault();
    if (account.role !== "operator" || !beginWrite("edit")) return;
    const form = new FormData(event.currentTarget);
    const displayName = String(form.get("displayName") ?? "").trim();
    const locationId = String(form.get("locationId") ?? "");
    if (!displayName || displayName.length > 120 || !locationId) {
      setMessage({ tone: "error", text: "Isi nama operator dan pilih lokasi gerobak." });
      finishWrite();
      return;
    }

    try {
      const { response, body } = await fetchJson<{ changed?: boolean; error?: string }>("/api/admin/accounts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "update_operator_profile",
          userId: account.userId,
          displayName,
          locationId,
          expectedDisplayName: account.storedDisplayName,
          expectedLocationId: account.locationId,
        }),
      });
      if (!response.ok || typeof body.changed !== "boolean") {
        if (body.error === "location_unavailable" || body.error === "operator_account_changed") {
          setView({ kind: "operator", accountId: account.id });
          setMessage({ tone: "error", text: body.error === "operator_account_changed"
            ? "Akun sudah berubah. Cek detail terbaru sebelum mengedit lagi."
            : "Lokasi sudah tidak tersedia. Pilih lokasi aktif lain." });
          void load();
          return;
        }
        setMessage({ tone: "error", text: "Perubahan akun belum terkonfirmasi." });
        return;
      }

      const location = locations?.find((item) => item.id === locationId);
      setAccounts((previous) => previous?.map((item) => item.id === account.id
        ? { ...item, displayName, storedDisplayName: displayName, locationId, location: location ?? null }
        : item) ?? null);
      setView({ kind: "operator", accountId: account.id });
      setMessage({ tone: "success", text: body.changed ? "Perubahan akun operator tersimpan." : "Nama dan lokasi sudah sesuai." });
      void load();
    } catch {
      setMessage({ tone: "error", text: "Perubahan akun belum terkonfirmasi. Periksa detail akun sebelum mencoba lagi." });
    } finally {
      finishWrite();
    }
  }

  async function changeOperatorAccess(account: ManagedAccount) {
    if (!beginWrite("access")) return;
    const suspended = !account.accessSuspended;
    try {
      const { response, body } = await fetchJson<{
        accessSuspended?: boolean; accessVersion?: number; error?: string;
      }>("/api/admin/accounts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "set_operator_access", userId: account.userId,
          expectedLocationId: account.locationId, expectedVersion: account.accessVersion,
          suspended,
        }),
      });
      if (!response.ok || body.accessSuspended !== suspended || typeof body.accessVersion !== "number") {
        if (body.error === "location_unavailable") {
          setMessage({ tone: "error", text: "Aktifkan gerobaknya terlebih dahulu sebelum memulihkan akses." });
        } else {
          setView({ kind: "operator", accountId: account.id });
          setMessage({ tone: "error", text: body.error === "account_access_changed"
            ? "Status akun sudah berubah. Periksa status terbaru."
            : "Perubahan akses belum terkonfirmasi. Periksa status terbaru sebelum mencoba lagi." });
        }
        void load();
        return;
      }
      const accessVersion = body.accessVersion;
      setAccounts(previous => previous?.map(item => item.id === account.id
        ? { ...item, accessSuspended: suspended, accessVersion } : item) ?? null);
      setView({ kind: "operator", accountId: account.id });
      setMessage({ tone: "success", text: suspended ? "Akses operator dinonaktifkan." : "Akses operator diaktifkan kembali." });
      void load();
    } catch {
      setView({ kind: "operator", accountId: account.id });
      setMessage({ tone: "error", text: "Perubahan akses belum terkonfirmasi. Periksa status terbaru sebelum mencoba lagi." });
      void load();
    } finally {
      finishWrite();
    }
  }

  async function generateRecoveryLink(account: ManagedAccount) {
    if (!beginWrite("recovery")) return;
    setRecoveryLink("");
    try {
      const { response, body } = await fetchJson<{ recoveryLink?: string }>("/api/admin/accounts", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "generate_recovery_link", userId: account.userId }),
      });
      if (!response.ok || !body.recoveryLink) {
        setMessage({ tone: "error", text: "Tautan pemulihan belum dapat dibuat." });
        return;
      }
      setRecoveryLink(body.recoveryLink);
      setMessage({ tone: "success", text: "Tautan pemulihan dibuat. Bagikan lewat pesan pribadi." });
    } catch {
      setMessage({ tone: "error", text: "Pembuatan tautan belum terkonfirmasi." });
    } finally {
      finishWrite();
    }
  }

  async function copyRecoveryLink() {
    try {
      await navigator.clipboard.writeText(recoveryLink);
      setMessage({ tone: "success", text: "Tautan pemulihan disalin." });
    } catch {
      setMessage({ tone: "error", text: "Pilih tautannya dan salin secara manual." });
    }
  }

  const staff = accounts?.filter((account) => account.role !== "master") ?? [];
  const activeLocations = locations?.filter((location) => location.is_active);
  const term = query.trim().toLocaleLowerCase("id-ID");
  const matchingStaff = staff.filter((account) =>
    (!cartFilter || account.locationId === cartFilter) &&
    `${account.displayName} ${account.email} ${accountLocation(account)}`.toLocaleLowerCase("id-ID").includes(term));
  const filteredCart = locations?.find((location) => location.id === cartFilter);
  const inactiveCart = (account: ManagedAccount) => locations?.some((location) => location.id === account.locationId && !location.is_active);
  const masterAccounts = accounts?.filter((account) => account.role === "master") ?? [];
  const masterAccount = masterAccounts.find((account) => account.email === currentEmail);
  const selected = "accountId" in view ? staff.find((account) => account.id === view.accountId) : undefined;
  const status = message ? (
    <p className={message.tone === "error" ? styles.error : styles.success}
      role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>
  ) : null;
  const recoveryResult = recoveryLink ? (
    <div className={styles.recovery}>
      <input value={recoveryLink} readOnly aria-label="Tautan pemulihan" />
      <button data-ui="secondary" type="button" className={styles.secondary} onClick={() => void copyRecoveryLink()}>Salin tautan</button>
    </div>
  ) : null;

  return (
    <div className={styles.wrap}>
      {view.kind === "list" ? (
        <>
          {onBack ? <BackButton onClick={onBack}>{`Kembali ke ${backLabel}`}</BackButton> : null}
          <section className={styles.panel} aria-labelledby="master-operators-title">
            <header className={styles.panelHead}>
              <h2 ref={heading} tabIndex={-1} id="master-operators-title">Daftar operator</h2>
              <button data-ui="primary" type="button" className={styles.primary} onClick={() => open({ kind: "add" })}>Tambah operator</button>
            </header>
            {status}
            {(locations && (locations.length > 1 || cartFilter)) ? (
              <div className={styles.filter}>
                <label htmlFor="account-cart-filter">Gerobak</label>
                <select id="account-cart-filter" value={cartFilter} onChange={(event) => setCartFilter(event.target.value)}>
                  <option value="">Semua gerobak</option>
                  {cartFilter && !filteredCart ? <option value={cartFilter}>Gerobak ini</option> : null}
                  {locations.map((location) => (
                    <option key={location.id} value={location.id}>{location.name} · {location.code}</option>
                  ))}
                </select>
              </div>
            ) : null}
            {loadError.accounts ? (
              <div className={styles.error} role="alert">
                <p>Daftar operator belum bisa dimuat.</p>
                <button data-ui="secondary" type="button" className={styles.secondary} onClick={() => void load()}>Muat ulang</button>
              </div>
            ) : accounts === null ? <p role="status">Memuat operator…</p> : staff.length === 0 ? (
              <p>Belum ada akun operator.</p>
            ) : (
              <>
                {staff.length > 1 || query ? (
                  <input className={styles.search} type="search" value={query} onChange={(event) => setQuery(event.target.value)}
                    aria-label="Cari operator" placeholder="Cari nama, email, atau gerobak" />
                ) : null}
                <ul className={styles.list}>
                  {matchingStaff.map((account) => (
                    <li key={account.id}>
                      <button type="button" className={styles.accountRow}
                        onClick={() => open({ kind: "operator", accountId: account.id })}>
                        <span className={styles.accountName}>
                          <strong>{account.displayName}</strong>
                          <small>{account.email}</small>
                        </span>
                        <span className={styles.accountLocation}>
                          <strong>{accountLocation(account)}</strong>
                          <small>{account.accessSuspended ? "Akses nonaktif" : inactiveCart(account) ? "Gerobak nonaktif" : account.mustChangePassword ? "Perlu ganti kata sandi" : !account.lastSignInAt ? "Belum pernah masuk" : accountRole(account)}</small>
                        </span>
                        <span className={styles.chevron} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
                {!matchingStaff.length ? <p>{filteredCart && !term ? "Belum ada operator di gerobak ini." : "Tidak ada operator yang cocok."}</p> : null}
              </>
            )}
          </section>
          <button type="button" className={styles.optional} onClick={() => open({ kind: "master" })}>
            Keamanan akun Master <span className={styles.chevron} aria-hidden="true" />
          </button>
        </>
      ) : view.kind === "add" ? (
        <>
          <BackButton onClick={view.fromShortcut && onBack ? onBack : () => open({ kind: "list" })} disabled={creating}>{view.fromShortcut && onBack ? `Kembali ke ${backLabel}` : "Kembali ke daftar akun"}</BackButton>
          <section className={styles.panel} aria-labelledby="master-add-title">
            <h2 ref={heading} tabIndex={-1} id="master-add-title">Tambah operator</h2>
            {loadError.locations ? (
              <div className={styles.error} role="alert">
                <p>Daftar lokasi belum bisa dimuat.</p>
                <button data-ui="secondary" type="button" className={styles.secondary} onClick={() => void load()}>Muat ulang</button>
              </div>
            ) : !activeLocations ? <p role="status">Memuat lokasi…</p> : activeLocations.length === 0 ? (
              <div className={styles.empty}>
                <p>Tambah atau aktifkan gerobak sebelum membuat akun operator.</p>
                {onManageLocations ? (
                  <button data-ui="secondary" type="button" className={styles.secondary} onClick={onManageLocations}>Buka Lokasi</button>
                ) : null}
              </div>
            ) : (
              <LocationStaff locations={activeLocations} initialLocationId={cartFilter} onPendingChange={setCreating}
                onCreated={(account) => {
                  if (account) {
                    setAccounts((previous) => [...(previous ?? []).filter((entry) => entry.id !== account.id), account]);
                    setQuery("");
                    setView({ kind: "operator", accountId: account.id });
                  } else {
                    setView({ kind: "list" });
                  }
                  setMessage({ tone: "success", text: "Akun operator berhasil dibuat." });
                  void load();
                }}
              />
            )}
          </section>
        </>
      ) : view.kind === "master" ? (
        <>
          <BackButton onClick={() => open({ kind: "list" })} disabled={Boolean(pending)}>Kembali ke daftar akun</BackButton>
          <section className={styles.panel} aria-labelledby="master-security-title">
            <h2 ref={heading} tabIndex={-1} id="master-security-title">Keamanan akun Master</h2>
            <p>{currentEmail}</p>
            {status}
            <form className={styles.form} onSubmit={changeMasterPassword}>
              <label>Kata sandi saat ini
                <input name="currentPassword" type="password" required autoComplete="current-password" />
              </label>
              <label>Kata sandi baru
                <input name="newPassword" type="password" minLength={12} required autoComplete="new-password" />
              </label>
              <label>Ulangi kata sandi baru
                <input name="confirmPassword" type="password" minLength={12} required autoComplete="new-password" />
              </label>
              <button data-ui="primary" type="submit" className={styles.primary} disabled={Boolean(pending)}>
                {pending === "master" ? "Menyimpan…" : "Ubah kata sandi Master"}
              </button>
            </form>
            {masterAccount ? (
              <details className={styles.advanced}>
                <summary>Pemulihan akun Master</summary>
                <button data-ui="secondary" type="button" className={styles.secondary} disabled={Boolean(pending)}
                  onClick={() => void generateRecoveryLink(masterAccount)}>
                  {pending === "recovery" ? "Membuat…" : "Buat tautan pemulihan"}
                </button>
                {recoveryResult}
              </details>
            ) : null}
          </section>
        </>
      ) : selected ? (
        <>
          <BackButton disabled={Boolean(pending)} onClick={() => open(view.kind === "operator"
            ? { kind: "list" } : { kind: "operator", accountId: selected.id })}>
            {view.kind === "operator" ? "Kembali ke daftar akun" : "Kembali ke akun operator"}
          </BackButton>
          <section className={styles.panel} aria-labelledby="operator-detail-title">
            <h2 ref={heading} tabIndex={-1} id="operator-detail-title">
              {view.kind === "reset" ? "Atur kata sandi sementara"
                : view.kind === "edit" ? "Edit akun operator"
                  : view.kind === "access" ? selected.accessSuspended ? "Aktifkan kembali akses" : "Nonaktifkan akses"
                    : selected.displayName}
            </h2>
            {view.kind === "access" ? (
              <>
                <p><strong>{selected.displayName}</strong> · {selected.email}</p>
                <p>{selected.accessSuspended
                  ? `Operator akan bisa membuka dashboard gerobak ${selected.location?.name ?? ""} lagi.`
                  : "Operator akan kehilangan akses Kasir, Stok, dan Laporan. Riwayat penjualan tetap tersimpan."}</p>
                {status}
                <div className={styles.actions}>
                  <button data-ui="secondary" type="button" className={styles.secondary} disabled={Boolean(pending)}
                    onClick={() => open({ kind: "operator", accountId: selected.id })}>Batal</button>
                  <button type="button" className={selected.accessSuspended ? styles.primary : styles.accessDanger} disabled={Boolean(pending)}
                    onClick={() => void changeOperatorAccess(selected)}>
                    {pending === "access" ? "Menyimpan…" : selected.accessSuspended ? "Aktifkan kembali" : "Nonaktifkan akses"}
                  </button>
                </div>
              </>
            ) : view.kind === "edit" && selected.role === "operator" ? (
              <>
                <p>{selected.email}</p>
                {status}
                {loadError.locations ? (
                  <div className={styles.error} role="alert">
                    <p>Daftar lokasi belum bisa dimuat.</p>
                    <button data-ui="secondary" type="button" className={styles.secondary} onClick={() => void load()}>Muat ulang</button>
                  </div>
                ) : !activeLocations ? <p role="status">Memuat lokasi…</p> : activeLocations.length ? (
                  <form className={styles.form} onSubmit={(event) => void editOperator(event, selected)}>
                    <label>Nama operator
                      <input name="displayName" maxLength={120} defaultValue={selected.storedDisplayName ?? ""} required />
                    </label>
                    <label>Lokasi gerobak
                      <select name="locationId" required defaultValue={
                        activeLocations.some((location) => location.id === selected.locationId) ? selected.locationId ?? "" : ""
                      }>
                        <option value="" disabled>Pilih lokasi</option>
                        {activeLocations.map((location) => (
                          <option key={location.id} value={location.id}>{location.name} · {location.code}</option>
                        ))}
                      </select>
                    </label>
                    <button data-ui="primary" type="submit" className={styles.primary} disabled={Boolean(pending)}>
                      {pending === "edit" ? "Menyimpan…" : "Simpan perubahan"}
                    </button>
                  </form>
                ) : <p>Belum ada lokasi gerobak yang aktif.</p>}
              </>
            ) : view.kind === "reset" ? (
              <>
                <p>{selected.displayName} · {selected.email}</p>
                <p>Operator akan diminta mengganti kata sandi ini saat masuk berikutnya.</p>
                {status}
                <form className={styles.form} onSubmit={(event) => void setTemporaryPassword(event, selected)}>
                  <label>Kata sandi sementara
                    <input name="temporaryPassword" type="password" minLength={12} required
                      autoComplete="new-password" placeholder="Minimal 12 karakter" />
                  </label>
                  <button data-ui="primary" type="submit" className={styles.primary} disabled={Boolean(pending)}>
                    {pending ? "Menyimpan…" : "Simpan kata sandi"}
                  </button>
                </form>
              </>
            ) : (
              <>
                <dl className={styles.identity}>
                  <div><dt>Email</dt><dd>{selected.email}</dd></div>
                  <div><dt>Gerobak</dt><dd>{accountLocation(selected)}{inactiveCart(selected) ? " (nonaktif)" : ""}</dd></div>
                  <div><dt>Peran</dt><dd>{accountRole(selected)}</dd></div>
                  <div><dt>Akses</dt><dd>{selected.accessSuspended ? "Nonaktif" : inactiveCart(selected) ? "Gerobak nonaktif" : "Aktif"}</dd></div>
                  <div><dt>Terakhir masuk</dt><dd>{lastSignIn(selected)}</dd></div>
                </dl>
                {selected.mustChangePassword && !selected.accessSuspended ? <p className={styles.passwordNotice}>Perlu mengganti kata sandi saat masuk.</p> : null}
                {status}
                <div className={styles.actions}>
                  {selected.role === "operator" ? (
                    <button data-ui="secondary" type="button" className={styles.secondary} disabled={Boolean(pending)}
                      onClick={() => open({ kind: "edit", accountId: selected.id })}>Edit akun</button>
                  ) : null}
                  <button data-ui="primary" type="button" className={styles.primary} disabled={Boolean(pending)}
                    onClick={() => open({ kind: "reset", accountId: selected.id })}>Atur kata sandi sementara</button>
                  <button data-ui="secondary" type="button" className={styles.secondary} disabled={Boolean(pending)}
                    onClick={() => void generateRecoveryLink(selected)}>
                    {pending === "recovery" ? "Membuat…" : "Buat tautan pemulihan"}
                  </button>
                </div>
                {recoveryResult}
                <div className={styles.accessActions}>
                  <button type="button" className={selected.accessSuspended ? styles.primary : styles.accessDanger}
                    disabled={Boolean(pending) || (selected.accessSuspended && Boolean(inactiveCart(selected)))}
                    onClick={() => open({ kind: "access", accountId: selected.id })}>
                    {selected.accessSuspended ? "Aktifkan kembali akses" : "Nonaktifkan akses"}
                  </button>
                  {selected.accessSuspended && inactiveCart(selected) ? <small>Aktifkan gerobaknya terlebih dahulu.</small> : null}
                </div>
              </>
            )}
          </section>
        </>
      ) : (
        <>
          <BackButton onClick={() => open({ kind: "list" })}>Kembali ke daftar akun</BackButton>
          <section className={styles.panel}><h2 ref={heading} tabIndex={-1}>Akun operator tidak tersedia.</h2></section>
        </>
      )}
    </div>
  );
}

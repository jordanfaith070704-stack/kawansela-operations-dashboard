"use client";

import { useRef, useState, type FormEvent } from "react";
import { fetchJson } from "@/lib/fetch-json";
import type { ManagedAccount } from "./account-settings";
import styles from "./location-staff.module.css";

type Location = { id: string; code: string; name: string };

const createErrors: Record<string, string> = {
  admin_invites_not_configured: "Pembuatan akun belum aktif di server.",
  account_creation_failed: "Akun belum dapat dibuat. Periksa email atau gunakan email lain.",
  account_creation_unconfirmed: "Pembuatan akun belum terkonfirmasi. Periksa daftar akun sebelum mencoba lagi.",
  locations_unavailable: "Daftar gerobak belum tersedia. Coba lagi sebentar.",
  assignment_failed: "Akses lokasi gagal disimpan. Coba lagi.",
  email_already_registered: "Email ini sudah terdaftar. Buka akun yang ada untuk mengatur aksesnya.",
  location_unavailable: "Gerobak sudah tidak aktif. Kembali ke daftar akun, lalu pilih gerobak aktif.",
  invalid_account_details: "Periksa nama, email, dan gerobak yang dipilih.",
  weak_password: "Kata sandi belum memenuhi syarat. Gunakan Saran kata sandi atau buat kata sandi lain.",
  temporary_password_too_short: "Kata sandi sementara minimal 12 karakter.",
  email_and_location_required: "Isi email dan pilih lokasi operator.",
};

export function LocationStaff({ locations, initialLocationId, onCreated, onPendingChange }: {
  locations: Location[];
  initialLocationId?: string;
  onCreated?: (account?: ManagedAccount) => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);
  const defaultLocation = locations.find(({ id }) => id === initialLocationId)?.id ?? (locations.length === 1 ? locations[0].id : "");

  function suggestPassword() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    setPassword(btoa(String.fromCharCode(...bytes)).replaceAll("/", "-").replaceAll("+", "_") + "K7!");
    setRevealed(true);
    setCopied(false);
  }

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      const field = passwordInput.current;
      field?.focus();
      field?.select();
    }
  }
  const passwordInput = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    submitting.current = true;
    setPending(true);
    setError("");
    onPendingChange?.(true);
    let created = false;
    let account: ManagedAccount | undefined;
    try {
      const { response, body } = await fetchJson<{ created?: boolean; account?: ManagedAccount; error?: string }>("/api/admin/invitations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mode: "create",
          locationId: data.get("locationId"),
          displayName: data.get("displayName"),
          email: data.get("email"),
          temporaryPassword: data.get("temporaryPassword"),
          role: data.get("role"),
        }),
      });
      if (!response.ok) {
        setError(createErrors[body.error ?? ""] ?? "Akun belum dapat dibuat. Coba lagi.");
        return;
      }
      if (body.created !== true) {
        setError("Pembuatan akun belum terkonfirmasi. Periksa daftar akun sebelum mencoba lagi.");
        return;
      }
      created = true;
      account = body.account;
      form.reset();
    } catch {
      setError("Pembuatan akun belum terkonfirmasi. Periksa daftar akun sebelum mencoba lagi.");
    } finally {
      submitting.current = false;
      setPending(false);
      onPendingChange?.(false);
    }

    if (created) onCreated?.(account);
  }

  return (
    <form className={styles.form} onSubmit={(event) => void submit(event)} aria-busy={pending}>
      <label>Nama operator
        <input name="displayName" maxLength={120} required />
      </label>
      <label>Email
        <input name="email" type="email" inputMode="email" autoCapitalize="none" autoComplete="off" maxLength={254} required />
      </label>
      <div className={styles.locationField}>
        <label htmlFor="new-operator-cart">Lokasi gerobak</label>
        <select id="new-operator-cart" name="locationId" required defaultValue={defaultLocation}>
          <option value="" disabled>Pilih lokasi</option>
          {locations.map((location) => (
            <option key={location.id} value={location.id}>{location.name} · {location.code}</option>
          ))}
        </select>
      </div>
      <label>Kata sandi sementara
        <input ref={passwordInput} name="temporaryPassword" type={revealed ? "text" : "password"} minLength={12}
          autoCapitalize="none" autoComplete="new-password" spellCheck={false}
          value={password} onChange={(event) => { setPassword(event.target.value); setCopied(false); }}
          placeholder="Minimal 12 karakter" required />
      </label>
      <div className={styles.passwordTools}>
        <button data-ui="compact" type="button" onClick={suggestPassword} disabled={pending}>Saran kata sandi</button>
        {password ? <button data-ui="compact" type="button" onClick={() => setRevealed(!revealed)}>{revealed ? "Sembunyikan" : "Lihat"}</button> : null}
        {password && revealed ? <button data-ui="compact" type="button" onClick={() => void copyPassword()}>Salin</button> : null}
      </div>
      {copied ? <p role="status">Kata sandi disalin.</p> : null}
      <p>Bagikan kata sandi secara pribadi. Operator akan diminta menggantinya saat masuk.</p>
      <details className={styles.advanced}>
        <summary>Peran akun</summary>
        <label>Peran
          <select name="role" defaultValue="operator">
            <option value="operator">Operator</option>
            <option value="location_manager">Penanggung jawab lokasi</option>
          </select>
        </label>
      </details>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <button data-ui="primary" className={styles.primary} type="submit" disabled={pending}>
        {pending ? "Membuat…" : "Buat akun operator"}
      </button>
    </form>
  );
}

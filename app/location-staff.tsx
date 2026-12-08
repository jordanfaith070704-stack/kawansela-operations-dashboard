"use client";

import { useRef, useState, type FormEvent } from "react";
import { fetchJson } from "@/lib/fetch-json";
import styles from "./location-staff.module.css";

type Location = { id: string; code: string; name: string };

const createErrors: Record<string, string> = {
  admin_invites_not_configured: "Pembuatan akun belum aktif di server.",
  account_creation_failed: "Akun belum dapat dibuat. Periksa email atau gunakan email lain.",
  assignment_failed: "Akses lokasi gagal disimpan. Coba lagi.",
  temporary_password_too_short: "Kata sandi sementara minimal 12 karakter.",
  email_and_location_required: "Isi email dan pilih lokasi operator.",
};

export function LocationStaff({ locations, onCreated, onPendingChange }: {
  locations: Location[];
  onCreated?: () => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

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
    try {
      const { response, body } = await fetchJson<{ created?: boolean; error?: string }>("/api/admin/invitations", {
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
      form.reset();
    } catch {
      setError("Pembuatan akun belum terkonfirmasi. Periksa daftar akun sebelum mencoba lagi.");
    } finally {
      submitting.current = false;
      setPending(false);
      onPendingChange?.(false);
    }

    if (created) onCreated?.();
  }

  return (
    <form className={styles.form} onSubmit={(event) => void submit(event)} aria-busy={pending}>
      <label>Nama operator
        <input name="displayName" maxLength={120} required />
      </label>
      <label>Email
        <input name="email" type="email" autoComplete="off" required />
      </label>
      <label>Lokasi gerobak
        <select name="locationId" required defaultValue={locations.length === 1 ? locations[0].id : ""}>
          <option value="" disabled>Pilih lokasi</option>
          {locations.map((location) => (
            <option key={location.id} value={location.id}>{location.name} · {location.code}</option>
          ))}
        </select>
      </label>
      <label>Kata sandi sementara
        <input name="temporaryPassword" type="password" minLength={12} autoComplete="new-password"
          placeholder="Minimal 12 karakter" required />
      </label>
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
      <button className={styles.primary} type="submit" disabled={pending}>
        {pending ? "Membuat…" : "Buat akun operator"}
      </button>
    </form>
  );
}

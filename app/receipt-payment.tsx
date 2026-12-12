"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./sales-view.module.css";

type Method = "cash" | "qris_static";
type Correction = {
  id: string;
  previous_method: Method;
  payment_method: Method;
  reason: string;
  corrected_at: string;
  actor_name: string | null;
  after_close: boolean;
};
type PaymentDetails = {
  receipt_id: string;
  payment_method: Method;
  is_closed: boolean;
  can_correct: boolean;
  latest_correction_id: string | null;
  history: Correction[];
};
type Attempt = {
  p_location_id: string;
  p_sale_id: string;
  p_expected_method: Method;
  p_payment_method: Method;
  p_reason: string;
  p_request_id: string;
  p_expected_correction_id: string | null;
};

function methodLabel(method: Method) {
  return method === "cash" ? "Tunai" : "QRIS";
}

export function ReceiptPayment({ locationId, saleId, timeZone, onSaved }: {
  locationId: string;
  saleId: string;
  timeZone: string;
  onSaved: () => void;
}) {
  const [details, setDetails] = useState<PaymentDetails | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState<Attempt | null>(null);
  const savingRef = useRef(false);
  const readVersion = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef(false);

  const read = useCallback(async () => {
    const version = ++readVersion.current;
    setLoadError(false);
    try {
      const { data, error } = await createClient().rpc("get_receipt_payment_details", {
        p_location_id: locationId, p_sale_id: saleId,
      });
      if (version !== readVersion.current) return;
      if (error?.message?.includes("receipt not eligible")) {
        setUnsupported(true);
        return;
      }
      if (error || !data || !["cash", "qris_static"].includes(data.payment_method) || !Array.isArray(data.history)) {
        throw new Error("invalid details");
      }
      setDetails(data as PaymentDetails);
    } catch {
      if (version === readVersion.current) setLoadError(true);
    }
  }, [locationId, saleId]);

  useEffect(() => {
    void read();
    return () => { readVersion.current += 1; };
  }, [read]);

  useEffect(() => {
    if (editing) reasonInput.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      trigger.current?.focus();
    }
  }, [editing]);

  function leaveEditor() {
    returnFocus.current = true;
    setEditing(false);
    setReason("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details || savingRef.current || (!unconfirmed && !reason.trim())) return;
    const attempt: Attempt = unconfirmed ?? {
      p_location_id: locationId,
      p_sale_id: saleId,
      p_expected_method: details.payment_method,
      p_payment_method: details.payment_method === "cash" ? "qris_static" : "cash",
      p_reason: reason.trim(),
      p_request_id: crypto.randomUUID(),
      p_expected_correction_id: details.latest_correction_id,
    };
    savingRef.current = true;
    setSaving(true);
    setNotice("");
    try {
      const { data, error } = await createClient().rpc("correct_receipt_payment", attempt);
      if (error) {
        const knownErrors = [
          ["receipt changed", "Struk baru saja berubah. Periksa metode terbaru sebelum mengoreksi."],
          ["closed day requires master", "Gerobak sudah tutup hari. Hubungi Master untuk mengoreksi struk ini."],
          ["receipt not eligible", "Metode bayar struk ini tidak dapat dikoreksi."],
          ["invalid payment correction", "Periksa metode bayar dan alasan koreksi."],
          ["correction request already used", "Permintaan ini sudah dipakai. Periksa riwayat koreksi."],
          ["location is not active", "Gerobak ini sudah tidak aktif."],
          ["not authorized", "Akun ini tidak memiliki akses untuk mengoreksi struk ini."],
        ];
        const known = knownErrors.find(([code]) => error.message?.includes(code));
        if (known) {
          setUnconfirmed(null);
          leaveEditor();
          setDetails(null);
          setNotice(known[1]);
          onSaved();
          await read();
          return;
        }
        throw error;
      }
      if (typeof data?.id !== "string" || data?.payment_method !== attempt.p_payment_method) throw new Error("unknown outcome");
      setUnconfirmed(null);
      leaveEditor();
      setDetails(current => current && ({
        ...current,
        payment_method: data.payment_method,
        latest_correction_id: data.id,
        history: [data as Correction, ...current.history.filter(entry => entry.id !== data.id)],
      }));
      setNotice(`Koreksi tersimpan. Metode bayar menjadi ${methodLabel(attempt.p_payment_method)}.`);
      onSaved();
      await read();
    } catch {
      setUnconfirmed(attempt);
      setNotice("Penyimpanan belum terkonfirmasi. Coba lagi untuk memeriksa koreksi yang sama.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (unsupported) return null;
  const nextMethod = details?.payment_method === "cash" ? "QRIS" : "Tunai";
  return <section className={styles.correction} aria-label="Koreksi pembayaran">
    {notice && <p role="status" className={styles.correctionNotice}>{notice}</p>}
    {loadError ? <div className={styles.correctionUnavailable} role="status">
      <span>Data koreksi belum dapat dimuat.</span>
      <button data-ui="compact" type="button" onClick={() => void read()}>Muat ulang</button>
    </div> : !details ? <p role="status">Memuat detail pembayaran…</p> : null}
    {details && !loadError && <>
      {editing ? <form onSubmit={save} aria-busy={saving} className={styles.correctionForm}>
        <h3>Koreksi metode bayar</h3>
        <p>Ubah <strong>{methodLabel(details.payment_method)}</strong> menjadi <strong>{nextMethod}</strong> untuk seluruh struk.</p>
        {details.is_closed && <p>Rekap tunai dan QRIS saat tutup hari akan dihitung ulang.</p>}
        <label>Alasan koreksi<textarea ref={reasonInput} value={reason} onChange={event => setReason(event.target.value)} required maxLength={500} rows={2} disabled={saving || !!unconfirmed} placeholder="Contoh: pembayaran diterima lewat QRIS" /></label>
        <div className={styles.correctionActions}>
          <button data-ui="back" type="button" disabled={saving || !!unconfirmed} onClick={() => { setNotice(""); leaveEditor(); }}>← Kembali ke struk</button>
          <button data-ui="primary" type="submit" disabled={saving || !reason.trim()}>{saving ? "Menyimpan…" : unconfirmed ? "Coba simpan lagi" : `Simpan sebagai ${nextMethod}`}</button>
        </div>
      </form> : details.can_correct ? <button data-ui="compact" ref={trigger} type="button" onClick={() => { setNotice(""); setEditing(true); }}>
        Koreksi metode bayar
      </button> : details.is_closed ? <p>Koreksi setelah tutup hari dapat dilakukan oleh Master.</p> : null}
      {!editing && details.history.length > 0 && <div className={styles.correctionHistory}>
        <h3>Riwayat koreksi</h3>
        <ol>{details.history.map(entry => <li key={entry.id}>
          <strong>{methodLabel(entry.previous_method)} → {methodLabel(entry.payment_method)}</strong>
          <span>{entry.reason}</span>
          <small>{new Date(entry.corrected_at).toLocaleString("id-ID", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" })}{entry.actor_name ? ` · ${entry.actor_name}` : ""}{entry.after_close ? " · Setelah tutup hari" : ""}</small>
        </li>)}</ol>
      </div>}
    </>}
  </section>;
}

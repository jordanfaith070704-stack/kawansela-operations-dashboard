"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import styles from "./operator-guide.module.css";

const steps = [
  {
    title: "Siapkan stok gerobak",
    content: <>
      <p>Bahan, gelas, atau tutup baru datang? Di <strong>Stok → Bahan &amp; kemasan</strong>, pilih <strong>Terima stok</strong>.</p>
      <p>Setelah meracik minuman, buka <strong>Stok → Minuman → Catat produksi</strong>. Masukkan jumlah batch yang dibuat.</p>
    </>,
    example: <aside className={styles.example}>
      <span>Contoh Americano</span>
      <strong>1 batch = 8 gelas</strong>
      <small>Untuk menjual semuanya, siapkan juga 8 gelas dan 8 tutup.</small>
    </aside>,
  },
  {
    title: "Catat penjualan",
    content: <>
      <p>Sebelum jualan, buka <strong>Pengaturan → Ringkasan hari ini → Mulai hari</strong> untuk mencatat modal tunai.</p>
      <p>Di <strong>Kasir</strong>, ketuk minuman sekali untuk satu gelas. Ketuk lagi kalau pelanggan memesan dua.</p>
      <p>Setelah pembayaran diterima, pilih <strong>Catat tunai</strong> atau <strong>Catat QRIS</strong> sesuai cara pelanggan membayar.</p>
    </>,
    example: <aside className={`${styles.example} ${styles.drinkExample}`}>
      <div><span>Contoh pesanan</span><strong>Americano × 1</strong></div>
      <Image src="/menu/americano.webp" alt="" width={58} height={58} className={styles.drinkPhoto} />
    </aside>,
  },
  {
    title: "Cek laporan dan tutup hari",
    content: <>
      <p>Buka <strong>Laporan</strong> untuk melihat menu terlaris dan struk penjualan.</p>
      <p>Selesai berjualan? Buka <strong>Pengaturan → Tutup hari</strong>. Hitung stok yang diminta, lalu cocokkan pembayaran hari ini.</p>
    </>,
    example: <aside className={styles.example}>
      <span>Yang perlu dicocokkan</span>
      <dl className={styles.reconcile}>
        <dt>Tunai</dt><dd>Uang di gerobak</dd>
        <dt>QRIS</dt><dd>Total pada laporan QRIS</dd>
      </dl>
    </aside>,
  },
] as const;

type OperatorGuideProps = {
  operatorId: string;
  pending: boolean;
  onLeave: (destination: "return" | "stock") => void;
};

export function OperatorGuide({ operatorId, pending, onLeave }: OperatorGuideProps) {
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const progressId = useId();
  const step = steps[index];
  const last = index === steps.length - 1;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [index]);

  function changeStep(nextIndex: number) {
    window.scrollTo({ top: 0, behavior: "instant" });
    setIndex(nextIndex);
  }

  async function leave(destination: "return" | "stock") {
    if (submitting.current) return;
    if (pending) {
      submitting.current = true;
      setSaving(true);
      setSaveError(null);
      try {
        const { data, error } = await createClient().from("operator_guide_status")
          .update({ pending: false }).eq("user_id", operatorId).select("pending")
          .abortSignal(AbortSignal.timeout(8_000)).single();
        if (error || data?.pending !== false) throw new Error("guide_update_failed");
      } catch {
        setSaveError("Pilihanmu belum tersimpan. Coba lagi, atau buka Kasir dari menu bawah.");
        return;
      } finally {
        submitting.current = false;
        setSaving(false);
      }
    }
    onLeave(destination);
  }

  return (
    <section className={styles.guide} aria-labelledby={headingId}>
      <div className={styles.top}>
        <span id={progressId}>Langkah {index + 1} dari {steps.length}</span>
        {!last && <button className={styles.skip} type="button" onClick={() => void leave("return")} disabled={saving}>Lewati panduan</button>}
      </div>
      <div className={styles.track} aria-hidden="true">
        {steps.map((item, position) => <span key={item.title} data-active={position <= index} />)}
      </div>
      <h2 ref={heading} id={headingId} tabIndex={-1} aria-describedby={progressId}>{step.title}</h2>
      <div className={styles.instructions}>{step.content}</div>
      {step.example}
      {saveError && <p className={styles.error} role="alert">{saveError}</p>}
      {saving && <p className={styles.status} role="status">Menyimpan…</p>}
      <div className={styles.actions}>
        {index > 0 && <button type="button" className={styles.back} disabled={saving} onClick={() => changeStep(index - 1)}>Kembali</button>}
        {last ? <>
          <button type="button" className={styles.secondary} onClick={() => void leave("return")} disabled={saving}>Selesai</button>
          <button type="button" className={styles.primary} onClick={() => void leave("stock")} disabled={saving}>Buka stok</button>
        </> : <button type="button" className={styles.primary} disabled={saving} onClick={() => changeStep(index + 1)}>Lanjut</button>}
      </div>
    </section>
  );
}

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { OperatorGuideDemo } from "./operator-guide-demo";
import { GuideDirectory } from "./operator-feature-guide";
import styles from "./operator-guide.module.css";

const steps = ["Siapkan stok dapur", "Catat penjualan", "Cek laporan dan tutup hari"];
type StockAction = "receive" | "production";

type OperatorGuideProps = {
  operatorId: string;
  pending: boolean;
  startOnboarding: boolean;
  initialStockAction?: StockAction;
  onOpenStockAction: (action: StockAction) => void;
  onLeave: (destination: "return" | "stock") => void;
};

export function OperatorGuide({ operatorId, pending, startOnboarding, initialStockAction, onOpenStockAction, onLeave }: OperatorGuideProps) {
  const [showIntro, setShowIntro] = useState(startOnboarding || Boolean(initialStockAction));
  const [index, setIndex] = useState(0);
  const [stockAction, setStockAction] = useState<StockAction>(initialStockAction ?? "receive");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const progressId = useId();
  const formLabelId = useId();
  const first = index === 0;
  const scene = first ? (stockAction === "receive" ? "receive" : "produce") : index === 1 ? "sale" : "close";
  const last = index === steps.length - 1;

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [index, showIntro]);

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

  if (!showIntro) {
    return <GuideDirectory pending={pending} onIntro={() => setShowIntro(true)} />;
  }

  return (
    <section className={styles.guide} aria-labelledby={headingId}>
      <div className={styles.top}>
        <div className={styles.progress}>
          <div className={styles.track} aria-hidden="true">
            {steps.map((title, position) => <span key={title} data-active={position <= index} />)}
          </div>
          <span id={progressId}>Langkah {index + 1} dari {steps.length}</span>
        </div>
        {!last && <button className={styles.skip} type="button" onClick={() => void leave("return")} disabled={saving}>Lewati panduan</button>}
      </div>
      <h2 ref={heading} id={headingId} tabIndex={-1} aria-describedby={progressId}>{steps[index]}</h2>
      {first && (
        <div className={styles.selector} role="group" aria-label="Pilih contoh stok">
          <button type="button" aria-pressed={stockAction === "receive"} disabled={saving} onClick={() => setStockAction("receive")}>Barang datang</button>
          <button type="button" aria-pressed={stockAction === "production"} disabled={saving} onClick={() => setStockAction("production")}>Buat batch</button>
        </div>
      )}
      <OperatorGuideDemo key={scene} scene={scene} />
      {first ? (
        <p className={styles.note}>{stockAction === "receive" ? (
          <>Catat jumlah yang baru masuk ke dapur. Kalau menerima <strong>1 L espresso concentrate</strong>, cukup isi <strong>1</strong>.</>
        ) : (
          <>Satu batch Americano menghasilkan <strong>8 gelas</strong>. Untuk menjual semuanya, siapkan 8 cup dan 8 tutup.</>
        )}</p>
      ) : index === 1 ? (
        <p className={styles.note}>Sebelum jualan, catat modal tunai lewat <strong>Pengaturan → Ringkasan hari ini → Mulai hari</strong>. Di Kasir, pilih <strong>Catat tunai</strong> atau <strong>Catat QRIS</strong> setelah pelanggan membayar.</p>
      ) : (
        <p className={styles.note}>Di <strong>Laporan</strong>, cek struk dan menu terlaris. Selesai jualan, buka <strong>Pengaturan → Tutup hari</strong> untuk menghitung stok dan mencocokkan tunai serta QRIS.</p>
      )}
      {saveError && <p className={styles.error} role="alert">{saveError}</p>}
      {saving && <p className={styles.status} role="status">Menyimpan…</p>}
      <div className={styles.actions}>
        {first && <button type="button" className={styles.formAction} disabled={saving} onClick={() => onOpenStockAction(stockAction)}
          aria-label={stockAction === "receive" ? "Terima barang" : "Catat produksi"} aria-describedby={formLabelId}>
          <small id={formLabelId}>Formulir stok</small>
          <span>{stockAction === "receive" ? "Terima barang" : "Catat produksi"} <span aria-hidden="true">→</span></span>
        </button>}
        {index > 0 && <button type="button" className={styles.back} disabled={saving} onClick={() => changeStep(index - 1)}>Kembali</button>}
        {last ? <>
          <button type="button" className={styles.secondary} onClick={() => void leave("return")} disabled={saving}>Selesai</button>
          <button type="button" className={styles.primary} onClick={() => void leave("stock")} disabled={saving}>Buka stok</button>
        </> : <button type="button" className={styles.primary} disabled={saving} onClick={() => changeStep(index + 1)}>Lanjut</button>}
      </div>
      <button type="button" className={styles.directoryLink} disabled={saving} onClick={() => setShowIntro(false)}>
        Lihat panduan per fitur
      </button>
    </section>
  );
}

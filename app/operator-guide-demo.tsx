"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./operator-guide-demo.module.css";

export type GuideDemoScene = "receive" | "produce" | "sale" | "close";

const scenes = {
  receive: {
    title: "Terima stok",
    captions: [
      "Stok dapur awalnya 0 cup. Kiriman pertama berisi 10 cup.",
      "Isi 10 di Jumlah diterima, lalu pilih Simpan stok masuk.",
      "Setelah disimpan, stok dapur pada contoh ini menjadi 10 cup.",
    ],
  },
  produce: {
    title: "Catat produksi",
    captions: [
      "Setelah Americano diracik, pilih minumannya.",
      "Isi 1 di Jumlah batch, lalu pilih Simpan produksi.",
      "Hasilnya 8 porsi. Siapkan juga 8 cup dan 8 tutup untuk menjual semuanya.",
    ],
  },
  sale: {
    title: "Kasir",
    captions: [
      "Pelanggan pesan satu Americano. Ketuk minumannya satu kali.",
      "Setelah pembayaran QRIS diterima, ketuk Catat QRIS.",
      "Satu gelas tercatat di Laporan. Sisa stok siap jual menjadi 7 gelas.",
    ],
  },
  close: {
    title: "Tutup hari",
    captions: [
      "Lihat penjualan di Laporan. Pada contoh ini, modal awal Rp0.",
      "Setelah hitung stok, cocokkan tunai fisik dan total QRIS di Tutup hari.",
      "Kedua jumlah cocok. Operator menyimpan penutupan hari.",
    ],
  },
} as const;

const paths = {
  cup: "M5 7h14M6 7l2 14h8l2-14M6 4h12M14 4l2-3",
  check: "m5 12 4 4 10-10",
  report: "M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3Zm4 5h6m-6 4h6",
  replay: "M4 9a8 8 0 1 1-.4 6M4 4v5h5",
  pause: "M9 5v14m6-14v14",
  play: "m8 5 11 7-11 7V5Z",
  arrow: "M5 12h14m-6-6 6 6-6 6",
};
function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className={styles.icon} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d={paths[name]} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function Tap() {
  return <i className={styles.tap} />;
}

function Item({ drink, detail, tapped = false }: { drink?: boolean; detail: string; tapped?: boolean }) {
  return <div className={styles.item}>
    {drink
      ? <Image className={styles.photo} src="/menu/americano.webp" alt="" width={44} height={44} />
      : <span className={styles.cupIcon}><Icon name="cup" /></span>}
    <div><strong>{drink ? "Americano" : "Cup 12 oz"}</strong><small>{detail}</small></div>
    {tapped && <Tap />}
  </div>;
}

function Field({ label, value }: { label: string; value: string }) {
  return <div className={styles.field}><span>{label}</span><b>{value}</b></div>;
}

function Action({ children }: { children: ReactNode }) {
  return <div className={styles.sampleAction}>{children}<Tap /></div>;
}

function Outcome({ title, children }: { title: string; children: ReactNode }) {
  return <div className={styles.result}>
    <div className={styles.resultHeading}><span><Icon name="check" /></span>{title}</div>
    {children}
  </div>;
}

function StockNumber({ values }: { values: readonly number[] }) {
  return <b className={styles.numberWindow}>
    <span className={styles.numberRoll}>{values.map(value => <span key={value}>{value}</span>)}</span>
  </b>;
}

function Screen({ scene, frame }: { scene: GuideDemoScene; frame: number }) {
  switch (scene) {
    case "receive":
      if (frame === 2) return <Outcome title="Stok masuk tersimpan">
        <div className={styles.total}><StockNumber values={[0, 10]} /> cup</div>
        <small>Stok dapur setelah disimpan</small>
      </Outcome>;
      return <>
        <Item detail={frame === 0 ? "Stok sebelum kiriman · 0 cup" : "Barang yang diterima"} tapped={frame === 0} />
        {frame === 0 ? <div className={styles.delivery}>Isi kiriman <strong>10 cup</strong></div>
          : <><Field label="Jumlah diterima" value="10" /><Action>Simpan stok masuk</Action></>}
      </>;
    case "produce":
      if (frame === 2) return <Outcome title="Produksi tersimpan">
        <div className={styles.total}><b>8</b> gelas Americano</div>
        <div className={styles.cups}>{Array.from({ length: 8 }, (_, i) =>
          <span key={i} style={{ animationDelay: `${i * 65}ms` }}><Icon name="cup" /></span>)}</div>
      </Outcome>;
      return <>
        <Item drink detail="Minuman yang diracik" tapped={frame === 0} />
        {frame === 0 ? <div className={styles.delivery}>Selesai diracik <strong>1 batch</strong></div>
          : <><Field label="Jumlah batch" value="1" /><Action>Simpan produksi</Action></>}
      </>;
    case "sale":
      if (frame === 2) return <Outcome title="Penjualan tercatat">
        <div className={styles.saleLine}><strong>1 Americano</strong><b>Rp8.000</b></div>
        <small>QRIS diterima · Sisa <StockNumber values={[8, 7]} /> gelas</small>
      </Outcome>;
      return <>
        <Item drink detail={frame === 0 ? "Rp8.000 · 8 gelas siap jual" : "1 gelas · Rp8.000"} tapped={frame === 0} />
        {frame === 0 ? <div className={styles.delivery}>Pesanan pelanggan <strong>1 gelas</strong></div>
          : <div className={styles.payments}><span>Catat tunai</span><Action>Catat QRIS</Action></div>}
      </>;
    case "close":
      if (frame === 2) return <Outcome title="Hari ditutup">
        <div className={styles.total}><b>Rp0</b> selisih</div>
        <small>Tunai dan QRIS sudah cocok.</small>
      </Outcome>;
      return <>
        {frame === 0 && <strong className={styles.reportTitle}><Icon name="report" />Laporan penjualan</strong>}
        <Field label={frame === 0 ? "Penjualan tunai" : "Tunai aktual"} value="Rp16.000" />
        <Field label={frame === 0 ? "Penjualan QRIS" : "QRIS aktual"} value="Rp8.000" />
        {frame === 1 && <Action>Simpan tutup hari</Action>}
      </>;
  }
}

export function OperatorGuideDemo({ scene }: { scene: GuideDemoScene }) {
  const [frame, setFrame] = useState(0);
  const [running, setRunning] = useState(false);
  const [manual, setManual] = useState(false);
  const [inView, setInView] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const figure = useRef<HTMLElement>(null);
  const end = frame === 2;
  const playing = running && inView && tabVisible && !end && !manual;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setManual(motion.matches);
      setRunning(!motion.matches);
    };
    const visibility = () => setTabVisible(!document.hidden);
    update();
    visibility();
    motion.addEventListener("change", update);
    document.addEventListener("visibilitychange", visibility);
    const observer = new IntersectionObserver(([entry]) => setInView(entry.intersectionRatio >= 0.25), { threshold: 0.25 });
    if (figure.current) observer.observe(figure.current);
    return () => {
      motion.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", visibility);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setFrame(value => Math.min(value + 1, 2)), 2800);
    return () => window.clearTimeout(timer);
  }, [frame, playing]);

  function control() {
    if (end) {
      setFrame(0);
      setRunning(!manual);
    } else if (manual) {
      setFrame(frame + 1);
    } else {
      setRunning(!running);
    }
  }

  const controlLabel = end ? "Putar ulang" : manual ? "Langkah berikutnya" : running ? "Jeda" : "Lanjutkan animasi";
  const controlIcon = end ? "replay" : manual ? "arrow" : running ? "pause" : "play";
  return <figure ref={figure} aria-label="Contoh animasi" className={styles.demo} data-scene={scene} data-frame={frame + 1} data-paused={!playing}>
    <div className={styles.bar}>
      <span className={styles.previewLabel}><i />Simulasi · Data contoh</span>
      <span className={styles.frameCount} aria-label={`Adegan ${frame + 1} dari 3`}>{frame + 1} / 3</span>
    </div>
    <div className={styles.stage} aria-hidden="true">
      <div className={styles.panel}>
        <div className={styles.panelTop}>{scenes[scene].title}</div>
        <div key={frame} className={styles.miniScreen}><Screen scene={scene} frame={frame} /></div>
      </div>
    </div>
    <figcaption className={styles.footer}>
      <span className={styles.caption} aria-live={manual || !running ? "polite" : "off"}>{scenes[scene].captions[frame]}</span>
      <div className={styles.controls}>
        <div className={styles.progress} aria-hidden="true">{[0, 1, 2].map(i => <i key={i} data-current={i <= frame} />)}</div>
        <div className={styles.buttons}>
          {!manual && !running && !end && <button type="button" className={styles.control} onClick={() => setFrame(frame + 1)}
            aria-label="Langkah berikutnya"><Icon name="arrow" /></button>}
          <button type="button" onClick={control} className={styles.control}><Icon name={controlIcon} />{controlLabel}</button>
        </div>
      </div>
    </figcaption>
  </figure>;
}

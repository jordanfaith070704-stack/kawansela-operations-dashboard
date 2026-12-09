"use client";

import { useState } from "react";
import { GuideDialog, GuideVideo } from "./guide-dialog";
import { OperatorCoachGuide } from "./operator-coach-guide";
import type { CoachTool } from "./coach-tools";
import styles from "./operator-feature-guide.module.css";

type Lesson = { title: string; steps: string[] };
type Guide = { name: string; hint: string; transcript: string[]; lessons: Record<string, Lesson> };

const guides = {
  kasir: {
    name: "Kasir", hint: "Catat pesanan tunai atau QRIS",
    transcript: [
      "Ketuk menu yang dipesan. Ketuk lagi untuk menambah satu gelas.",
      "Periksa jumlah gelas dan total pesanan.",
      "Setelah pembayaran diterima, pilih Catat tunai atau Catat QRIS.",
    ],
    lessons: {
      sale: {
        title: "Catat penjualan",
        steps: [
          "Ketuk setiap minuman sesuai pesanan pelanggan. Periksa jumlah gelas di pesanan.",
          "Cocokkan total dengan uang yang diterima. Untuk QRIS, tunggu pembayaran berhasil.",
          "Ketuk Catat tunai atau Catat QRIS sekali. Lihat hasilnya di Riwayat struk pada Laporan.",
        ],
      },
      availability: {
        title: "Mengapa jumlah siap jual berbeda?",
        steps: [
          "Buka Stok untuk melihat minuman yang sudah dibuat.",
          "Lihat jumlah cup dan tutup di Bahan & kemasan. Satu penjualan memakai satu cup dan satu tutup.",
          "Catat barang yang benar-benar datang atau batch yang selesai dibuat. Kasir memperbarui jumlah siap jual.",
        ],
      },
    },
  },
  stok: {
    name: "Stok dapur", hint: "Terima barang, buat dan kelola batch",
    transcript: [
      "Lihat stok saat ini dan jumlah yang terjual hari ini.",
      "Buka Bahan & kemasan, lalu pilih Terima stok.",
      "Pilih barang dan isi jumlah yang baru diterima sebelum menyimpan.",
    ],
    lessons: {
      read: {
        title: "Baca stok minuman",
        steps: [
          "Stok saat ini menunjukkan berapa gelas minuman yang sudah disiapkan dan masih tersisa. Terjual hari ini menunjukkan gelas yang sudah dibeli pelanggan.",
          "Cari nama minuman untuk melihat jumlah batch, sisa gelas, dan gelas terjual.",
          "Jika cup atau tutup menipis, lihat angka siap dijual di bawah ringkasan.",
        ],
      },
      receive: {
        title: "Terima barang di dapur",
        steps: [
          "Buka Bahan & kemasan → Terima stok. Pilih bahan atau kemasan yang datang.",
          "Isi jumlah yang baru diterima sesuai satuan di layar. Untuk 1 L espresso concentrate, isi 1 pada satuan liter.",
          "Jika ada nota, isi total harga beli untuk jumlah tersebut. Periksa lalu simpan stok masuk.",
        ],
      },
      produce: {
        title: "Buat batch minuman",
        steps: [
          "Setelah minuman selesai diracik, buka Stok → Minuman lalu pilih Catat produksi.",
          "Pilih resep dan isi jumlah batch yang dibuat. Contohnya, 1 batch Americano berisi 8 gelas ukuran 150 mL.",
          "Simpan produksi. Cek tambahan gelas di stok minuman dan ketersediaan cup serta tutup.",
        ],
      },
      manage: {
        title: "Koreksi atau keluarkan batch",
        steps: [
          "Buka Minuman → Kelola batch. Gunakan Ubah stok batch untuk mencocokkan catatan dengan stok yang benar-benar tersedia.",
          "Untuk sisa yang harus dibuang, pilih Keluarkan batch dan tandai semua batch yang ingin dikeluarkan.",
          "Periksa pilihan dan alasannya sebelum menyimpan. Semua sisa dari batch terpilih akan tercatat terbuang.",
        ],
      },
    },
  },
  laporan: {
    name: "Laporan", hint: "Lihat menu terlaris dan periksa struk",
    transcript: [
      "Pilih periode penjualan.",
      "Lihat menu terlaris dan jumlah gelas terjual.",
      "Buka Riwayat struk untuk memeriksa pesanan.",
    ],
    lessons: {
      sales: {
        title: "Baca penjualan",
        steps: [
          "Pilih Hari ini, 7 hari, atau Bulan ini sesuai periode yang ingin dilihat.",
          "Baca omzet dan jumlah gelas. Menu terlaris mengurutkan minuman berdasarkan gelas yang terjual.",
          "Buka Pembayaran dan grafik untuk melihat pembagian tunai dan QRIS.",
        ],
      },
      receipt: {
        title: "Koreksi metode bayar",
        steps: [
          "Buka Riwayat struk, cari transaksi, lalu pilih struknya.",
          "Jika salah memilih tunai atau QRIS, pilih Koreksi metode bayar. Periksa metode pengganti dan isi alasan.",
          "Simpan koreksi. Jumlah minuman tetap sama. Untuk hari yang sudah ditutup, minta bantuan Master.",
        ],
      },
    },
  },
  coach: {
    name: "Kawan Coach", hint: "Hitung HPP, target, laba dan kebutuhan stok",
    transcript: [],
    lessons: {},
  },
  pengaturan: {
    name: "Pengaturan", hint: "Ubah harga jual, mulai dan tutup hari",
    transcript: [
      "Buka Pengaturan → Ubah harga jual.",
      "Pilih minuman yang ingin diubah.",
      "Masukkan harga baru dan simpan agar berlaku untuk penjualan berikutnya di lokasi ini.",
    ],
    lessons: {
      price: {
        title: "Ubah harga di Kasir",
        steps: [
          "Buka Ubah harga jual, lalu pilih menu.",
          "Isi harga jual baru per gelas dalam rupiah. Periksa digitnya sebelum menyimpan.",
          "Setelah tersimpan, Kasir memakai harga baru untuk transaksi berikutnya di lokasi ini.",
        ],
      },
      opening: {
        title: "Mulai hari dan catat kas",
        steps: [
          "Buka Ringkasan hari ini dan periksa tanggal operasional.",
          "Isi modal tunai awal sesuai uang fisik. Jika tidak ada uang awal, isi 0, lalu ketuk Mulai hari.",
          "Gunakan catatan kas untuk uang lain yang masuk atau keluar. Penjualan tunai dicatat melalui Kasir.",
        ],
      },
      close: {
        title: "Tutup hari",
        steps: [
          "Buka Tutup hari. Lakukan pemeriksaan harian pada item yang diminta. Pilih pemeriksaan lengkap saat perlu menghitung semua item.",
          "Hitung uang tunai fisik dan cek QRIS. Isi hasil yang sebenarnya, lalu periksa selisih.",
          "Setelah stok dan pembayaran diperiksa, simpan penutupan hari.",
        ],
      },
      recipe: {
        title: "Lihat resep",
        steps: [
          "Pilih Resep minuman, lalu ketuk menu yang akan diracik.",
          "Ikuti takaran pada versi resep aktif.",
          "Setelah selesai, catat jumlah batch yang dibuat di Stok → Minuman.",
        ],
      },
    },
  },
} satisfies Record<string, Guide>;

type Feature = keyof typeof guides;
type GuideSelection = { feature: Feature; lesson?: string };
const featureIcons = {
  kasir: "M5 3h14v8H5z M5 13h14l2 5v3H3v-3z M8 17h3 M15 17h2",
  stok: "m3 7 9-4 9 4-9 4Z M3 7v10l9 4 9-4V7 M12 11v10",
  laporan: "M5 3h14v18l-4-2-3 2-3-2-4 2Z M8 7h8 M8 11h4 M8 15h6",
  coach: "M3 17V6l9-3 9 3v11l-9-3z M12 3v11 M5 20l7-3 7 3",
} as const;
const primaryFeatures = ["kasir", "stok", "laporan", "coach"] as const;

export function guideForPage(view: string, tool?: CoachTool, supplies?: boolean): GuideSelection | null {
  switch (view) {
    case "Kasir": return { feature: "kasir" };
    case "Stok": return { feature: "stok", lesson: supplies ? "receive" : "read" };
    case "Produksi": return { feature: "stok", lesson: "produce" };
    case "Penjualan": return { feature: "laporan" };
    case "Kawan Coach": return { feature: "coach", lesson: tool };
    case "Pengaturan": return { feature: "pengaturan" };
    case "Harga jual": return { feature: "pengaturan", lesson: "price" };
    case "Hari Ini": return { feature: "pengaturan", lesson: "opening" };
    case "Tutup Hari": return { feature: "pengaturan", lesson: "close" };
    case "Resep": return { feature: "pengaturan", lesson: "recipe" };
    default: return null;
  }
}

type DialogProps = { selection: GuideSelection; onClose: () => void };

function FeatureDialog({ selection, onClose }: DialogProps) {
  if (selection.feature === "coach") {
    return <OperatorCoachGuide initialTool={selection.lesson} onClose={onClose} />;
  }
  return <GeneralGuide selection={selection} onClose={onClose} />;
}

function GeneralGuide({ selection, onClose }: DialogProps) {
  const guide: Guide = guides[selection.feature];
  const [lessonKey, setLessonKey] = useState(selection.lesson ?? Object.keys(guide.lessons)[0]);
  const lesson = guide.lessons[lessonKey] ?? Object.values(guide.lessons)[0];
  return (
    <GuideDialog title={`Panduan ${guide.name}`} onClose={onClose}>
      <GuideVideo name={guide.name} file={selection.feature} transcript={guide.transcript} />
      <label className={styles.choose}>Cara memakai fitur
        <select value={lessonKey} onChange={event => setLessonKey(event.target.value)}>
          {Object.entries(guide.lessons).map(([key, item]) => <option key={key} value={key}>{item.title}</option>)}
        </select>
      </label>
      <ol className={styles.steps} key={lessonKey} aria-label={lesson.title}>
        {lesson.steps.map(step => <li key={step}>{step}</li>)}
      </ol>
    </GuideDialog>
  );
}

export function PageHelp({ selection }: { selection: GuideSelection }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className={styles.help} type="button" aria-label="Panduan halaman ini" aria-haspopup="dialog"
      onClick={() => setOpen(true)}>Panduan <span aria-hidden="true">?</span></button>
    {open && <FeatureDialog selection={selection} onClose={() => setOpen(false)} />}
  </>;
}

export function GuideDirectory({ onIntro, pending }: { onIntro: () => void; pending: boolean }) {
  const [opened, setOpened] = useState<Feature | null>(null);
  return (
    <section className={styles.directory} aria-label="Panduan per fitur">
      <p>Pilih fitur untuk menonton panduan singkat.</p>
      <ul aria-label="Empat panduan utama">{primaryFeatures.map(feature => <li key={feature}>
        <button className={styles.feature} data-feature={feature} type="button" onClick={() => setOpened(feature)}
          aria-label={`Panduan ${guides[feature].name}`} aria-haspopup="dialog">
          <svg className={styles.featureIcon} aria-hidden="true" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d={featureIcons[feature]} />
          </svg>
          <span><strong>Panduan {guides[feature].name}</strong><small>{guides[feature].hint}</small></span>
        </button>
      </li>)}</ul>
      <div className={styles.more}>
        <button type="button" className={styles.intro} aria-haspopup="dialog" onClick={() => setOpened("pengaturan")}>
          Panduan Pengaturan
        </button>
        <button type="button" className={styles.intro} onClick={onIntro}>
          {pending ? "Lanjutkan panduan awal" : "Lihat panduan awal"}
        </button>
      </div>
      {opened && <FeatureDialog selection={{ feature: opened }} onClose={() => setOpened(null)} />}
    </section>
  );
}

"use client";

import { useEffect, useId, useRef, useState } from "react";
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
    transcript: [
      "Buka Hitung HPP dan pilih menu.",
      "Sesuaikan harga jual simulasi untuk melihat perubahan margin per gelas.",
      "Buka Target gelas untuk memperkirakan kebutuhan penjualan.",
    ],
    lessons: {
      hpp: {
        title: "Hitung HPP dan coba harga",
        steps: [
          "Buka Hitung HPP. Pilih resep lokasi atau mulai racikan baru, lalu periksa biaya bahan dan kemasan per gelas.",
          "Ubah harga jual dalam simulasi untuk melihat perubahan margin. Simulasi ini berlaku di Coach.",
          "Untuk menerapkan harga ke Kasir, gunakan Pengaturan → Ubah harga jual.",
        ],
      },
      target: {
        title: "Target gelas untuk beberapa menu",
        steps: [
          "Di Hitung HPP, buka Target gelas. Isi target bersih, biaya usaha lain, dan jumlah hari jualan.",
          "Pilih Rata-rata Kasir untuk memakai riwayat penjualan. Menu yang lebih sering terjual mendapat bobot lebih besar dalam rata-rata harga jual dan HPP.",
          "Pilih Simulasi menu dan isi perkiraan gelas per menu per hari untuk mencoba komposisi lain. Bandingkan target gelas dengan laju penjualan sebelum menambah produksi.",
        ],
      },
      cash: {
        title: "Arus kas",
        steps: [
          "Buka Arus kas untuk melihat hasil tujuh hari yang sudah selesai.",
          "Periksa laba kotor, pengeluaran, dan saran penggunaan uang usaha. Jika HPP belum lengkap, lengkapi harga beli untuk pembelian berikutnya.",
          "Sebelum mempertimbangkan ambil laba, pastikan biaya dan tagihan tertutup serta dana belanja berikutnya sudah disisihkan.",
        ],
      },
      menus: {
        title: "Tren menu",
        steps: [
          "Buka Tren menu dan pilih Hari ini atau 7 hari terakhir. Lihat menu terlaris dan jam paling ramai di lokasi.",
          "Untuk melihat pola satu minuman, pilih menunya di grafik. Ketuk hari tertentu untuk melihat menu yang terjual saat itu.",
          "Bandingkan jumlah gelas dan margin per gelas sebelum menambah produksi. Tanda — pada grafik harian berarti belum ada aktivitas yang tercatat.",
        ],
      },
      stock: {
        title: "Saran stok dapur",
        steps: [
          "Buka Stok dapur di Kawan Coach. Cek gelas yang tersedia dan penjualan hari ini.",
          "Baca saran belanja, produksi, atau menunda batch berdasarkan pemakaian yang tercatat.",
          "Sebelum belanja atau meracik, cocokkan stok fisik dengan catatan dapur.",
        ],
      },
    },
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
const featureOrder: Feature[] = ["kasir", "stok", "laporan", "coach", "pengaturan"];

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

function FeatureDialog({ selection, onClose }: { selection: GuideSelection; onClose: () => void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const titleId = useId();
  const guide: Guide = guides[selection.feature];
  const [lessonKey, setLessonKey] = useState(selection.lesson ?? Object.keys(guide.lessons)[0]);
  const [videoError, setVideoError] = useState(false);
  const lesson = guide.lessons[lessonKey] ?? Object.values(guide.lessons)[0];
  const path = "/panduan/" + selection.feature;

  useEffect(() => {
    const dialog = panel.current;
    const media = player.current;
    const origin = document.activeElement;
    dialog?.showModal();
    return () => {
      media?.pause();
      dialog?.close();
      if (origin instanceof HTMLElement) origin.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={panel} className={styles.dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <div className={styles.head}>
        <h2 id={titleId}>Panduan {guide.name}</h2>
        <button className={styles.back} type="button" onClick={onClose}>Kembali</button>
      </div>
      <video ref={player} className={styles.video} controls playsInline preload="metadata"
        aria-label={`Video panduan ${guide.name}`} poster={path + ".webp"} src={path + ".mp4"}
        onError={() => setVideoError(true)} />
      {videoError && <p role="status">Video belum bisa diputar. Baca langkahnya di bawah.</p>}
      <details className={styles.transcript}>
        <summary>Teks video</summary>
        <ol>{guide.transcript.map(step => <li key={step}>{step}</li>)}</ol>
      </details>
      <label className={styles.choose}>Cara memakai fitur
        <select value={lessonKey} onChange={event => setLessonKey(event.target.value)}>
          {Object.entries(guide.lessons).map(([key, item]) => <option key={key} value={key}>{item.title}</option>)}
        </select>
      </label>
      <ol className={styles.steps} key={lessonKey} aria-label={lesson.title}>
        {lesson.steps.map(step => <li key={step}>{step}</li>)}
      </ol>
    </dialog>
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
      <ul>{featureOrder.map(feature => <li key={feature}>
        <button className={styles.feature} type="button" onClick={() => setOpened(feature)} aria-haspopup="dialog">
          <span className={styles.play} aria-hidden="true">▶</span>
          <span><strong>{guides[feature].name}</strong><small>{guides[feature].hint}</small></span>
        </button>
      </li>)}</ul>
      <button type="button" className={styles.intro} onClick={onIntro}>
        {pending ? "Lanjutkan panduan awal" : "Lihat panduan awal"}
      </button>
      {opened && <FeatureDialog selection={{ feature: opened }} onClose={() => setOpened(null)} />}
    </section>
  );
}

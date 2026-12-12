"use client";

import { useEffect, useRef, useState } from "react";
import { stockGuideFilms, type StockGuideFilm } from "./stock-guide-films";
import { GuideDialog, GuideVideo } from "./guide-dialog";
import { OperatorCoachGuide } from "./operator-coach-guide";
import type { CoachTool } from "./coach-tools";
import styles from "./operator-feature-guide.module.css";

type Lesson = {
  title: string;
  steps: string[];
  film: { file: string; transcript: readonly string[] };
};
type Guide = { name: string; hint: string; lessons: Record<string, Lesson> };

const guides = {
  kasir: {
    name: "Kasir", hint: "Catat pesanan tunai atau QRIS",
    lessons: {
      sale: {
        title: "Catat penjualan",
        film: {
          file: "kasir",
          transcript: [
            "Ketuk menu yang dipesan. Ketuk lagi untuk menambah satu gelas.",
            "Periksa jumlah gelas dan total pesanan.",
            "Setelah pembayaran diterima, pilih Catat tunai atau Catat QRIS.",
          ],
        },
        steps: [
          "Ketuk setiap minuman sesuai pesanan pelanggan. Periksa jumlah gelas di pesanan.",
          "Cocokkan total dengan uang yang diterima. Untuk QRIS, tunggu pembayaran berhasil.",
          "Ketuk Catat tunai atau Catat QRIS sekali. Lihat hasilnya di Riwayat struk pada Laporan.",
        ],
      },
      availability: {
        title: "Mengapa jumlah siap jual berbeda?",
        film: {
          file: "stok-siap-jual",
          transcript: [
            "Pada contoh ini, tersedia 8 porsi Americano, 18 cup, dan 3 tutup.",
            "Karena tersisa 3 tutup, Kasir menampilkan 3 gelas siap dijual. Ketuk Cek kemasan untuk membuka stok dapur.",
            "Periksa jumlah tutup cup yang tersisa. Saat kiriman sampai, pilih Terima stok.",
          ],
        },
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
    lessons: {
      read: {
        title: "Baca stok minuman",
        film: stockGuideFilms.read,
        steps: [
          "Stok saat ini menunjukkan berapa gelas minuman yang sudah disiapkan dan masih tersisa. Terjual hari ini menunjukkan gelas yang sudah dibeli pelanggan.",
          "Cari nama minuman untuk melihat jumlah batch, sisa gelas, dan gelas terjual.",
          "Jika cup atau tutup menipis, lihat angka siap dijual di bawah ringkasan.",
        ],
      },
      receive: {
        title: "Terima barang di dapur",
        film: stockGuideFilms.receive,
        steps: [
          "Buka Bahan & kemasan → Terima stok. Pilih bahan atau kemasan yang datang.",
          "Isi jumlah yang baru diterima sesuai satuan di layar. Untuk 1 L espresso concentrate, isi 1 pada satuan liter.",
          "Jika ada nota, isi total harga beli untuk jumlah tersebut. Periksa lalu simpan stok masuk.",
        ],
      },
      produce: {
        title: "Buat batch minuman",
        film: stockGuideFilms.produce,
        steps: [
          "Setelah minuman selesai diracik, buka Stok → Minuman lalu pilih Catat produksi.",
          "Pilih resep dan isi jumlah batch yang dibuat. Contohnya, 1 batch Americano berisi 8 gelas ukuran 150 mL.",
          "Simpan produksi. Cek tambahan gelas di stok minuman dan ketersediaan cup serta tutup.",
        ],
      },
      manage: {
        title: "Koreksi atau keluarkan batch",
        film: stockGuideFilms.manage,
        steps: [
          "Buka Minuman → Kelola batch. Gunakan Ubah stok batch untuk mencocokkan catatan dengan stok yang benar-benar tersedia.",
          "Jika muncul pengingat kedaluwarsa, ketuk Buang batch kedaluwarsa dan periksa daftarnya. Untuk alasan lain, gunakan Keluarkan batch dan pilih batch yang sesuai.",
          "Periksa pilihan dan alasannya sebelum menyimpan. Semua sisa dari batch terpilih akan tercatat terbuang.",
        ],
      },
    },
  },
  laporan: {
    name: "Laporan", hint: "Lihat menu terlaris dan periksa struk",
    lessons: {
      sales: {
        title: "Baca penjualan",
        film: {
          file: "laporan",
          transcript: [
            "Pilih periode penjualan.",
            "Lihat menu terlaris dan jumlah gelas terjual.",
            "Buka Riwayat struk untuk memeriksa pesanan.",
          ],
        },
        steps: [
          "Pilih Hari ini, 7 hari, atau Bulan ini sesuai periode yang ingin dilihat.",
          "Baca omzet dan jumlah gelas. Menu terlaris mengurutkan minuman berdasarkan gelas yang terjual.",
          "Buka Pembayaran dan grafik untuk melihat pembagian tunai dan QRIS.",
        ],
      },
      receipt: {
        title: "Koreksi metode bayar",
        film: {
          file: "koreksi-bayar",
          transcript: [
            "Buka Laporan → Riwayat struk dan pilih struk dua Kopi susu senilai Rp24.000.",
            "Pilih Koreksi metode bayar. Pada contoh ini, struk tercatat tunai dan pelanggan sebenarnya membayar lewat QRIS. Isi alasannya.",
            "Ketuk Simpan sebagai QRIS. Periksa perubahan Tunai → QRIS pada riwayat koreksi.",
          ],
        },
        steps: [
          "Buka Riwayat struk, cari transaksi, lalu pilih struknya.",
          "Jika salah memilih tunai atau QRIS, pilih Koreksi metode bayar. Periksa metode pengganti dan isi alasan.",
          "Simpan koreksi. Jumlah minuman tetap sama. Untuk hari yang sudah ditutup, minta bantuan Master.",
        ],
      },
    },
  },
  coach: {
    name: "Coach", hint: "Hitung HPP, target, laba dan kebutuhan stok",
    lessons: {},
  },
  pengaturan: {
    name: "Pengaturan", hint: "Ubah harga jual, mulai dan tutup hari",
    lessons: {
      price: {
        title: "Ubah harga di Kasir",
        film: {
          file: "pengaturan",
          transcript: [
            "Buka Pengaturan → Ubah harga jual.",
            "Pilih minuman yang ingin diubah.",
            "Masukkan harga baru dan simpan agar berlaku untuk penjualan berikutnya di lokasi ini.",
          ],
        },
        steps: [
          "Buka Ubah harga jual, lalu pilih menu.",
          "Isi harga jual baru per gelas dalam rupiah. Periksa digitnya sebelum menyimpan.",
          "Setelah tersimpan, Kasir memakai harga baru untuk transaksi berikutnya di lokasi ini.",
        ],
      },
      opening: {
        title: "Mulai hari dan catat kas",
        film: {
          file: "mulai-hari",
          transcript: [
            "Buka Pengaturan → Ringkasan hari ini untuk memulai hari.",
            "Isi modal tunai awal. Pada contoh ini tersedia Rp50.000. Ketuk Mulai hari.",
            "Pilih Pengeluaran dan isi Rp10.000 untuk beli es batu. Ketuk Simpan catatan, lalu periksa riwayat kas.",
          ],
        },
        steps: [
          "Buka Ringkasan hari ini dan periksa tanggal operasional.",
          "Isi modal tunai awal sesuai uang fisik. Jika tidak ada uang awal, isi 0, lalu ketuk Mulai hari.",
          "Gunakan catatan kas untuk uang lain yang masuk atau keluar. Penjualan tunai dicatat melalui Kasir.",
        ],
      },
      audit: {
        title: "Audit stok mingguan",
        film: {
          file: "audit-stok",
          transcript: [
            "Buka Audit stok mingguan di Pengaturan sebelum menutup hari, lalu ketuk Hitung fisik.",
            "Pilih Pemeriksaan lengkap. Dalam contoh ini, sistem mencatat 10 cup dan yang dihitung 9. Selisihnya kurang 1 cup.",
            "Isi semua bahan dan kemasan. Periksa selisih dan pilih Simpan hasil hitung.",
          ],
        },
        steps: [
          "Buka Pengaturan → Audit stok mingguan sebelum Tutup Hari. Ketuk Hitung fisik dan pilih Pemeriksaan lengkap.",
          "Isi sisa tiap bahan dan kemasan sesuai satuannya. Misalnya, isi 1 untuk 1 liter espresso concentrate. Kalau habis, isi 0.",
          "Cek selisih dan ketuk Simpan hasil hitung. Sisa minuman yang sudah diracik dihitung terpisah di Tutup Hari.",
        ],
      },
      close: {
        title: "Tutup hari",
        film: {
          file: "rekonsiliasi",
          transcript: [
            "Di Kasir, ketuk Tutup hari lalu Rekonsiliasi stok. Isi sisa di wadah per menu. Dalam contoh ini Americano tersisa 3 porsi dan kopi susu habis.",
            "Hitung tunai fisik termasuk modal awal. Pada contoh ini, jumlahnya Rp66.000. Periksa laporan penyedia QRIS dan isi Rp24.000 sesuai pembayaran yang tercatat.",
            "Ketuk Simpan tutup hari dan periksa konfirmasi “Penutupan sudah tercatat”.",
          ],
        },
        steps: [
          "Di Kasir atau Pengaturan, ketuk Tutup hari → Rekonsiliasi stok. Isi Realisasi sesuai sisa di wadah untuk setiap menu, termasuk jika Stok sistem 0. Untuk wadah penuh, ketuk +1 batch. Kalau habis, tekan Habis (0).",
          "Ketuk Lanjut ke tunai & QRIS. Isi uang di laci termasuk modal dan total laporan QRIS sebelum biaya. Kalau modal awal belum tercatat, masukkan jumlah saat mulai jualan.",
          "Periksa selisih dan tulis alasannya jika ada selisih kas. Ketuk Simpan tutup hari. Hasil hitung minuman tersimpan sebagai catatan. Koreksi jumlah batch dilakukan di Stok.",
        ],
      },
      recipe: {
        title: "Lihat resep",
        film: {
          file: "lihat-resep",
          transcript: [
            "Buka Pengaturan → Resep minuman.",
            "Pilih Americano untuk melihat resep aktif. Pada contoh ini, versi 3 menghasilkan 1.200 mL atau 8 gelas masing-masing 150 mL.",
            "Baca bahan dan urutan produksinya. Ketuk Kembali ke daftar resep untuk melihat minuman lain.",
          ],
        },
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
    case "Coach": return { feature: "coach", lesson: tool };
    case "Pengaturan": return { feature: "pengaturan" };
    case "Harga jual": return { feature: "pengaturan", lesson: "price" };
    case "Hari Ini": return { feature: "pengaturan", lesson: "opening" };
    case "Audit stok": return { feature: "pengaturan", lesson: "audit" };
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
  if (selection.feature === "stok") {
    return <StockGuide selection={selection} onClose={onClose} />;
  }
  return <GeneralGuide selection={selection} onClose={onClose} />;
}

const stockChoices: StockGuideFilm[] = ["produce", "receive", "read", "manage"];

function StockGuide({ selection, onClose }: DialogProps) {
  const [topic, setTopic] = useState<StockGuideFilm | null>(() =>
    selection.lesson && Object.hasOwn(stockGuideFilms, selection.lesson) ? selection.lesson as StockGuideFilm : null
  );
  const nav = useRef<HTMLElement>(null);
  const returning = useRef<StockGuideFilm | null>(null);
  const film = topic ? stockGuideFilms[topic] : null;
  useEffect(() => {
    if (!topic && returning.current) {
      nav.current?.querySelector<HTMLButtonElement>(`[data-topic="${returning.current}"]`)?.focus({ preventScroll: true });
      returning.current = null;
    }
  }, [topic]);

  return (
    <GuideDialog title={film ? `Panduan ${film.name}` : "Panduan Stok dapur"}
      closeLabel={topic ? "Tutup" : "Kembali"} onClose={onClose}>
      {topic && film ? (
        <>
          <button data-ui="back" className={styles.topicBack} type="button" onClick={() => {
            returning.current = topic;
            setTopic(null);
          }}><span aria-hidden="true">←</span> Kembali ke Stok dapur</button>
          <GuideVideo key={film.file} {...film} />
          <ol className={styles.steps} aria-label={film.name}>
            {guides.stok.lessons[topic].steps.map(step => <li key={step}>{step}</li>)}
          </ol>
        </>
      ) : (
        <>
          <nav ref={nav} className={styles.stockChoices} aria-label="Video panduan stok dapur">
            {stockChoices.map(choice => (
              <button className={styles.feature} data-feature={{ produce: "kasir", receive: "stok", read: "laporan", manage: "coach" }[choice]}
                key={choice} data-topic={choice} type="button" onClick={() => setTopic(choice)}>
                <span aria-hidden="true" className={styles.playFilm}>▶</span>
                <strong>{stockGuideFilms[choice].name}</strong>
              </button>
            ))}
          </nav>
        </>
      )}
    </GuideDialog>
  );
}

function GeneralGuide({ selection, onClose }: DialogProps) {
  const guide: Guide = guides[selection.feature];
  const [lessonKey, setLessonKey] = useState(selection.lesson ?? Object.keys(guide.lessons)[0]);
  const lesson = guide.lessons[lessonKey] ?? Object.values(guide.lessons)[0];
  const film = lesson.film;
  return (
    <GuideDialog title={`Panduan ${guide.name}`} onClose={onClose}>
      <label className={styles.choose}>Cara memakai fitur
        <select value={lessonKey} onChange={event => setLessonKey(event.target.value)}>
          {Object.entries(guide.lessons).map(([key, item]) => <option key={key} value={key}>{item.title}</option>)}
        </select>
      </label>
      <GuideVideo key={film.file} name={lesson.title} {...film} />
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

export function GuideDirectory() {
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
      </div>
      {opened && <FeatureDialog selection={{ feature: opened }} onClose={() => setOpened(null)} />}
    </section>
  );
}

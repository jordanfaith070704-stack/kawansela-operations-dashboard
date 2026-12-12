"use client";

import { useEffect, useRef, useState } from "react";
import { coachTools, type CoachTool } from "./coach-tools";
import { CoachToolGrid } from "./coach-tool-grid";
import { GuideDialog, GuideVideo } from "./guide-dialog";
import styles from "./operator-feature-guide.module.css";

type Lesson = { title: string; steps: string[] };
type VideoLesson = Lesson & { file: string; transcript: string[]; label?: string };

const topics: Record<CoachTool, VideoLesson[]> = {
  hpp: [
    {
      title: "Biaya per gelas dan harga jual",
      file: "hpp-biaya-gelas",
      label: "Biaya per gelas",
      transcript: [
        "Pilih Kopi susu di Biaya per gelas. Susu Rp20.000 per liter yang dipakai 100 mL per gelas memberi biaya Rp2.000.",
        "Geser harga jual simulasi dari Rp12.000 ke Rp13.000. Pada contoh ini HPP Rp4.200 dan margin Rp8.800 per gelas.",
      ],
      steps: [
        "Pilih resep lokasi atau mulai racikan baru. Periksa porsi bahan dan kemasan per gelas.",
        "Ubah harga jual simulasi untuk melihat perubahan margin. Jika ingin menerapkan harga ke Kasir, buka Pengaturan → Ubah harga jual.",
        "Di bawah isian, ketuk Kalkulasi ulang untuk mengecek HPP dari harga dan takaran yang sedang diisi.",
      ],
    },
    {
      title: "Target gelas per hari",
      file: "hpp-target-gelas",
      label: "Target gelas",
      transcript: [
        "Buka Target gelas. Pada contoh dari Kasir, target bersih Rp3.000.000 memerlukan 18 gelas per hari. Ketuk Ubah target untuk memakai jadwal 25 hari jualan.",
        "Di Dasar hitungan, pilih Simulasi menu untuk mencoba 8 gelas Kopi susu dan 12 Americano per hari.",
        "Untuk memakai angka sendiri, pilih Estimasi untung per gelas. Masukkan Rp4.000 per gelas. Target untuk 25 hari jualan menjadi 30 gelas per hari.",
      ],
      steps: [
        "Buka Target gelas. Angka besar menunjukkan berapa gelas yang perlu dijual per hari. Untuk mengganti nominal atau jumlah hari jualan, buka Ubah target.",
        "Buka Dasar hitungan → Hitung berdasarkan. Otomatis dari Kasir memakai harga jual dan HPP rata-rata per gelas terjual. Menu yang lebih laku mendapat bobot lebih besar. Simulasi menu memakai jumlah gelas yang kamu rencanakan.",
        "Jika memakai perkiraan sendiri, pilih Estimasi untung per gelas. Isi selisih harga jual dan HPP per gelas, lalu ketuk Kalkulasi ulang untuk melihat target harian sebelum menyimpan.",
      ],
    },
    {
      title: "Biaya usaha bulanan",
      file: "hpp-biaya-bulanan",
      label: "Biaya usaha bulanan",
      transcript: [
        "Di Target gelas, buka Biaya usaha bulanan, lalu pilih Tambah biaya.",
        "Tambahkan Transportasi Rp100.000 dan Sewa Rp200.000. Jumlahnya Rp300.000 per bulan.",
        "Dengan 26 hari jualan pada contoh ini, target naik dari 18 ke 20 gelas per hari. Ketuk Simpan target untuk menyimpan rincian.",
      ],
      steps: [
        "Di Target gelas, buka Biaya usaha bulanan. Ketuk Tambah biaya, lalu isi nama dan nominal per bulan.",
        "Ulangi untuk biaya lainnya. Periksa total biaya atau hapus baris yang tidak dipakai.",
        "Ketuk Kalkulasi ulang di bawah biaya untuk melihat target gelas per hari. Ketuk Simpan target untuk menyimpan rincian biaya.",
      ],
    },
  ],
  cash: [
    {
      title: "Putar modal atau ambil laba?",
      file: "coach-kas",
      transcript: [
        "Buka Arus kas dan periksa hasil minggu ini.",
        "Baca laba kotor dan pengeluaran yang tercatat.",
        "Periksa dana operasional serta cadangan belanja sebelum mengambil sebagian laba.",
      ],
      steps: [
        "Lihat hasil tujuh hari yang sudah selesai. Laba kotor berasal dari penjualan setelah refund struk, dikurangi HPP terjual.",
        "Jika HPP belum lengkap, catat harga beli saat menerima barang. Jika ada selisih, periksa Tutup Hari.",
        "Pertimbangkan mengambil sebagian laba bersih hanya setelah tagihan tertutup dan dana belanja berikutnya sudah disisihkan.",
      ],
    },
  ],
  menus: [
    {
      title: "Menu terlaris, jam dan hari ramai",
      file: "coach-tren",
      transcript: [
        "Buka Tren penjualan. Dalam 7 hari sampai kemarin, terjual 48 gelas. Americano paling laku dan jam paling ramai mulai pukul 09.00.",
        "Ketuk batang hari Minggu. Dari 12 gelas yang terjual, 10 di antaranya Americano dan 2 Kopi Susu Gula Aren.",
        "Ketuk Hari ini untuk melihat menu terlaris dan jam paling ramai hari ini.",
      ],
      steps: [
        "Pilih 7 hari terakhir untuk membandingkan hari sampai kemarin. Pilih Hari ini untuk melihat penjualan yang sedang berjalan.",
        "Ketuk Menu terlaris atau Jam paling ramai untuk melihat rinciannya. Di grafik harian, pilih satu hari untuk melihat menu yang terjual.",
        "Buka Bandingkan menu per minggu untuk melihat perubahan penjualan dan margin sebelum menambah produksi.",
      ],
    },
  ],
  stock: [
    {
      title: "Putuskan kapan menambah stok",
      file: "coach-stok",
      transcript: [
        "Lihat jumlah gelas minuman yang tersedia dan terjual hari ini.",
        "Baca jumlah batch setiap menu serta batas cup dan tutup.",
        "Bandingkan sisa dengan pemakaian harian. Gunakan Terima barang setelah kiriman sampai di dapur.",
      ],
      steps: [
        "Stok saat ini menunjukkan minuman yang masih ada. Baca sisa gelas, jumlah batch dan penjualan tiap menu.",
        "Siap dijual memperhitungkan ketersediaan cup dan tutup. Cek kemasan jika angka ini lebih kecil dari stok minuman.",
        "Baca saran belanja, produksi, atau menunda batch. Cocokkan dengan stok fisik dapur sebelum bertindak.",
      ],
    },
  ],
};

const todaySteps = [
  "Pada Hari ini, lihat jumlah gelas terjual dan omzet dalam rupiah. Angka 0 setelah data dimuat berarti belum ada penjualan tercatat.",
  "Menu terlaris menampilkan minuman yang paling banyak terjual. Tanda — pada menu ini berarti belum ada menu terlaris. Saat data masih dimuat, angka lain juga bisa tampil sebagai —.",
  "Siap dijual menunjukkan berapa gelas yang bisa dijual dari stok minuman, cup, dan tutup saat ini.",
  "Cek waktu pembaruan atau ketuk Perbarui data. Buka Lihat analisis hari ini untuk membaca laju penjualan dan saran stok.",
];
const todayTranscript = [
  "Di Coach, pilih Hari ini.",
  "Lihat gelas terjual, omzet, menu terlaris, dan sisa gelas siap dijual.",
  "Ketuk Lihat analisis hari ini untuk membandingkan penjualan dengan rata-rata pada jam yang sama.",
];

function Steps({ lesson }: { lesson: Lesson }) {
  return <ol className={styles.steps} aria-label={lesson.title}>
    {lesson.steps.map(step => <li key={step}>{step}</li>)}
  </ol>;
}

function CoachTopicLessons({ tool }: { tool: CoachTool }) {
  const lessons = topics[tool];
  const [index, setIndex] = useState(0);
  const lesson = lessons[index];
  return <>
    {lessons.length > 1 && (
      <div className={styles.hppChoices} role="group" aria-label="Pilih panduan Hitung HPP">
        {lessons.map((item, i) => (
          <button type="button" key={item.file} aria-pressed={i === index} onClick={() => setIndex(i)}>
            {item.label ?? item.title}
          </button>
        ))}
      </div>
    )}
    <GuideVideo key={lesson.file} name={lesson.title} file={lesson.file} transcript={lesson.transcript} />
    <section className={styles.singleLesson}>
      <h3>{lesson.title}</h3>
      <Steps lesson={lesson} />
    </section>
  </>;
}

export function OperatorCoachGuide({ initialTool, onClose }: { initialTool?: string; onClose: () => void }) {
  const [tool, setTool] = useState<CoachTool | null>(() =>
    initialTool && Object.hasOwn(coachTools, initialTool) ? initialTool as CoachTool : null
  );
  const [showToday, setShowToday] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const returning = useRef<CoachTool | null>(null);
  useEffect(() => {
    if (tool === null && returning.current) {
      content.current?.querySelector<HTMLButtonElement>(`[data-tool="${returning.current}"]`)?.focus({ preventScroll: true });
      returning.current = null;
    }
  }, [tool]);

  return (
    <GuideDialog title={tool ? `Panduan ${coachTools[tool].title}` : "Panduan Coach"}
      closeLabel={tool ? "Tutup" : "Kembali"} onClose={onClose}>
      <div ref={content}>
        {tool ? (
          <>
            <button data-ui="back" className={styles.topicBack} type="button" onClick={() => {
              returning.current = tool;
              setTool(null);
            }}><span aria-hidden="true">←</span> Kembali ke Coach</button>
            <CoachTopicLessons key={tool} tool={tool} />
          </>
        ) : (
          <>
            <CoachToolGrid onOpenTool={next => { setShowToday(false); setTool(next); }} />
            <details className={styles.topicLesson} open={showToday}
              onToggle={event => setShowToday(event.currentTarget.open)}>
              <summary>Cara membaca penjualan hari ini</summary>
              {showToday && <>
                <GuideVideo name="Penjualan hari ini" file="coach-hari-ini" transcript={todayTranscript} />
                <Steps lesson={{ title: "Ringkasan penjualan hari ini", steps: todaySteps }} />
              </>}
            </details>
          </>
        )}
      </div>
    </GuideDialog>
  );
}

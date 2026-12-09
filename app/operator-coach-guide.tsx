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
      ],
    },
    {
      title: "Target gelas untuk beberapa menu",
      file: "hpp-target-gelas",
      label: "Target gelas",
      transcript: [
        "Buka Target gelas. Isi target bersih Rp3.000.000 dan jadwal jualan 25 hari.",
        "Periksa Rata-rata Kasir, lalu pilih Simulasi menu. Coba 8 gelas Kopi susu dan 12 Americano per hari.",
        "Hasil contoh ini adalah 19 gelas per hari, dengan estimasi waktu 24 hari.",
      ],
      steps: [
        "Buka Target gelas, lalu isi target bersih bulanan dan jumlah hari jualan.",
        "Pilih Rata-rata Kasir untuk memakai riwayat. Menu yang lebih sering terjual mendapat bobot lebih besar dalam rata-rata harga dan HPP.",
        "Pilih Simulasi menu untuk mencoba jumlah gelas per menu per hari. Bandingkan perkiraan gelas yang bisa dijual dengan target harian.",
      ],
    },
    {
      title: "Biaya usaha bulanan",
      file: "hpp-biaya-bulanan",
      label: "Biaya usaha bulanan",
      transcript: [
        "Di Target gelas → Biaya usaha per bulan, pilih Tambah biaya.",
        "Tambahkan Transportasi Rp100.000 dan Sewa Rp200.000. Jumlahnya Rp300.000 per bulan.",
        "Periksa kembali target dan pilih Simpan simulasi untuk menyimpan rincian.",
      ],
      steps: [
        "Di Target gelas, cari Biaya usaha per bulan. Ketuk Tambah biaya, lalu pilih Sewa, Transportasi, atau Biaya lainnya.",
        "Isi nominal per bulan. Untuk Biaya lainnya, beri nama yang mudah dikenali. Periksa totalnya atau hapus baris yang tidak dipakai. Jika tidak ada biaya tambahan, biarkan daftarnya kosong.",
        "Ketuk Simpan simulasi untuk menyimpan target beserta rincian biaya.",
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
      title: "Baca grafik dan menu terlaris",
      file: "coach-tren",
      transcript: [
        "Pilih Hari ini atau 7 hari terakhir untuk melihat tren.",
        "Pada grafik harian, pilih menu atau ketuk hari untuk membuka penjualannya.",
        "Periksa menu terlaris dan jam paling ramai.",
      ],
      steps: [
        "Pilih Hari ini atau 7 hari terakhir. Lihat menu terlaris dan jam ramai sesuai waktu lokasi.",
        "Di grafik mingguan, gunakan Menu di grafik untuk memilih minuman. Ketuk satu hari untuk melihat menu yang terjual pada hari itu.",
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
            <button className={styles.topicBack} type="button" onClick={() => {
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

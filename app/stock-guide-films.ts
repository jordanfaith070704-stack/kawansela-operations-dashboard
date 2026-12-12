export const stockGuideFilms = {
  read: {
    name: "Baca stok minuman",
    file: "baca-stok",
    seconds: 15,
    transcript: [
      "Di Stok → Minuman, dua menu pada contoh ini menyisakan total 12 gelas. Hari ini terjual 5 gelas.",
      "Lihat baris Americano. Tersisa 8 gelas dan terjual 3 gelas.",
      "Perbarui angka lalu buka Bahan & kemasan. Pada contoh ini tersedia 2 L espresso concentrate.",
    ],
  },
  manage: {
    name: "Koreksi atau keluarkan batch",
    file: "kelola-batch",
    seconds: 27,
    transcript: [
      "Buka Stok → Minuman → Kelola batch.",
      "Ketuk Ubah stok batch dan pilih Americano. Pada contoh ini jumlah fisik 2 batch. Periksa, lalu Simpan stok.",
      "Ketuk Keluarkan batch → Pilih semua kedaluwarsa. Periksa 2 batch yang dipilih dan alasan Kedaluwarsa, lalu ketuk Keluarkan 2 batch.",
    ],
  },
  produce: {
    name: "Buat batch minuman",
    file: "buat-batch",
    seconds: 18,
    transcript: [
      "Setelah minuman selesai diracik, buka Stok → Minuman → Catat produksi.",
      "Pilih Americano dan isi Jumlah batch dengan 2. Pratinjau menunjukkan hasil 16 gelas Americano.",
      "Ketuk Simpan produksi. Pada contoh ini, 2 batch menambah stok sebanyak 16 gelas.",
    ],
  },
  receive: {
    name: "Terima barang",
    file: "terima-barang",
    seconds: 25,
    transcript: [
      "Di Stok → Bahan & kemasan, stok dapur pada contoh ini mulai dari 0 cup. Ketuk Terima stok.",
      "Pilih Cup 12 oz dan isi 10 pcs sesuai kiriman. Total harga beli bersifat opsional. Pada contoh ini, harga untuk kesepuluh cup adalah Rp6.000.",
      "Periksa kembali lalu ketuk Simpan stok masuk. Jumlah cup di dapur menjadi 10 pcs.",
    ],
  },
} as const;
export type StockGuideFilm = keyof typeof stockGuideFilms;

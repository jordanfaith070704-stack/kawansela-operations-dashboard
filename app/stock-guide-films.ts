export const stockGuideFilms = {
  produce: {
    name: "Buat batch minuman",
    file: "buat-batch",
    transcript: [
      "Setelah minuman selesai diracik, buka Stok → Minuman → Catat produksi.",
      "Pilih Americano dan isi Jumlah batch dengan 2. Pratinjau menunjukkan hasil 16 gelas Americano.",
      "Ketuk Simpan produksi. Pada contoh ini, 2 batch menambah stok sebanyak 16 gelas.",
    ],
  },
  receive: {
    name: "Terima barang",
    file: "terima-barang",
    transcript: [
      "Di Stok → Bahan & kemasan, stok dapur pada contoh ini mulai dari 0 cup. Ketuk Terima stok.",
      "Pilih Cup 12 oz dan isi 10 pcs sesuai kiriman. Total harga beli bersifat opsional. Pada contoh ini, harga untuk kesepuluh cup adalah Rp6.000.",
      "Periksa kembali lalu ketuk Simpan stok masuk. Jumlah cup di dapur menjadi 10 pcs.",
    ],
  },
} as const;
export type StockGuideFilm = keyof typeof stockGuideFilms;

export type LiveDrink = {
  id: string;
  name: string;
  batches: number;
  prepared: number;
  sold: number;
  recent: number;
};
export type LiveSnapshot = {
  asOf: string;
  timezone: string;
  date: string;
  sold: number;
  revenue: number;
  recent: number;
  baselineDays: number;
  baselineCups: number | null;
  cups: number;
  lids: number;
  leaders: { name: string; sold: number }[];
  drinks: LiveDrink[];
};
export function stockTotals(data: LiveSnapshot) {
  const prepared = data.drinks.reduce((sum, drink) => sum + drink.prepared, 0);
  const packaging = Math.min(data.cups, data.lids);
  return { prepared, packaging, sellable: Math.min(prepared, packaging) };
}

export function stockSignal(data: LiveSnapshot) {
  const { prepared, packaging, sellable } = stockTotals(data);
  if (!data.drinks.length) return "Belum ada menu aktif.";
  if (!prepared) return "Belum ada minuman siap jual. Cek batch di dapur.";
  if (!packaging || (packaging < prepared && packaging <= data.recent)) {
    const desc =
      data.cups === data.lids
        ? "cup dan tutup"
        : data.cups < data.lids
          ? "cup"
          : "tutup";
    if (!packaging)
      return `Stok ${desc} habis. Ada ${prepared} gelas minuman yang sudah dibuat.`;
    return `Sisa ${packaging} ${desc}. Terjual ${data.recent} gelas dalam sejam terakhir.`;
  }
  const low = data.drinks
    .filter((d) => d.recent > 0 && d.prepared <= d.recent)
    .sort(
      (a, b) =>
        a.prepared / a.recent - b.prepared / b.recent ||
        a.name.localeCompare(b.name, "id"),
    )[0];
  if (low)
    return `${low.name} tersisa ${low.prepared} gelas. Terjual ${low.recent} gelas dalam sejam terakhir.`;
  return `${sellable} gelas bisa dijual dengan stok minuman dan kemasan saat ini.`;
}

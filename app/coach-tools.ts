export const coachTools = {
  hpp: { title: "Hitung HPP", hint: "Biaya & target gelas" },
  cash: { title: "Arus kas", hint: "Modal & laba" },
  menus: { title: "Tren menu", hint: "Bandingkan penjualan" },
  stock: { title: "Stok dapur", hint: "Cek kebutuhan stok" },
} as const;
export type CoachTool = keyof typeof coachTools;
export const coachToolOrder: CoachTool[] = ["hpp", "cash", "menus", "stock"];

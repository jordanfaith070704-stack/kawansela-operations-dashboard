export const coachTools = {
  hpp: { title: "Hitung HPP", hint: "Biaya & target gelas" },
  cash: { title: "Arus kas", hint: "Modal & laba" },
  menus: { title: "Tren penjualan", hint: "Menu, jam & hari" },
  stock: { title: "Stok dapur", hint: "Cek kebutuhan stok" },
} as const;
export type CoachTool = keyof typeof coachTools;
export const coachToolOrder: CoachTool[] = ["hpp", "cash", "menus", "stock"];

// The RPC groups net cups in the location's timezone. Its two comparison
// periods contain complete dates only, and today's numbers are separate.
export type Menu = { id: string | null; name: string; cups: number };
export type Day = { date: string; open: boolean; cups: number; menus: Menu[] };
type Hour = { hour: number; today: number; current: number; previous: number };
export type TrendData = {
  asOf: string;
  timezone: string;
  today: string;
  start: string;
  end: string;
  previousStart: string;
  previousEnd: string;
  days: Day[];
  hours: Hour[];
};

export function rankMenus(days: Day[]) {
  const byId = new Map<string | null, Menu>();
  for (const day of days) {
    for (const menu of day.menus) {
      if (menu.cups <= 0) continue;
      const old = byId.get(menu.id);
      byId.set(menu.id, { ...menu, cups: menu.cups + (old?.cups ?? 0) });
    }
  }
  return [...byId.values()].sort(
    (a, b) => b.cups - a.cups || a.name.localeCompare(b.name, "id"),
  );
}

function leaders<T extends { cups: number }>(entries: T[]) {
  const max = entries.reduce((peak, item) => Math.max(peak, item.cups), 0);
  return max > 0 ? entries.filter((item) => item.cups === max) : [];
}

export function salesTrends(data: TrendData, today: boolean) {
  const days = data.days.filter((d) =>
    today ? d.date === data.today : d.date >= data.start && d.date <= data.end,
  );
  const menus = rankMenus(days);
  const hours = data.hours.map((h) => ({
    hour: h.hour,
    cups: today ? h.today : h.current,
  }));
  return {
    days, menus, hours,
    cups: days.reduce((sum, d) => sum + d.cups, 0),
    topMenus: leaders(menus),
    peakHours: leaders(hours),
    peakDays: today ? [] : leaders(days),
  };
}

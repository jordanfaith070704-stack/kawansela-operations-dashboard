export type Period = "day" | "week" | "month";
export type Measure = "cups" | "revenue";
export type SalesPoint = { slot: number; cups: number; revenue: number };
type Ranking = { name: string; cups: number; revenue: number };
export type SalesSnapshot = {
  period: Period; location: string | null; start: string; today: string; end: string; asOf: string; timezone: string;
  receipts: number; previousRevenue: number; refunds: number; cash: number; qris: number;
  points: SalesPoint[]; menus: Ranking[];
  hours: { hour: number; cups: number; revenue: number }[];
  sites: (Ranking & { id: string; code: string })[];
};

const date = (key: string) => Date.parse(key + "T00:00:00Z");
const clock = (hour: number) => String(hour).padStart(2, "0");
const calendar = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const short = new Intl.DateTimeFormat("id-ID", { weekday: "short", timeZone: "UTC" });
export const hourRange = (hour: number) => clock(hour) + ".00–" + clock(hour) + ".59";

// Slots refer to the server's calendar, not the computer's timezone. Do not
// treat hours later today as hours that closed with zero sales.
export function seriesFor(report: SalesSnapshot) {
  const hourly = report.period === "day";
  const length = hourly ? 24 : (date(report.end) - date(report.start)) / 86400000 + 1;
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", hourCycle: "h23", timeZone: report.timezone,
  }).format(new Date(report.asOf)));
  const points = new Map(report.points.map(row => [row.slot, row]));
  return Array.from({ length }, (_, slot) => {
    const point = points.get(slot);
    const day = new Date(date(report.start) + slot * 86400000);
    return {
      slot, revenue: point?.revenue ?? 0, cups: point?.cups ?? 0,
      future: hourly && report.today === report.end && slot > hour,
      label: hourly ? clock(slot) : report.period === "week" ? short.format(day) : String(day.getUTCDate()),
      title: hourly ? hourRange(slot) : calendar.format(day),
    };
  });
}

export function totalsFor(report: SalesSnapshot) {
  const revenue = report.points.reduce((sum, point) => sum + point.revenue, 0);
  const cups = report.points.reduce((sum, point) => sum + point.cups, 0);
  const average = report.receipts ? revenue / report.receipts : null;
  const delta = report.previousRevenue > 0 ? 100 * (revenue / report.previousRevenue - 1) : null;
  const payments = [
    { label: "QRIS", value: report.qris, color: "var(--green)" },
    { label: "Tunai", value: report.cash, color: "var(--brand)" },
  ];
  const rest = revenue - report.cash - report.qris;
  if (rest >= 0.5) payments.push({label: "Lainnya", value: rest, color: "var(--yellow)"});
  return { revenue, cups, average, delta, payments };
}

// Keep a readable axis even when the maximum is below four glasses.
export function axisFor(max: number) {
  const rough = Math.max(1, max / 4);
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]
    .map(n => n * power).find(n => n >= rough && Number.isInteger(n)) ?? power * 10;
  return [step * 4, step * 3, step * 2, step, 0];
}

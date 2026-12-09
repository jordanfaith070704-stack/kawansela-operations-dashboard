import { inputNumber, type Plan } from "./coach-calculator";

export type AverageTotals = {
  cups: number | null;
  revenue: number | null;
  cogs: number | null;
  days: number;
};
export type MixItem = {
  cups: number;
  price: number | null;
  hpp: number | null;
};

function amount(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value >= 0 ? value : null;
}

function count(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

function wholeUnits(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const below = Math.floor(value);
  // An exact target can arrive a few floating-point bits above its whole cup.
  const tolerance = Math.min(1e-9, 2 * Number.EPSILON * value);
  const units =
    below > 0 && value - below <= tolerance ? below : Math.ceil(value);
  return Number.isSafeInteger(units) ? units : null;
}

export function averageProjection(
  totals: AverageTotals,
  plan: Pick<Plan, "goal" | "expenses" | "days">,
) {
  const cups = count(totals.cups) ? totals.cups : null;
  const revenue = amount(totals.revenue);
  const cogs = amount(totals.cogs);
  const price = cups && revenue !== null ? revenue / cups : null;
  const hpp = cups && cogs !== null && cogs > 0 ? cogs / cups : null;
  const margin =
    cups && revenue !== null && cogs !== null && hpp !== null
      ? (revenue - cogs) / cups
      : null;
  const pace =
    cups !== null && count(totals.days) && totals.days > 0
      ? cups / totals.days
      : null;

  const targets = projectionForMargin(margin, pace, plan);
  const dailyRevenue =
    targets.daily !== null && price !== null ? amount(targets.daily * price) : null;
  return { hpp, price, margin, pace, ...targets, dailyRevenue };
}

export function projectionForMargin(
  margin: number | null,
  pace: number | null,
  plan: Pick<Plan, "goal" | "expenses" | "days">,
) {
  const goal = inputNumber(plan.goal);
  const expenses = inputNumber(plan.expenses);
  const days = inputNumber(plan.days);
  const monthly =
    goal !== null &&
    goal > 0 &&
    expenses !== null &&
    margin !== null &&
    margin > 0
      ? wholeUnits((goal + expenses) / margin)
      : null;
  const daily =
    monthly !== null &&
    days !== null &&
    Number.isInteger(days) &&
    days >= 1 &&
    days <= 31
      ? wholeUnits(monthly / days)
      : null;
  const daysNeeded =
    monthly !== null && pace !== null && pace > 0
      ? wholeUnits(monthly / pace)
      : null;
  return { monthly, daily, daysNeeded };
}

export function mixTotals(rows: readonly MixItem[]): AverageTotals {
  let cups = 0;
  let revenue: number | null = 0;
  let cogs: number | null = 0;
  for (const row of rows) {
    if (!count(row.cups) || !count(cups + row.cups))
      return { cups: null, revenue: null, cogs: null, days: 1 };
    if (row.cups === 0) continue;
    cups += row.cups;
    const price = amount(row.price);
    const hpp = amount(row.hpp);
    revenue =
      price !== null && revenue !== null
        ? amount(revenue + row.cups * price)
        : null;
    cogs =
      hpp !== null && hpp > 0 && cogs !== null
        ? amount(cogs + row.cups * hpp)
        : null;
  }
  return { cups, revenue, cogs, days: 1 };
}

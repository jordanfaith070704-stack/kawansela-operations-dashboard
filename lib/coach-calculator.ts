import { isGulare } from "./gulare";
export const SINGKAWANG_UMK_2026 = 3247387;
export const UMK_SOURCE =
  "https://jdih.pontianak.go.id/media/peraturan/2025/2025kepgub1355.pdf#page=5";
export type Unit = "L" | "ml" | "kg" | "g" | "pcs";
export type Ingredient = {
  name: string;
  unit: Unit;
  pack: string;
  price: string;
  used: string;
};
export type MonthlyExpense = { id: string; name: string; amount: string };
export type Plan = {
  recipeId?: string;
  targetBasis?: "actual" | "mix" | "manual";
  targetMargin?: string;
  mixCounts?: Record<string, string>;
  name: string;
  price: string;
  expenses: string;
  expenseItems?: MonthlyExpense[];
  days: string;
  goal: string;
  lines: Ingredient[];
};
export type Item = {
  id: string;
  name: string;
  unit: string;
  sku: string;
  cost: number | null;
};
export type Menu = {
  name: string;
  id: string;
  price: number;
  lines: { itemId: string; used: number }[];
};
export type Saved = { id: string; revision: number; plan: Plan };
export type CoachData = {
  city: string;
  items: Item[];
  menus: Menu[];
  saved: Saved[];
};

export function baseUnit(unit: Unit) {
  if (unit === "L") return "ml";
  if (unit === "kg") return "g";
  return unit;
}
export function unitScale(unit: Unit) {
  return unit === "L" || unit === "kg" ? 1000 : 1;
}
const decimalInput = /^\d{1,12}(?:\.\d{1,9})?$/;
export function inputNumber(value: string) {
  if (!decimalInput.test(value)) return null;
  return Number(value);
}

export function targetMarginValue(value: string | undefined): number | null {
  if (typeof value !== "string" || !/^\d{1,12}$/.test(value)) return null;
  const margin = Number(value);
  return margin > 0 ? margin : null;
}

const rupiahScale = 1_000_000_000n;
const expenseLimit = 1_000_000_000_000n * rupiahScale;

function validExpenseLabel(value: string) {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    Array.from(value).length <= 80
  );
}

export function monthlyExpenseTotal(
  items: readonly MonthlyExpense[],
): string | null {
  let total = 0n;
  const ids = new Set<string>();
  for (const item of items) {
    if (
      !item ||
      !validExpenseLabel(item.id) ||
      ids.has(item.id) ||
      !validExpenseLabel(item.name) ||
      typeof item.amount !== "string" ||
      !decimalInput.test(item.amount)
    )
      return null;
    ids.add(item.id);
    const [whole, fraction = ""] = item.amount.split(".");
    total += BigInt(whole) * rupiahScale + BigInt(fraction.padEnd(9, "0"));
    if (total >= expenseLimit) return null;
  }
  const whole = String(total / rupiahScale);
  const fraction = String(total % rupiahScale)
    .padStart(9, "0")
    .replace(/0+$/, "");
  return fraction ? whole + "." + fraction : whole;
}

export function expenseRows(
  plan: Pick<Plan, "expenses" | "expenseItems">,
): MonthlyExpense[] {
  if (plan.expenseItems !== undefined) return plan.expenseItems;
  if ((inputNumber(plan.expenses) ?? 0) <= 0) return [];
  return [{ id: "legacy", name: "Biaya sebelumnya", amount: plan.expenses }];
}

export function lineCost(line: Ingredient) {
  const pack = inputNumber(line.pack),
    price = inputNumber(line.price),
    used = inputNumber(line.used);
  if (
    !line.name.trim() ||
    pack === null ||
    pack <= 0 ||
    used === null ||
    used <= 0 ||
    price === null
  )
    return null;
  return (price * used) / (pack * unitScale(line.unit));
}
export function recipeCost(plan: Pick<Plan, "lines">) {
  const costs = plan.lines.map(lineCost);
  return costs.length && costs.every((c) => c !== null)
      ? costs.reduce((total, cost) => total + cost, 0)
      : null;
}
export function calculatePlan(plan: Plan) {
  const hpp = recipeCost(plan);
  const price = inputNumber(plan.price);
  const margin = price !== null && hpp !== null ? price - hpp : null;
  const goal = inputNumber(plan.goal),
    expenses = inputNumber(plan.expenses),
    days = inputNumber(plan.days);
  const validDays =
    days !== null && Number.isInteger(days) && days >= 1 && days <= 31;
  const monthly =
    margin !== null &&
    margin > 0 &&
    goal !== null &&
    goal > 0 &&
    expenses !== null
      ? Math.ceil((goal + expenses) / margin)
      : null;
  const daily =
    monthly !== null && validDays ? Math.ceil(monthly / days) : null;
  return { hpp, margin, monthly, daily };
}
export function ingredient(item?: Item, used?: number): Ingredient {
  const unit = (item?.unit || "").toLowerCase();
  const purchaseUnit: Unit = isGulare(item?.name) ? 'g' :
    !item || ["ml", "l", "liter"].includes(unit)
      ? "L"
      : ["g", "gr", "gram", "kg"].includes(unit)
        ? "kg"
        : "pcs";
  const itemScale = ["liter", "l", "kg"].includes(unit) ? 1000 : 1;
  const packPrice =
    item && item.cost !== null
      ? (Number(item.cost) * unitScale(purchaseUnit)) / itemScale
      : 0;
  return {
    name: item?.name ?? "",
    unit: purchaseUnit,
    pack: "1",
    price: packPrice > 0 ? String(Number(packPrice.toFixed(6))) : "",
    used:
      used === undefined ? "" : String(Number((used * itemScale).toFixed(9))),
  };
}
export function newPlan(data: CoachData, menu?: Menu): Plan {
  const lines: Ingredient[] = [];
  for (const entry of menu?.lines ?? []) {
    const item = data.items.find((i) => i.id === entry.itemId);
    lines.push(ingredient(item, entry.used));
  }
  for (const [sku, name] of [
    ["CUP-12OZ", "Cup"],
    ["LID-12OZ", "Tutup cup"],
  ]) {
    const item = data.items.find((i) => i.sku === sku);
    lines.push(
      item
        ? ingredient(item, 1)
        : { name, unit: "pcs", pack: "1", used: "1", price: "" },
    );
  }
  if (!menu?.lines.length) lines.unshift(ingredient());
  return {
    ...(menu && { recipeId: menu.id }),
    name: menu?.name ?? "",
    price: menu ? String(menu.price) : "",
    lines,
    days: "26",
    goal: "3000000",
    expenses: "0",
    expenseItems: [],
  };
}

export function targetPlanInputs(plan: Plan) {
  const { goal, days, expenses, expenseItems, targetBasis, targetMargin, mixCounts } = plan;
  return { goal, days, expenses, expenseItems, targetBasis, targetMargin, mixCounts };
}

export function hydrateTargetPlan(data: CoachData, plan: Plan): Plan {
  if (plan.lines.length) return plan;
  const menu = data.menus.find((item) => item.id === plan.recipeId);
  const draft = newPlan(data, menu);
  return { ...plan, lines: draft.lines, price: menu ? String(menu.price) : plan.price };
}

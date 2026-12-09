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
export type Plan = {
  recipeId?: string;
  targetBasis?: "actual" | "mix";
  mixCounts?: Record<string, string>;
  name: string;
  price: string;
  expenses: string;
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
export function inputNumber(value: string) {
  if (!/^\d{1,12}([.]\d{1,9})?$/.test(value)) return null;
  return Number(value);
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
export function calculatePlan(plan: Plan) {
  const costs = plan.lines.map(lineCost);
  const hpp =
    costs.length && costs.every((c) => c !== null)
      ? costs.reduce((total, cost) => total + cost, 0)
      : null;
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
  const purchaseUnit: Unit =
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
    if (item) lines.push(ingredient(item, entry.used));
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
  if (!menu) lines.unshift(ingredient());
  return {
    ...(menu && { recipeId: menu.id }),
    name: menu?.name ?? "",
    price: menu ? String(menu.price) : "",
    lines,
    days: "26",
    goal: /singkawang/i.test(data.city) ? String(SINGKAWANG_UMK_2026) : "",
    expenses: "",
  };
}

export type CloseDrink = {
  recipe_id: string;
  name: string;
  expected_cups: number;
  portions_per_batch?: number | null;
  actual_cups: number | null;
  variance_cups: number | null;
};

export type DrinkClosePlan = {
  business_date: string;
  timezone: string;
  closed: boolean;
  recorded: boolean;
  drinks: CloseDrink[];
};

export type DrinkCount = Pick<CloseDrink, "recipe_id" | "expected_cups"> & { actual_cups: number };

export function validDrinkPlan(plan: DrinkClosePlan | null): plan is DrinkClosePlan {
  if (!plan || !/^\d{4}-\d{2}-\d{2}$/.test(plan.business_date) || typeof plan.timezone !== "string" ||
    typeof plan.closed !== "boolean" || typeof plan.recorded !== "boolean" || !Array.isArray(plan.drinks)) return false;
  const ids = new Set<string>();
  for (const drink of plan.drinks) {
    if (!drink || typeof drink.recipe_id !== "string" || !drink.recipe_id || ids.has(drink.recipe_id) ||
      typeof drink.name !== "string" || !drink.name.trim() ||
      !Number.isSafeInteger(drink.expected_cups) || drink.expected_cups < 0) return false;
    if (plan.recorded && (drink.actual_cups === null || !Number.isSafeInteger(drink.actual_cups) || drink.actual_cups < 0 ||
      drink.variance_cups !== drink.actual_cups - drink.expected_cups)) return false;
    ids.add(drink.recipe_id);
  }
  return true;
}

export function countedDrinks(plan: DrinkClosePlan | null, values: Record<string, string>, emptyChecked: boolean): DrinkCount[] | null {
  if (!plan || plan.closed || (!plan.drinks.length && !emptyChecked)) return null;
  const rows: DrinkCount[] = [];
  for (const drink of plan.drinks) {
    const raw = values[drink.recipe_id] ?? "";
    if (!/^\d+$/.test(raw)) return null;
    const cups = Number(raw);
    if (!Number.isSafeInteger(cups) || cups > 2147483647) return null;
    rows.push({ recipe_id: drink.recipe_id, expected_cups: drink.expected_cups, actual_cups: cups });
  }
  return rows;
}

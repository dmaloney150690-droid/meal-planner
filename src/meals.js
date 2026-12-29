// The Meals screen: finding meals, and putting one straight into the plan.
import { MEALS, addDays } from "./plan.js";
import { itemKey } from "./units.js";

// A favourite is a rating above 0, "don't suggest" is one below.
export const isFavourite = (ratings, id) => (ratings[id] ?? 0) > 0;
export const isHidden = (ratings, id) => (ratings[id] ?? 0) < 0;
// Tapping the same choice again clears it.
export const rate = (ratings, id, to) => ({ ...ratings, [id]: (ratings[id] ?? 0) === to ? 0 : to });

// Stars for recipes that aren't on this device, such as a private one not added yet.
export function missingFavourites(recipes, ratings) {
  const here = new Set(recipes.map((r) => r.id));
  return Object.keys(ratings).filter((id) => isFavourite(ratings, id) && !here.has(id)).length;
}

// Every word typed must be in the title or the foods. Most protein first.
export function findMeals(recipes, ratings, { find = "", meal = "", only = "" } = {}) {
  const words = itemKey(find).split(" ").filter(Boolean);
  return recipes.filter((r) => {
    if (only === "favourites" ? !isFavourite(ratings, r.id) : only === "hidden" ? !isHidden(ratings, r.id) : isHidden(ratings, r.id)) return false;
    if (meal && !r.meals.includes(meal)) return false;
    if (!words.length) return true;
    const text = `${r.title} ${r.needs.map((n) => n.item).join(" ")}`.toLowerCase();
    return words.every((w) => text.includes(w));
  }).sort((a, b) => b.protein - a.protein || a.title.localeCompare(b.title));
}

// What the ingredients used in one portion cost, in pence, not whole packs.
// Amounts the recipe doesn't measure are left out.
export function portionCost(recipe, priceOf) {
  let pence = 0;
  for (const n of recipe.needs) {
    const p = n.qty ? priceOf(n.item) : null;
    if (p) pence += (n.qty / p.pack) * p.pence;
  }
  return Math.round(pence / recipe.servings);
}

// Puts a recipe in one meal of the plan and locks it, so a replan works around it.
// If the same dish is cooked for that meal the day before and keeps, it is made in
// one go. Returns null when that meal has already been cooked or eaten.
export function placeMeal(plan, recipe, { date, meal, portions }) {
  const id = `${date}-${meal}`, old = plan.find((s) => s.id === id);
  if (old?.done) return null;
  // Already there: keep the batch it belongs to and lock it.
  if (old?.recipeId === recipe.id) return plan.map((s) => (s === old || (!old.leftover && !s.leftover && s.cooked === old.cooked) ? { ...s, locked: true } : s));
  let rest = plan.filter((s) => s.id !== id);
  // Other days eating from the batch that was cooked here need a new cooking day.
  const orphans = rest.filter((s) => s.cooked === id).sort((a, b) => a.date.localeCompare(b.date));
  if (orphans.length) rest = rest.map((s) => (orphans.includes(s) ? { ...s, cooked: orphans[0].id } : s));
  // So does a lunch made from the leftovers of the night before.
  const from = [meal, ...(recipe.then && meal === "lunch" ? ["dinner"] : [])].map((m) => `${addDays(date, -1)}-${m}`);
  const before = rest.find((s) => from.includes(s.id) && s.recipeId === recipe.id && !s.leftover && !s.done);
  // Counted in days from the cooking, as that is how long the food keeps.
  const joins = before && date < addDays(rest.find((s) => s.id === before.cooked).date, recipe.keeps);
  const slot = { id, date, meal, recipeId: recipe.id, cooked: joins ? before.cooked : id, portions: old?.portions ?? portions, locked: true };
  if (joins) rest = rest.map((s) => (s.cooked === before.cooked ? { ...s, locked: true } : s)); // a batch locks as one
  return [...rest, slot].sort((a, b) => a.date.localeCompare(b.date) || MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal));
}

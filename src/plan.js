import { usable } from "./pantry.js";
import { dayNo, scoreSlots, scorer, search } from "./search.js";
import { totalSpend } from "./shopping.js";
import { itemKey, round } from "./units.js";

// A plan is a list of slots: { id, date, meal, recipeId, cooked, portions, locked }.
// cooked is the slot on which that batch is made. done: true once cooked, and
// leftover: true when the meal is cooked food already in the pantry.
export const MEALS = ["breakfast", "lunch", "dinner", "snack"];
const PLAN_INPUTS = ["days", "start", "meals", "allergens", "dislikes", "equipment", "maxMinutes", "batch", "freezer"];
const GROUPS = { dairy: "milk", eggs: "egg", nut: "nuts", seafood: "fish", wheat: "gluten" };

const singular = (w) => w.replace(/(oes|ies|s)$/, (e) => (e === "oes" ? "o" : e === "ies" ? "y" : ""));

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function safeFor(recipe, inputs, byName) {
  const tags = new Set([...(recipe.allergens ?? []), ...recipe.needs.flatMap((n) => byName.get(n.item)?.allergens ?? [])]);
  if ((inputs.allergens ?? []).some((a) => tags.has(a))) return false;
  const dislikes = (inputs.dislikes ?? []).map(itemKey).filter(Boolean);
  if (!dislikes.length) return true;
  const text = [recipe.title, ...recipe.needs.map((n) => n.item), ...recipe.ingredients].join(" | ").toLowerCase();
  return !dislikes.some((d) => tags.has(GROUPS[d] ?? d) || text.includes(d) || text.includes(singular(d)));
}

// equipment entries such as "airfryer|oven" need only one of the two. A recipe
// with no known time is allowed; the screen says the time is not given.
export function eligible(recipes, inputs, items, ratings = {}) {
  const byName = new Map(items.map((i) => [i.item, i]));
  return recipes.filter(
    (r) => (r.minutes ?? 0) <= inputs.maxMinutes && r.equipment.every((e) => e.split("|").some((k) => inputs.equipment.includes(k))) && (ratings[r.id] ?? 0) >= 0 && safeFor(r, inputs, byName),
  );
}

const shopDay = (inputs, today) => (today && today > inputs.start ? today : inputs.start);
const estimates = (shop, items) => items.map(({ item, pack, unit, pence }) => ({ shop, item, pack, unit, pence, source: "estimate" }));

function scoring(inputs, recipes, items, { ratings = {}, pantry = [], prices, today } = {}) {
  return scorer({ inputs, recipes, items, ratings, pantry, prices: prices ?? estimates(inputs.shop, items), buyDate: shopDay(inputs, today) });
}

export function buildPlan(inputs, recipes, items, extras = {}) {
  const { previous = [], ratings = {}, pantry = [], today, seed = 1, effort } = extras;
  const byId = new Map(recipes.map((r) => [r.id, r])), byName = new Map(items.map((i) => [i.item, i]));
  const allowed = eligible(recipes, inputs, items, ratings);
  const options = Object.fromEntries(MEALS.map((m) => [m, allowed.filter((r) => r.meals.includes(m))]));
  const kept = new Map(previous.filter((s) => s.recipeId && byId.has(s.recipeId) && (s.done || (s.locked && safeFor(byId.get(s.recipeId), inputs, byName)))).map((s) => [s.id, s]));

  const slots = [];
  for (let d = 0; d < inputs.days; d++) {
    const date = addDays(inputs.start, d);
    for (const meal of MEALS) {
      const portions = inputs.meals[meal] ?? 0, id = `${date}-${meal}`, old = kept.get(id);
      if (old?.done) slots.push({ ...old, day: dayNo(date), fixed: true });
      else if (portions) slots.push({ id, date, meal, recipeId: null, cooked: id, portions, locked: false, ...old, ...(old && { portions, cooked: kept.has(old.cooked) ? old.cooked : id }), day: dayNo(date), fixed: !!old });
    }
  }
  // Cooked food already in the house comes first.
  const eaten = slots.filter((s) => s.leftover && !s.done).reduce((m, s) => m.set(s.recipeId, (m.get(s.recipeId) ?? 0) + s.portions), new Map());
  for (const b of pantry.filter((b) => b.cooked && byId.has(b.cooked) && safeFor(byId.get(b.cooked), inputs, byName))) {
    let left = b.qty - (eaten.get(b.cooked) ?? 0);
    // Not twice in a day if it can be helped. Chilled food is used up regardless.
    for (const again of b.frozen ? [false] : [false, true]) for (const s of slots) if ((again || !slots.some((x) => x.date === s.date && x.recipeId === b.cooked)) && (!s.fixed && s.portions <= left && (!today || s.date >= today) && usable(b, s.date) && byId.get(b.cooked).meals.includes(s.meal))) {
      Object.assign(s, { recipeId: b.cooked, leftover: true, fixed: true });
      left -= s.portions;
    }
  }
  const tools = scoring(inputs, recipes, items, extras);
  let best = search(slots.map((s) => ({ ...s })), options, tools, { batch: inputs.batch, seed, effort });
  // Look harder before saying the budget cannot be met.
  if (scoreSlots(tools, best).pence > inputs.budget) {
    const again = search(slots.map((s) => ({ ...s })), options, tools, { batch: inputs.batch, seed: seed + 1000, effort: (effort ?? 1) * 2 });
    if (scoreSlots(tools, again).points < scoreSlots(tools, best).points) best = again;
  }
  return best.map(({ day, fixed, ...s }) => s);
}

// The total cost of the cheapest plan found that meets protein every day, if
// money were no limit. null when no plan found does.
export function costToMeetProtein(inputs, recipes, items, extras = {}) {
  const rich = { ...inputs, budget: 1e7 };
  const plan = buildPlan(rich, recipes, items, extras);
  const r = scoreSlots(scoring(rich, recipes, items, extras), plan.map((s) => ({ ...s, day: dayNo(s.date) })));
  return r.gap < 0.5 && plan.every((s) => s.recipeId) ? r.pence : null;
}

// Replaces a meal, and any other day eating from the same batch, with the best
// alternative not yet offered there.
export function swapMeal(plan, id, recipes, inputs, items, extras = {}) {
  const slot = plan.find((s) => s.id === id);
  if (!slot || slot.locked || slot.done) return { plan, changed: false };
  const group = plan.filter((s) => s === slot || (s.recipeId && !s.leftover && !slot.leftover && s.cooked === slot.cooked));
  if (group.some((s) => s.locked)) return { plan, changed: false };
  const fits = eligible(recipes, inputs, items, extras.ratings).filter((r) => group.every((s) => r.meals.includes(s.meal)) && r.keeps >= group.length && r.id !== slot.recipeId);
  if (!fits.length) return { plan, changed: false };
  let tried = [...(slot.tried ?? []), slot.recipeId], fresh = fits.filter((r) => !tried.includes(r.id));
  if (!fresh.length) { tried = [slot.recipeId]; fresh = fits; }
  const tools = scoring(inputs, recipes, items, extras), ids = new Set(group.map((s) => s.id));
  const withRecipe = (rid) => plan.map((s) => {
    if (!ids.has(s.id)) return s;
    const { leftover, ...rest } = s;
    return { ...rest, recipeId: rid, cooked: group[0].id, tried };
  });
  let best = null;
  for (const r of fresh) {
    const p = withRecipe(r.id), { points } = scoreSlots(tools, p.map((s) => ({ ...s, day: dayNo(s.date) })));
    if (!best || points < best.points) best = { plan: p, points };
  }
  return { plan: best.plan, changed: true };
}

// What still has to be cooked, dated by the day it is cooked.
export function planNeeds(plan, recipes) {
  const byId = new Map(recipes.map((r) => [r.id, r])), cookDate = new Map(plan.map((s) => [s.id, s.date]));
  return plan.filter((s) => s.recipeId && !s.done && !s.leftover).flatMap((s) => {
    const r = byId.get(s.recipeId), share = s.portions / r.servings, date = cookDate.get(s.cooked) ?? s.date;
    return r.needs.map((n) => ({ ...n, ...(n.vagueUnit ? { vagueQty: round(n.vagueQty * share) } : { qty: round(n.qty * share) }), date, recipeId: r.id })).filter((n) => n.qty !== 0);
  });
}

// spent is what has already been bought for this plan.
export function summarise(plan, recipes, list, { protein, budget }, spent = 0) {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const days = [...new Set(plan.map((s) => s.date))].map((date) => {
    const got = round(plan.filter((s) => s.date === date && s.recipeId).reduce((t, s) => t + s.portions * byId.get(s.recipeId).protein, 0));
    return { date, protein: got, gap: Math.max(0, round(protein - got)) };
  });
  const { pence, complete } = totalSpend(list), all = pence + spent;
  return {
    days, pence: all, complete,
    overBudget: Math.max(0, all - budget),
    proteinMet: days.length > 0 && days.every((d) => d.gap === 0),
    unfilled: plan.filter((s) => !s.recipeId).length,
    leftovers: list.buy.filter((b) => b.leftover > 0),
  };
}

// Settings changed since the plan was made that could change which meals fit.
export const staleReasons = (used, now) => PLAN_INPUTS.filter((k) => JSON.stringify(used[k]) !== JSON.stringify(now[k]));

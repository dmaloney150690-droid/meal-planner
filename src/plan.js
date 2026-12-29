import { usable } from "./pantry.js";
import { dayNo, scoreSlots, scorer, search } from "./search.js";
import { allocate, freshLeft, goesIn, pantryFor, shoppingList, totalSpend } from "./shopping.js";
import { itemKey, round } from "./units.js";

// A plan is a list of slots: { id, date, meal, recipeId, cooked, portions, locked }.
// cooked is the slot on which that batch is made. done: true once cooked, and
// leftover: true when the meal is cooked food already in the pantry, or frozen: true
// as well if it is from the freezer. inputs.batches are big batches still to cook
// for the freezer: { id, recipeId, portions }.
export const MEALS = ["breakfast", "lunch", "dinner", "snack"];
const PLAN_INPUTS = ["days", "start", "meals", "allergens", "dislikes", "equipment", "maxMinutes", "batch", "freezer", "batches", "freezerMeals", "snacks"];
const SHELLFISH = ["crustaceans", "molluscs"];
// Words people type that cover several allergen tags, or foods with other names.
const GROUPS = { dairy: ["milk"], eggs: ["egg"], nut: ["nuts", "peanuts"], nuts: ["nuts", "peanuts"], seafood: ["fish", ...SHELLFISH], shellfish: SHELLFISH, wheat: ["gluten"] };
const FOODS = { pork: /^(pork|bacon|prosciutto|chorizo|andouille|ham$|sausages$|lard$)/, beef: /beef|^sirloin|^suet$/, cheese: /cheese|cheddar|mozzarella|parmesan|feta|halloumi|ricotta|mascarpone|babybel/, berry: /berr(y|ies)/, corn: /^corn|sweetcorn/, apple: /^apple/, bread: /bread/ };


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
  return !dislikes.some((d) => (GROUPS[d] ?? [d]).some((t) => tags.has(t)) || ones(d).some((w) => FOODS[w] && recipe.needs.some((n) => FOODS[w].test(n.item))) || wording(d).test(text));
}

// What one of something might be called, such as "cherry" for "cherries".
const ones = (w) => [w, ...[[/s$/, ""], [/es$/, ""], [/ies$/, "y"], [/ves$/, "f"]].filter(([end]) => end.test(w)).map(([end, to]) => w.replace(end, to))];

// Finds a disliked food in a recipe's words, one or several. Only whole words count,
// so "peas" doesn't rule out peanuts and "apple" doesn't rule out pineapple.
const wordings = new Map();
function wording(d) {
  if (!wordings.has(d)) {
    const forms = new Set(ones(d).flatMap((w) => [w, `${w}s`, `${w}es`, w.replace(/y$/, "ies"), w.replace(/f$/, "ves")]));
    wordings.set(d, new RegExp(`(?<!\\p{L})(${[...forms].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?!\\p{L})`, "u"));
  }
  return wordings.get(d);
}

// Some ready-made snacks are only in certain shops.
const sold = (r, inputs) => !r.shops || r.shops.includes(inputs.shop);
// Snacks can be kept to ones that are ready to eat or take a few minutes.
const suits = (r, meal, inputs) => r.meals.includes(meal) && (meal !== "snack" || inputs.snacks !== "quick" || !!r.ready);

// equipment entries such as "airfryer|oven" need only one of the two. A recipe
// with no known time is allowed; the screen says the time is not given.
export function eligible(recipes, inputs, items, ratings = {}) {
  const byName = new Map(items.map((i) => [i.item, i]));
  return recipes.filter(
    (r) => (r.minutes ?? 0) <= inputs.maxMinutes && sold(r, inputs) && r.equipment.every((e) => e.split("|").some((k) => inputs.equipment.includes(k))) && (ratings[r.id] ?? 0) >= 0 && safeFor(r, inputs, byName),
  );
}

// Dishes worth cooking in bulk. The time limit is for everyday meals, so it is ignored.
export const freezerDishes = (recipes, inputs, items, ratings) => eligible(recipes, { ...inputs, maxMinutes: Infinity }, items, ratings).filter((r) => r.freezes);
export const isSafe = (recipe, inputs, items) => safeFor(recipe, inputs, new Map(items.map((i) => [i.item, i])));
// Frozen meals to eat in one plan: every other day unless the user has said.
export const freezerMeals = (inputs) => inputs.freezerMeals ?? Math.ceil(inputs.days / 2);

export const shopDay = (inputs, today) => (today && today > inputs.start ? today : inputs.start);
const estimates = (shop, items) => items.map(({ item, pack, unit, pence }) => ({ shop, item, pack, unit, pence, source: "estimate" }));

export function scoring(inputs, recipes, items, { ratings = {}, pantry = [], prices, today } = {}) {
  const bulk = inputs.batches ?? [];
  const meals = pantry.filter((b) => b.cooked && b.frozen).reduce((t, b) => t + b.qty, 0) + bulk.reduce((t, b) => t + b.portions, 0);
  return scorer({ bulk, inputs: { ...inputs, freezer: Math.max(0, (inputs.freezer ?? 0) - meals) }, recipes, items, ratings, pantry, prices: prices ?? estimates(inputs.shop, items), buyDate: shopDay(inputs, today) });
}

export function buildPlan(inputs, recipes, items, extras = {}) {
  const { previous = [], ratings = {}, pantry = [], today, seed = 1, effort } = extras;
  const byId = new Map(recipes.map((r) => [r.id, r])), byName = new Map(items.map((i) => [i.item, i]));
  const allowed = eligible(recipes, inputs, items, ratings);
  const options = Object.fromEntries(MEALS.map((m) => [m, allowed.filter((r) => suits(r, m, inputs))]));
  // Cooked food, in the house or about to be.
  const stock = [...pantry.filter((b) => b.cooked), ...(inputs.batches ?? []).map((b) => ({ cooked: b.recipeId, qty: b.portions, frozen: true }))]
    .filter((b) => byId.has(b.cooked) && safeFor(byId.get(b.cooked), inputs, byName)).map((b) => ({ ...b, left: b.qty }));
  const claim = (s) => { const b = stock.find((x) => x.cooked === s.recipeId && !!x.frozen === !!s.frozen && x.left >= s.portions); if (b) b.left -= s.portions; return !!b; };
  const kept = new Map(previous.filter((s) => s.recipeId && byId.has(s.recipeId) && (s.done || (s.locked && sold(byId.get(s.recipeId), inputs) && safeFor(byId.get(s.recipeId), inputs, byName) && (!s.leftover || claim(s))))).map((s) => [s.id, s]));

  const slots = [];
  for (let d = 0; d < inputs.days; d++) {
    const date = addDays(inputs.start, d);
    for (const meal of MEALS) {
      const portions = inputs.meals[meal] ?? 0, id = `${date}-${meal}`, old = kept.get(id);
      if (old?.done) slots.push({ ...old, day: dayNo(date), fixed: true });
      else if (portions) slots.push({ id, date, meal, recipeId: null, cooked: id, portions, locked: false, ...old, ...(old && { portions, cooked: kept.has(old.cooked) ? old.cooked : id }), day: dayNo(date), fixed: !!old });
    }
  }
  const open = (b, s) => !s.fixed && s.portions <= b.left && (!today || s.date >= today) && usable(b, s.date) && byId.get(b.cooked).meals.includes(s.meal);
  const eat = (b, s) => { Object.assign(s, { recipeId: b.cooked, leftover: true, fixed: true, ...(b.frozen && { frozen: true }) }); b.left -= s.portions; };
  const sameDay = (b, s) => slots.some((x) => x.date === s.date && x.recipeId === b.cooked);
  // Chilled food is used up first, on days without that dish if it can be helped.
  for (const b of stock.filter((b) => !b.frozen)) for (const again of [false, true]) for (const s of slots) if (open(b, s) && (again || !sameDay(b, s))) eat(b, s);
  // Frozen meals can wait, so they are spread out and the dishes take turns.
  for (let n = freezerMeals(inputs) - slots.filter((s) => s.frozen).length; n > 0; n--) {
    let best = null;
    for (const b of stock.filter((b) => b.frozen)) for (const s of slots) if (open(b, s) && !sameDay(b, s)) {
      const same = slots.filter((x) => x.recipeId === b.cooked), gap = Math.min(99, ...same.map((x) => Math.abs(x.day - s.day)));
      if (!best || same.length < best.used || (same.length === best.used && gap > best.gap)) best = { b, s, gap, used: same.length };
    }
    if (!best) break;
    eat(best.b, best.s);
  }
  // No point cooking a dish there is still plenty of in the freezer.
  for (const m of MEALS) {
    const others = options[m].filter((r) => !stock.some((b) => b.frozen && b.cooked === r.id && b.left >= 1));
    if (others.length) options[m] = others;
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

// The cheapest plan found that meets protein every day, as { pence, plan }: first
// with no limit on money, then with less each time. null when none does.
export function planToMeetProtein(inputs, recipes, items, extras = {}) {
  const attempt = (budget) => {
    const n = { ...inputs, budget }, plan = buildPlan(n, recipes, items, extras);
    const r = scoreSlots(scoring(n, recipes, items, extras), plan.map((s) => ({ ...s, day: dayNo(s.date) })));
    return r.gap < 0.5 && plan.every((s) => s.recipeId) ? { pence: r.pence, plan } : null;
  };
  let best = attempt(1e7), low = inputs.budget;
  for (let i = 0; best && i < 4 && best.pence - low > 200; i++) {
    const middle = Math.round((low + best.pence) / 2), next = attempt(middle);
    if (next && next.pence < best.pence) best = next;
    else low = middle;
  }
  return best;
}
export const costToMeetProtein = (...args) => planToMeetProtein(...args)?.pence ?? null;

// Replaces a meal, and any other day eating from the same batch, with the best
// alternative not yet offered there.
export function swapMeal(plan, id, recipes, inputs, items, extras = {}) {
  const slot = plan.find((s) => s.id === id);
  if (!slot || slot.locked || slot.done) return { plan, changed: false };
  const group = plan.filter((s) => s === slot || (s.recipeId && !s.leftover && !slot.leftover && s.cooked === slot.cooked));
  if (group.some((s) => s.locked)) return { plan, changed: false };
  const fits = eligible(recipes, inputs, items, extras.ratings).filter((r) => group.every((s) => suits(r, s.meal, inputs)) && r.keeps >= group.length && r.id !== slot.recipeId);
  if (!fits.length) return { plan, changed: false };
  let tried = [...(slot.tried ?? []), slot.recipeId], fresh = fits.filter((r) => !tried.includes(r.id));
  if (!fresh.length) { tried = [slot.recipeId]; fresh = fits; }
  const tools = scoring(inputs, recipes, items, extras), ids = new Set(group.map((s) => s.id));
  const withRecipe = (rid) => plan.map((s) => {
    if (!ids.has(s.id)) return s;
    const { leftover, frozen, ...rest } = s;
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
    return r.needs.map((n) => ({ ...n, ...(n.vagueUnit ? { vagueQty: round(n.vagueQty * share) } : { qty: round(n.qty * share) }), date, recipeId: r.id, cook: s.cooked })).filter((n) => n.qty !== 0);
  });
}

// Ingredients for the big freezer batches, all cooked on one day.
export const batchNeeds = (batches, recipes, date) => planNeeds((batches ?? []).map((b) => ({ id: b.id, cooked: b.id, date, recipeId: b.recipeId, portions: b.portions })), recipes);

// The ends of fresh packs to put in the last dish that uses them:
// [{ item, qty, unit, cook }]. needs is everything still to cook.
export function useUps(needs, pantry, list, items) {
  const byItem = new Map();
  for (const n of needs) if (!n.vagueUnit) byItem.set(n.item, [...(byItem.get(n.item) ?? []), n]);
  return items.filter((i) => i.life !== null && byItem.has(i.item)).flatMap((i) => {
    const uses = byItem.get(i.item).sort((a, b) => a.date.localeCompare(b.date)), used = uses.reduce((t, n) => t + n.qty, 0);
    const batches = pantryFor(pantry, i.item, i.unit), row = list.buy.find((b) => b.item === i.item), ends = new Map();
    if (batches[0]?.qty === Infinity) return [];
    const add = (cook, qty) => { if (cook && qty > 0) ends.set(cook, round((ends.get(cook) ?? 0) + qty)); };
    // What each pantry batch has left goes in the last dish cooked before it goes off.
    allocate(uses, batches).left.forEach((qty, k) => add(uses.findLast((u) => usable(batches[k], u.date))?.cook, qty));
    if (row?.packs) add(uses.at(-1).cook, row.leftover ?? 0);
    const left = [...ends.values()].reduce((t, q) => t + q, 0);
    return goesIn(left, used) ? [...ends].map(([cook, qty]) => ({ item: i.item, qty, unit: i.unit, cook })) : [];
  });
}

// The batch size near the one asked for that best finishes its packs, counting
// fresh food left over as money lost.
export function batchSize(recipe, wanted, { pantry, prices, shop, date, items }) {
  let best = null;
  for (const portions of [0, 1, -1, 2, -2, 3].map((d) => wanted + d).filter((n) => n >= 2)) {
    const list = shoppingList(batchNeeds([{ id: "x", recipeId: recipe.id, portions }], [recipe], date), pantry, prices, shop, date, items);
    const { pence } = totalSpend(list), left = freshLeft(list, items), each = (pence + left) / portions;
    if (!best || each < best.rank - 0.5) best = { portions, each: pence / portions, left, rank: each };
  }
  return best;
}

// Dishes to cook in bulk, each at the size that best finishes its packs. High
// protein counts double, or the rest of the day has to make up for it.
export function rankDishes(recipes, inputs, items, { ratings, wanted, ...at }) {
  const meals = MEALS.reduce((t, m) => t + (inputs.meals[m] ?? 0), 0) || 2;
  return freezerDishes(recipes, inputs, items, ratings).filter((r) => !(inputs.batches ?? []).some((b) => b.recipeId === r.id)).map((r) => {
    const size = batchSize(r, wanted, { ...at, shop: inputs.shop, items });
    return { id: r.id, ...size, order: (size.rank + 50) / Math.min(inputs.protein / meals, r.protein) ** 2 };
  }).sort((a, b) => a.order - b.order);
}

// spent is what has already been bought for this plan.
export function summarise(plan, recipes, list, { protein, budget }, spent = 0) {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const days = [...new Set(plan.map((s) => s.date))].map((date) => {
    const got = round(plan.filter((s) => s.date === date && s.recipeId).reduce((t, s) => t + s.portions * byId.get(s.recipeId).protein, 0));
    return { date, protein: got, gap: protein - got < 0.5 ? 0 : round(protein - got) }; // under half a gram is not a miss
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
export const staleReasons = (used, now) => PLAN_INPUTS.filter((k) => JSON.stringify(used[k] ?? (k === "batches" ? [] : null)) !== JSON.stringify(now[k] ?? (k === "batches" ? [] : null)));

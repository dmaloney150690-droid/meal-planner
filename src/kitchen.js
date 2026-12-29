import { addItem, usable, usePantry } from "./pantry.js";
import { addDays, batchNeeds, planNeeds } from "./plan.js";
import { itemKey, round, toBase } from "./units.js";

// Puts bought packs in the pantry. The dates are typical fridge lives, marked so
// the screen can ask for the date on the packet. What the plan needs later than
// that goes in as frozen.
export function bought(rows, pantry, items, date) {
  const info = new Map(items.map((i) => [i.item, i]));
  let out = pantry;
  for (const b of rows.filter((b) => b.packs)) {
    const qty = b.packs * b.pack, frozen = Math.min(qty, b.freeze ?? 0), life = info.get(b.item)?.life;
    if (qty - frozen > 0) out = addItem(out, { item: b.item, qty: qty - frozen, unit: b.unit, ...(life != null && { useBy: addDays(date, life), typical: true }) });
    if (frozen > 0) out = addItem(out, { item: b.item, qty: frozen, unit: b.unit, frozen: true });
  }
  return out;
}

// extras are pack ends used up in the dish: taken if there, never missed.
function takeOut(needs, pantry, today, extras = []) {
  const missing = [];
  let left = pantry;
  const sums = new Map();
  for (const n of needs.filter((n) => !n.vagueUnit)) { const b = toBase(n), k = b.item; sums.set(k, { ...b, qty: round((sums.get(k)?.qty ?? 0) + b.qty) }); }
  for (const n of sums.values()) {
    const mine = left.filter((b) => !b.cooked && itemKey(b.item) === n.item && usable(b, today));
    if (mine.some((b) => b.plenty)) continue;
    const held = round(mine.reduce((t, b) => t + toBase(b).qty, 0)), spare = extras.find((e) => e.item === n.item)?.qty ?? 0, take = Math.min(held, round(n.qty + spare));
    if (take < n.qty - 0.01) missing.push({ item: n.item, qty: round(n.qty - take), unit: n.unit });
    if (take > 0) left = usePantry(left, { ...n, qty: take }, today);
  }
  return { pantry: left, missing };
}

// A big batch for the freezer: every portion goes in frozen.
export function cookedBatch(batch, recipes, pantry, { today, extras }) {
  const { pantry: left, missing } = takeOut(batchNeeds([batch], recipes, today), pantry, today, extras), recipe = recipes.find((r) => r.id === batch.recipeId);
  return { pantry: addItem(left, { item: recipe.title, qty: batch.portions, unit: "each", cooked: recipe.id, frozen: true }), missing };
}

// Marks a batch as cooked, takes its ingredients out, and stores any extra
// portions. missing lists what the pantry did not hold enough of.
export function cooked(plan, id, recipes, pantry, { today, extra = 0, freeze = false, extras }) {
  const slot = plan.find((s) => s.id === id), recipe = recipes.find((r) => r.id === slot.recipeId);
  let left = pantry;
  if (slot.leftover) {
    const b = left.find((x) => x.cooked === slot.recipeId && !!x.frozen === !!slot.frozen && x.qty >= slot.portions) ?? left.find((x) => x.cooked === slot.recipeId && x.qty >= slot.portions);
    if (b) left = left.flatMap((x) => (x !== b ? [x] : x.qty > slot.portions ? [{ ...x, qty: round(x.qty - slot.portions) }] : []));
    return { plan: plan.map((s) => (s === slot ? { ...s, done: true } : s)), pantry: left, missing: [] };
  }
  const batch = plan.filter((s) => s.cooked === slot.cooked && s.recipeId && !s.leftover && !s.done);
  const portions = batch.reduce((t, s) => t + s.portions, 0);
  // Cooking extra uses more: scale the batch up to what was really made.
  const needs = planNeeds(batch.map((s) => ({ ...s, portions: (s.portions * (portions + extra)) / portions })), recipes);
  const { pantry: rest, missing } = takeOut(needs, pantry, today, extras);
  left = rest;
  if (extra > 0) left = addItem(left, { item: recipe.title, qty: extra, unit: "each", cooked: recipe.id, ...(freeze ? { frozen: true } : { useBy: addDays(today, recipe.keeps - 1) }) });
  return { plan: plan.map((s) => (batch.includes(s) ? { ...s, done: true } : s)), pantry: left, missing };
}

// Meals on days gone by count as cooked and eaten, so nobody has to say so. A batch
// cooked on one of those days is done, even if some of it is for later. When there was
// nothing in the pantry to take, the pantry comes back as the very same list.
export function settle(plan, recipes, pantry, today, ups = []) {
  let out = { plan, pantry };
  for (const { id, date } of plan) {
    const s = out.plan.find((x) => x.id === id);
    if (date < today && s.recipeId && !s.done) out = cooked(out.plan, id, recipes, out.pantry, { today: date, extras: ups.filter((u) => u.cook === id) });
  }
  return { plan: out.plan, pantry: out.pantry };
}

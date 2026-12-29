import { itemKey, round, sameUnit, toBase } from "./units.js";

// A pantry is a list of batches: { item, qty, unit, useBy?, frozen? }, or
// { item, plenty: true } for cupboard items not worth measuring. Cooked food is
// { item, qty, unit: "each", cooked: recipeId }, counted in portions. typical
// marks a use-by date the app assumed, not one read from a packet.
export const usable = (b, today) => b.frozen || !b.useBy || b.useBy >= today;

export function addItem(pantry, entry) {
  const batch = { ...toBase(entry) };
  if (entry.useBy) batch.useBy = entry.useBy;
  if (entry.frozen) batch.frozen = true;
  if (entry.typical) batch.typical = true;
  if (entry.cooked) batch.cooked = entry.cooked;
  const i = pantry.findIndex((b) => b.item === batch.item && b.unit === batch.unit && b.useBy === batch.useBy && !!b.frozen === !!batch.frozen && b.cooked === batch.cooked);
  return i < 0 ? [...pantry, batch] : pantry.map((b, n) => (n === i ? { ...b, qty: round(b.qty + batch.qty) } : b));
}

export function pantryTotal(pantry, item, unit, today) {
  if (pantry.some((b) => b.plenty && itemKey(b.item) === itemKey(item))) return Infinity;
  let total = 0;
  for (const b of pantry) {
    if (b.cooked || itemKey(b.item) !== itemKey(item) || !usable(b, today)) continue;
    const base = toBase(b);
    sameUnit(item, base.unit, unit);
    total += base.qty;
  }
  return round(total);
}

// Take an amount out after cooking, shortest use-by date first.
export function usePantry(pantry, needed, today) {
  const want = toBase(needed);
  if (pantry.some((b) => b.plenty && itemKey(b.item) === want.item)) return pantry;
  if (pantryTotal(pantry, want.item, want.unit, today) < want.qty) throw new Error(`Not enough ${want.item} in the pantry`);
  let left = want.qty;
  const taken = new Map();
  pantry
    .filter((b) => !b.cooked && itemKey(b.item) === want.item && usable(b, today))
    .sort((a, b) => (a.useBy ?? "9999").localeCompare(b.useBy ?? "9999"))
    .forEach((b) => {
      const take = Math.min(left, toBase(b).qty);
      taken.set(b, take);
      left = round(left - take);
    });
  return pantry.flatMap((b) => {
    if (!taken.get(b)) return [b];
    const base = toBase(b);
    const qty = round(base.qty - taken.get(b));
    return qty > 0 ? [{ ...b, ...base, qty }] : [];
  });
}

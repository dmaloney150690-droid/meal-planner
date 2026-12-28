// Amounts are held in a base unit: g, ml or each. Volume never converts to
// weight here, because that needs a density and must not be guessed.
const TO_BASE = { g: ["g", 1], kg: ["g", 1000], ml: ["ml", 1], l: ["ml", 1000], tsp: ["ml", 5], tbsp: ["ml", 15], each: ["each", 1] };

export const itemKey = (name) => name.trim().toLowerCase().replace(/\s+/g, " ");
export const round = (n) => Math.round(n * 1000) / 1000;

export function toBase({ item, qty, unit }) {
  const base = TO_BASE[unit];
  if (!base) throw new Error(`Unknown unit "${unit}" for ${item}`);
  if (!Number.isFinite(qty) || qty <= 0) throw new Error(`Quantity for ${item} must be more than 0`);
  return { item: itemKey(item), qty: round(qty * base[1]), unit: base[0] };
}

export function sameUnit(item, a, b) {
  if (a !== b) throw new Error(`Cannot convert ${a} to ${b} for ${item}`);
}

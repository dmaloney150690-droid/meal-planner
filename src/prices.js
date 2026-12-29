import { itemKey, toBase } from "./units.js";

// Price row: { shop, item, pack, unit, pence, date, source: "estimate" | "user" }.
// The user's own price wins, then the newest. Each list of prices is indexed once:
// a list is never changed in place, so a new price means a new list.
const indexes = new WeakMap(), rank = (p) => (p.source === "user" ? 1 : 0);
export function priceFor(prices, shop, item) {
  let index = indexes.get(prices);
  if (!index) {
    indexes.set(prices, (index = new Map()));
    for (const p of prices) {
      const key = `${p.shop}|${itemKey(p.item)}`, best = index.get(key);
      if (!best || (rank(p) - rank(best) || (p.date ?? "").localeCompare(best.date ?? "")) > 0) index.set(key, p);
    }
  }
  return index.get(`${shop}|${itemKey(item)}`) ?? null;
}

export function setUserPrice(prices, row) {
  if (!Number.isInteger(row.pence) || row.pence < 0) throw new Error("Price must be a whole number of pence");
  const base = toBase({ item: row.item, qty: row.pack, unit: row.unit });
  const next = { ...row, item: base.item, pack: base.qty, unit: base.unit, source: "user" };
  return [...prices.filter((p) => !(p.source === "user" && p.shop === row.shop && itemKey(p.item) === base.item)), next];
}

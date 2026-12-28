import { itemKey, toBase } from "./units.js";

// Price row: { shop, item, pack, unit, pence, date, source: "estimate" | "user" }.
export function priceFor(prices, shop, item) {
  const rows = prices.filter((p) => p.shop === shop && itemKey(p.item) === itemKey(item));
  const rank = (p) => (p.source === "user" ? 1 : 0);
  return rows.sort((a, b) => rank(b) - rank(a) || b.date.localeCompare(a.date))[0] ?? null;
}

export function setUserPrice(prices, row) {
  if (!Number.isInteger(row.pence) || row.pence < 0) throw new Error("Price must be a whole number of pence");
  const base = toBase({ item: row.item, qty: row.pack, unit: row.unit });
  const next = { ...row, item: base.item, pack: base.qty, unit: base.unit, source: "user" };
  return [...prices.filter((p) => !(p.source === "user" && p.shop === row.shop && itemKey(p.item) === base.item)), next];
}

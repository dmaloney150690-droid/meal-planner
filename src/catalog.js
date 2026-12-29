import { itemKey } from "./units.js";

// The same starting estimate is used for every shop until the user corrects it.
export const estimatesFor = (shop, { priced, items }) => items.map(({ item, pack, unit, pence }) => ({ shop, item, pack, unit, pence, date: priced, source: "estimate" }));

const stem = (s) => itemKey(s).split(" ").map((w) => w.replace(/(?<=o)es$|s$/, "")).join(" ");
export const resolveItem = (name, items) => items.find((i) => stem(i.item) === stem(name)) ?? null;

const plural = (one) => (/(leaf|loaf)$/.test(one) ? one.replace(/f$/, "ves") : /(i|to|sh|ch)$/.test(one) ? `${one}es` : `${one}s`);

export function amount(qty, unit, one) {
  const exact = Math.round(qty * 100) / 100, n = exact < 10 ? exact : unit === "each" ? exact : Math.round(exact);
  if (unit === "each") return one ? `${n} ${n === 1 ? one : plural(one)}` : `${n}`;
  if (unit === "g" && n >= 1000) return `${Math.round(n / 10) / 100}kg`;
  if (unit === "ml" && n >= 1000) return `${Math.round(n / 10) / 100} litres`;
  return `${n}${unit}`;
}

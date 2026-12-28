import { addDays } from "./plan.js";
import { compareSpend } from "./shopping.js";

// estimate is null when the shop was not planned here or had unpriced items.
export function addShop(shops, { date, shop, estimate = null, till }) {
  if (!Number.isInteger(till) || till < 0) throw new Error("Enter the till total in pounds and pence");
  const compared = estimate === null ? { diffPence: null, percent: null } : compareSpend(estimate, till);
  return [...shops, { date, shop, estimate, till, ...compared }];
}

const monday = (iso) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

export function weeklySpend(shops, startingPence) {
  const weeks = new Map();
  for (const s of shops) weeks.set(monday(s.date), (weeks.get(monday(s.date)) ?? 0) + s.till);
  return [...weeks].sort((a, b) => b[0].localeCompare(a[0])).map(([week, pence]) => ({ week, pence, saved: startingPence === null ? null : startingPence - pence }));
}

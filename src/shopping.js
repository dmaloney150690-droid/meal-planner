import { usable } from "./pantry.js";
import { priceFor } from "./prices.js";
import { itemKey, round, sameUnit, toBase } from "./units.js";

// Vague amounts that mean something fresh to buy. The rest ("to taste", pinch,
// splash) are cupboard items: listed to check, but they do not affect the total.
const FRESH = new Set(["handful", "bunch", "sprig"]);

function toCheck(needs, bought, pantry, today) {
  const seen = new Map();
  for (const n of needs) {
    if (n.vagueQty === 0) continue;
    const item = itemKey(n.item);
    const inPantry = pantry.some((b) => !b.cooked && itemKey(b.item) === item && usable(b, today));
    if (inPantry || bought.has(item)) continue;
    const key = `${item}|${n.vagueUnit}`;
    seen.set(key, { item, unit: n.vagueUnit, qty: (seen.get(key)?.qty ?? 0) + (n.vagueQty ?? 1) });
  }
  const plural = (u) => (/(ch|sh)$/.test(u) ? `${u}es` : `${u}s`);
  return [...seen.values()].map(({ item, unit, qty }) => ({
    item,
    amount: unit === "to taste" ? unit : `${Math.ceil(qty)} ${Math.ceil(qty) > 1 ? plural(unit) : unit}`,
    buy: FRESH.has(unit),
  }));
}

const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
// Amounts are kept to 3 decimal places, so a recipe shared into thirds can add up to a
// few thousandths over a full pack, or over what is in the house. That buys nothing.
export const SLACK = 0.008;
export const packsFor = (qty, pack) => Math.max(0, Math.ceil((qty - SLACK) / pack));

// Fresh amounts given as handfuls are bought as whole packs. Roughly how much of
// a pack one of each uses, only to decide between one pack and two.
export const VAGUE_SHARE = { bunch: 1, handful: 0.25, sprig: 0.1 };

// A little fresh food left in a pack simply goes in the dish, up to a quarter
// more than the recipes ask for, so it isn't wasted.
export const goesIn = (left, used) => left > 0.0005 && left <= used * 0.25 + 0.0005;

// needs: [{ item, qty, unit, date? }] from every planned recipe, or
// [{ item, vagueQty, vagueUnit, date? }] where the recipe gives no measurable
// amount. today is the day of the shop. items supplies how long food keeps.
export function shoppingList(needs, pantry, prices, shop, today, items = []) {
  const info = new Map(items.map((i) => [i.item, i]));
  const wanted = new Map();
  for (const n of needs.filter((n) => !n.vagueUnit)) {
    const base = { ...toBase(n), date: n.date && n.date > today ? n.date : today };
    const w = wanted.get(base.item);
    if (w) {
      sameUnit(base.item, base.unit, w.unit);
      w.uses.push(base);
    } else wanted.set(base.item, { unit: base.unit, uses: [base] });
  }

  const buy = [];
  const have = [];
  for (const [item, { unit, uses }] of wanted) {
    uses.sort((a, b) => a.date.localeCompare(b.date));
    const { used, late, shortfall } = allocate(uses, pantryFor(pantry, item, unit), today, info.get(item)?.life);
    if (used > 0) have.push({ item, used, unit });
    if (shortfall <= SLACK) continue;

    const keeps = late > 0 ? { [info.get(item).freezes ? "freeze" : "spoils"]: late } : {};
    const price = priceFor(prices, shop, item);
    if (!price) {
      buy.push({ item, unit, shortfall, packs: null, pence: null, leftover: null, source: null, ...keeps });
      continue;
    }
    const pack = toBase({ item, qty: price.pack, unit: price.unit });
    sameUnit(item, pack.unit, unit);
    const packs = packsFor(shortfall, pack.qty), over = Math.max(0, round(packs * pack.qty - shortfall));
    if (keeps.freeze && goesIn(over, shortfall)) keeps.freeze = round(keeps.freeze + over); // the pack end goes in the last dish
    buy.push({ item, unit, shortfall, pack: pack.qty, packs, pence: packs * price.pence, leftover: over, source: price.source, ...keeps });
  }

  const vague = needs.filter((n) => n.vagueUnit);
  let check = toCheck(vague, new Set([...buy, ...have].map((b) => b.item)), pantry, today);
  for (const item of new Set(check.filter((c) => c.buy).map((c) => c.item))) {
    const price = priceFor(prices, shop, item);
    if (!price) continue;
    const uses = vague.filter((n) => itemKey(n.item) === item && VAGUE_SHARE[n.vagueUnit]);
    const packs = Math.max(1, Math.ceil(round(uses.reduce((t, n) => t + n.vagueQty * VAGUE_SHARE[n.vagueUnit], 0))));
    const i = info.get(item);
    const late = i?.life != null && uses.some((n) => n.date && days(today, n.date) > i.life);
    const amount = check.filter((c) => c.item === item && c.buy).map((c) => c.amount).join(" and ");
    const pack = toBase({ item, qty: price.pack, unit: price.unit });
    buy.push({ item, unit: pack.unit, shortfall: null, vague: amount, pack: pack.qty, packs, pence: packs * price.pence, leftover: null, source: price.source, ...(late ? { [i.freezes ? "freeze" : "spoils"]: pack.qty * packs } : {}) });
    check = check.filter((c) => c.item !== item || !c.buy);
  }
  return { buy, have, check };
}

// Batches of one item, shortest-dated first.
export function pantryFor(pantry, item, unit) {
  const mine = pantry.filter((b) => !b.cooked && itemKey(b.item) === item);
  if (mine.some((b) => b.plenty)) return [{ qty: Infinity }];
  return mine.map((b) => {
    const base = toBase(b);
    sameUnit(item, base.unit, unit);
    return { ...b, ...base };
  }).sort((a, b) => (a.useBy ?? "9999").localeCompare(b.useBy ?? "9999"));
}

// Match uses (in date order) to pantry batches still good on the day. late is
// the bought amount needed after it would go off.
export function allocate(uses, batches, today, life) {
  const left = batches.map((b) => b.qty);
  let used = 0, shortfall = 0, late = 0;
  for (const u of uses) {
    let want = u.qty;
    for (let i = 0; i < batches.length && want > 0; i++) {
      if (!usable(batches[i], u.date)) continue;
      const take = Math.min(want, left[i]);
      left[i] -= take;
      want = round(want - take);
      used += take;
    }
    shortfall += want;
    if (want > 0 && life != null && days(today, u.date) > life) late += want;
  }
  return { used: round(used), shortfall: round(shortfall), late: round(late), left };
}

// What the fresh food left in bought packs cost, in pence, not counting pack ends
// small enough to go in the dish.
export function freshLeft(list, items) {
  const fresh = new Set(items.filter((i) => i.life !== null).map((i) => i.item));
  return list.buy.reduce((t, b) => t + (fresh.has(b.item) && b.leftover > 0 && b.packs && !goesIn(b.leftover, b.shortfall) ? ((b.leftover / b.pack) * b.pence) / b.packs : 0), 0);
}

// complete is false when something to buy has no price, so the total is a minimum.
export function totalSpend({ buy, check = [] }) {
  return { pence: buy.reduce((sum, b) => sum + (b.pence ?? 0), 0), complete: buy.every((b) => b.pence !== null) && !check.some((c) => c.buy) };
}

export function compareSpend(estimatePence, tillPence) {
  const diffPence = tillPence - estimatePence;
  return { diffPence, percent: estimatePence ? Math.round((diffPence / estimatePence) * 100) : null };
}

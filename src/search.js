import { usable } from "./pantry.js";
import { priceFor } from "./prices.js";
import { goesIn, packsFor, pantryFor, SLACK, VAGUE_SHARE } from "./shopping.js";
import { itemKey, round } from "./units.js";

// Finds the plan with the lowest score. In order of importance: every meal
// filled, nothing eaten after it goes off, within budget, protein met, then
// little fresh food left over, varied dishes and cheap. Weights are in pence: 1g
// of missing protein counts as £6, a calorie over the daily limit £10, a repeated dish £9, and fresh food left at the
// end five times what it cost. One dish twice in a day, or more often than
// mostOften, costs far more, so saving food never means the same meal all week.
// Meals the user asked for each count as £2 cheaper than they are, and ones they make already as £5.
const EMPTY = 1e9, GONE_OFF = 1e7, OVER = 1000, GAP = 600, REPEAT = 900, BACK_TO_BACK = 600, ONE_BOWL = 2e5, SAME_DAY = 2000, TOO_OFTEN = 4000, COOK = 60, SNACK_AGAIN = 60, LIKED = 150, ASKED = 200, MINE = 500, WASTE = 5, SHELF = 0.25, EXPIRED = 4, KCAL = 1000, AT_WORK = 1e8;
// Kept simple, each time cooking and each thing to buy costs more, and having a dish again costs less.
const SIMPLE = { cook: 800, again: 300, line: 40, breakfast: 200 };
// While searching, going over budget costs less at first, so the search can pass
// through a dear plan on the way to a better cheap one. The final choice uses OVER.
const OVER_START = 40;

export const isAsked = (r) => /^(gym|home)-/.test(r.id);
export const mostOften = (days) => 2 + Math.ceil(days / 5); // 3 times in 5 days, 4 in a week, 5 in a fortnight
const isoDay = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
export const dayNo = (iso) => Date.parse(iso) / 864e5;

function random(seed) {
  let a = Math.imul(seed, 0x9e3779b9);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Prepares recipes, prices and pantry once. start() returns a running total
// that batches can be added to and taken from cheaply. It must agree with
// shoppingList: a test compares the two.
export function scorer({ bulk = [], inputs, recipes, items, prices, pantry, ratings, buyDate }) {
  const index = new Map(items.map((it, i) => [it.item, i]));
  const inHouse = new Set(pantry.filter((b) => !b.cooked).map((b) => itemKey(b.item)));
  const stock = items.map((it) => (inHouse.has(it.item) ? pantryFor(pantry, it.item, it.unit) : []));
  const inPantry = stock.map((s) => s.some((b) => usable(b, buyDate)));
  const price = items.map((it) => priceFor(prices, inputs.shop, it.item));
  const perishable = items.map((it) => it.life !== null);
  const effort = inputs.simple ? SIMPLE : { cook: COOK, again: REPEAT, line: 0, breakfast: SNACK_AGAIN };
  const first = dayNo(buyDate), end = isoDay(dayNo(inputs.start) + inputs.days);
  const goingOff = stock.map((s) => s.map((b) => !!b.useBy && !b.frozen && b.useBy >= buyDate && b.useBy < end));
  // The last day each pantry batch can be used, as a number so it is quick to compare.
  const until = stock.map((s) => s.map((b) => (b.frozen || !b.useBy ? Infinity : dayNo(b.useBy))));
  const left = new Float64Array(Math.max(1, ...stock.map((s) => s.length)));
  const light = new Map(recipes.map((r) => {
    const needs = [], vague = [];
    for (const n of r.needs) {
      const i = index.get(n.item);
      if (!n.vagueUnit) { if (stock[i][0]?.qty !== Infinity) needs.push([i, n.qty / r.servings]); }
      else if (VAGUE_SHARE[n.vagueUnit] && !inPantry[i]) vague.push([i, (n.vagueQty * VAGUE_SHARE[n.vagueUnit]) / r.servings]);
    }
    return [r.id, { id: r.id, needs, own: needs.filter(([i]) => stock[i].length), vague, all: [...needs, ...vague].map(([i]) => i), protein: r.protein, kcal: r.kcal ?? 0, asked: r.id.startsWith("home-") ? MINE : isAsked(r) ? ASKED : 0, ready: !!r.ready, slow: !!r.handsOn, then: !!r.then, packed: !!r.packed, breakfast: !!r.ready && r.meals.includes("breakfast"), main: r.needs[0]?.item, like: (ratings[r.id] ?? 0) > 0 }];
  }));

  function start() {
    const total = new Float64Array(items.length), share = new Float64Array(items.length);
    const cost = new Float64Array(items.length), waste = new Float64Array(items.length), late = new Float64Array(items.length);
    const uses = stock.map(() => []); // what the plan takes from each food in the pantry, in date order
    const batches = new Set(), protein = new Map(), kcal = new Map(), eaten = new Map(), most = mostOften(inputs.days);
    const tooOften = (n) => TOO_OFTEN * Math.max(0, n - most);
    let pence = 0, wasted = 0, frozen = 0, bad = 0, extra = 0, gap = 0, rich = 0, empty = 0, lines = 0;

    function price1(i) {
      pence -= cost[i]; wasted -= waste[i]; bad -= late[i];
      if (cost[i]) lines--;
      cost[i] = waste[i] = late[i] = 0;
      let need = total[i];
      const it = items[i], p = price[i];
      if (stock[i].length) {
        // The same sums as allocate() in shopping.js, without making new lists:
        // this runs millions of times for one plan.
        const mine = stock[i], last = until[i];
        let short = 0, over = 0;
        for (let k = 0; k < mine.length; k++) left[k] = mine[k].qty;
        for (const u of uses[i]) {
          let want = u.qty;
          for (let k = 0; k < mine.length && want > 0; k++) {
            if (last[k] < u.day) continue;
            const used = Math.min(want, left[k]);
            left[k] -= used;
            want = round(want - used);
          }
          short += want;
          if (want > 0 && it.life !== null && u.day - first > it.life) over += want;
        }
        need = round(short);
        if (round(over) > 0 && !it.freezes) late[i] = 1;
        if (p) for (let k = 0; k < mine.length; k++) if (goingOff[i][k]) waste[i] += (EXPIRED * left[k] * p.pence) / p.pack;
      }
      if (p && need > SLACK) {
        const packs = packsFor(round(need), p.pack);
        cost[i] = packs * p.pence;
        const left = Math.max(0, packs * p.pack - need);
        if (perishable[i] ? !goesIn(left, need) : !it.staple) waste[i] += WASTE * (perishable[i] ? 1 : SHELF) * (left / p.pack) * p.pence;
      } else if (p && total[i] < 0.0005 && share[i] > 0.0005) cost[i] = Math.max(1, Math.ceil(round(share[i]))) * p.pence;
      pence += cost[i]; wasted += waste[i]; bad += late[i];
      if (cost[i]) lines++;
    }

    // What a batch costs apart from its ingredients: freezer space, food past
    // its date, effort and repetition.
    function shape(b, sign) {
      const offset = b.day - first;
      let freeze = false;
      if (offset > 0) for (const i of b.r.all) if (perishable[i] && offset > items[i].life) {
        if (items[i].freezes) freeze = true;
        else if (!stock[i].length) bad += sign;
      }
      if (b.r.slow && b.meals && b.portions < 2) extra += sign * ONE_BOWL; // nobody fills a slow cooker for one bowl
      if (b.r.slow && b.noon) extra += sign * ONE_BOWL; // or has hours to spare before lunch
      if (b.work && !b.r.packed) extra += sign * AT_WORK; // nobody can cook at work
      if (freeze) frozen += sign * b.portions;
      extra += sign * ((b.r.ready ? 0 : effort.cook) - (b.r.like ? LIKED : 0) - b.r.asked * b.meals);
      if (b.r.ready) { // the same yogurt most days is fine
        for (const o of batches) {
          if (o === b) continue;
          if (o.r === b.r) extra += sign * (b.r.breakfast ? effort.breakfast : SNACK_AGAIN);
          else if (b.r.breakfast && o.r.breakfast && o.r.main === b.r.main) extra += sign * effort.breakfast * 0.75; // skyr with something else on it: have eggs some days
        }
        return;
      }
      for (const o of batches) if (o !== b && o.r === b.r) extra += sign * (effort.again + (o.meals && b.meals && o.day <= b.last && b.day <= o.last ? SAME_DAY : o.day <= b.last + 1 && b.day <= o.last + 1 ? BACK_TO_BACK : 0));
      const before = eaten.get(b.r) ?? 0, after = before + sign * (b.r.then ? 1 : b.meals); // leftovers that become another dish aren't the same one again
      extra += tooOften(after) - tooOften(before);
      eaten.set(b.r, after);
    }

    function change(b, sign) {
      if (sign > 0) batches.add(b);
      shape(b, sign);
      if (sign < 0) batches.delete(b);
      for (const [i, per] of b.r.needs) total[i] += sign * per * b.portions;
      for (const [i, per] of b.r.own) {
        const list = uses[i];
        if (sign < 0) { list.splice(list.findIndex((u) => u.b === b), 1); continue; }
        const day = Math.max(b.day, first);
        let at = list.length;
        while (at > 0 && list[at - 1].day > day) at--;
        list.splice(at, 0, { b, day, qty: round(per * b.portions) });
      }
      for (const [i, per] of b.r.vague) share[i] += sign * per * b.portions;
      for (const i of b.r.all) price1(i);
    }
    stock.forEach((s, i) => { if (s.length && s[0].qty !== Infinity) price1(i); });

    return {
      add: (b) => change(b, 1),
      remove: (b) => change(b, -1),
      eat(day, grams, calories = 0) {
        if (inputs.calories) {
          const had = kcal.get(day) ?? 0, past = (n) => Math.max(0, n - inputs.calories);
          rich += past(had + calories) - past(had);
          kcal.set(day, had + calories);
        }
        const before = protein.get(day) ?? 0;
        if (protein.has(day)) gap -= Math.max(0, inputs.protein - before);
        protein.set(day, before + grams);
        gap += Math.max(0, inputs.protein - before - grams);
      },
      leaveEmpty: (n) => { empty += n; },
      result(over = OVER) {
        const base = EMPTY * empty + GONE_OFF * (bad + Math.max(0, frozen - (inputs.freezer ?? 0))) + pence + wasted + extra + effort.line * lines + GAP * gap + KCAL * rich;
        return { points: base + over * Math.max(0, pence - inputs.budget), pence: Math.round(pence), gap };
      },
    };
  }
  // Freezer batches are shopped for whatever the plan, on the first day.
  const batches = bulk.map((b) => ({ r: light.get(b.recipeId), day: first, last: first, portions: b.portions, meals: 0 }));
  return { start: () => { const s = start(); batches.forEach((b) => s.add(b)); return s; }, light };
}

// slots: [{ id, day, meal, recipeId, cooked, portions, done?, leftover? }]
function load(state, light, slots) {
  const batches = new Map();
  for (const s of slots) {
    state.eat(s.day, s.recipeId ? s.portions * light.get(s.recipeId).protein : 0, s.recipeId ? s.portions * light.get(s.recipeId).kcal : 0);
    if (!s.recipeId) state.leaveEmpty(1);
    else if (!s.done && !s.leftover) {
      const b = batches.get(s.cooked);
      if (b) { b.portions += s.portions; b.meals++; b.last = Math.max(b.last, s.day); b.day = Math.min(b.day, s.day); }
      else batches.set(s.cooked, { r: light.get(s.recipeId), day: s.day, last: s.day, portions: s.portions, meals: 1, noon: s.meal === "lunch", work: s.menu === "packed lunch" });
    }
  }
  for (const b of batches.values()) state.add(b);
}

export function scoreSlots({ start, light }, slots) {
  const state = start();
  load(state, light, slots);
  return state.result();
}

// Fills every slot not marked fixed. options: menu -> recipes allowed there.
// Tries random changes, accepting worse ones less and less often, then checks
// every single change until none helps.
const from = (s) => s.menu ?? s.meal; // the list of recipes a slot is filled from
export function search(slots, options, tools, { batch, simple, seed = 1, effort = 1 }) {
  const { start, light } = tools, rand = random(seed), state = start();
  load(state, light, slots.filter((s) => s.fixed));
  const free = slots.filter((s) => !s.fixed && options[from(s)].length);
  state.leaveEmpty(slots.filter((s) => !s.fixed).length - free.length);
  for (const s of slots) if (!s.fixed) state.eat(s.day, 0);
  if (!free.length) return slots;

  // group[k] is the batch slot k eats from: { r, day, last, portions, at: [k, …] }
  const group = free.map(() => null);
  // The meals a slot's batch can also cover: the same meal the next day or, kept simple or
  // for work, the next day's lunch from a dinner, so one evening's cooking does both.
  const packed = (n) => from(n) === "packed lunch";
  const next = free.map((s) => (batch ? free.flatMap((n, k) => (n.day === s.day + 1 && ((n.meal === s.meal && (from(n) === from(s) || packed(n))) || ((simple || packed(n)) && s.meal === "dinner" && n.meal === "lunch")) ? [k] : [])) : []));
  const make = (r, at) => ({ r, at, meals: at.length, noon: free[at[0]].meal === "lunch", work: from(free[at[0]]) === "packed lunch", day: free[at[0]].day, last: free[at.at(-1)].day, portions: at.reduce((t, k) => t + free[k].portions, 0) });
  const put = (g) => { state.add(g); for (const k of g.at) { group[k] = g; state.eat(free[k].day, free[k].portions * g.r.protein, free[k].portions * g.r.kcal); } };
  const take = (g) => { state.remove(g); for (const k of g.at) { group[k] = null; state.eat(free[k].day, -free[k].portions * g.r.protein, -free[k].portions * g.r.kcal); } };
  // Give the slots in at one recipe. Slots that shared a batch with them keep their dish.
  const apply = (r, at) => {
    const old = [...new Set(at.map((k) => group[k]).filter(Boolean))], fresh = [];
    old.forEach(take);
    for (const g of old) { const rest = g.at.filter((k) => !at.includes(k)); if (rest.length) fresh.push(make(g.r, rest)); }
    fresh.push(make(r, at));
    fresh.forEach(put);
    return () => { fresh.forEach(take); old.forEach(put); };
  };
  const pool = Object.fromEntries(Object.entries(options).map(([m, rs]) => [m, rs.map((r) => light.get(r.id))]));
  const lasts = Object.fromEntries(Object.entries(options).map(([m, rs]) => [m, rs.filter((r) => r.keeps >= 2).map((r) => light.get(r.id))]));
  const allowed = Object.fromEntries(Object.entries(pool).map(([m, rs]) => [m, new Set(rs)]));
  const allowedTwo = Object.fromEntries(Object.entries(lasts).map(([m, rs]) => [m, new Set(rs)]));

  free.forEach((s, k) => put(make(pool[from(s)][Math.floor(rand() * pool[from(s)].length)], [k])));
  let best = state.result().points, now = state.result(OVER_START).points, kept = [...group];
  const steps = Math.round(effort * Math.min(260000, 30000 + 9000 * free.length)), hot = 6000, cold = 15;
  for (let i = 0; i < steps; i++) {
    const t = i / steps, heat = hot * (cold / hot) ** t, over = OVER_START * (OVER / OVER_START) ** t, k = Math.floor(rand() * free.length), meal = from(free[k]);
    const two = next[k].length > 0 && rand() < 0.65, choice = two ? lasts : pool;
    if (!choice[meal].length) continue;
    let r = choice[meal][Math.floor(rand() * choice[meal].length)];
    if (rand() < 0.3) { // try a dish already in the plan, to finish its packs
      const g = group[Math.floor(rand() * free.length)].r;
      if ((two ? allowedTwo : allowed)[meal].has(g)) r = g;
    }
    let undo;
    if (rand() < 0.08) { // swap one dish for another everywhere it is eaten
      const undos = [], same = [...new Set(group)].filter((g) => g.r === group[k].r);
      for (const g of same) {
        const m = from(free[g.at[0]]);
        if ((g.at.length > 1 ? allowedTwo : allowed)[m].has(r)) undos.push(apply(r, g.at));
      }
      undo = () => undos.reverse().forEach((u) => u());
    } else undo = apply(r, two ? [k, next[k][Math.floor(rand() * next[k].length)]] : [k]);
    if (i % 500 === 0) { undo(); now = state.result(over).points; continue; } // the weight on budget has moved on
    const p = state.result(over).points;
    if (p <= now || rand() < Math.exp((now - p) / heat)) {
      now = p;
      const final = state.result().points;
      if (final < best - 0.01) { best = final; kept = [...group]; }
    } else undo();
  }

  // Back to the best plan seen, then polish it.
  [...new Set(group)].forEach(take);
  [...new Set(kept)].forEach(put);
  for (let pass = 0, helped = true; pass < 6 && helped; pass++) {
    helped = false;
    for (let k = 0; k < free.length; k++) for (const at of [...next[k].map((n) => [k, n]), [k]]) {
      let pick = null;
      for (const r of (at.length > 1 ? lasts : pool)[from(free[k])]) {
        const undo = apply(r, at), p = state.result().points;
        if (p < best - 0.01) { best = p; pick = r; }
        undo();
      }
      if (pick) { apply(pick, at); helped = true; }
    }
  }
  free.forEach((s, k) => { s.recipeId = group[k].r.id; s.cooked = free[group[k].at[0]].id; });
  return slots;
}

import { addItem } from "./pantry.js";
import { bought, cookedBatch, settle } from "./kitchen.js";
import { amount, estimatesFor, resolveItem, withNutrition } from "./catalog.js";
import { priceFor, setUserPrice } from "./prices.js";
import { MEALS, addDays, eligible, batchNeeds, buildPlan, freezerMeals, handsOn, isSafe, lacks, menuFor, planNeeds, planToMeetProtein, prepPair, rankDishes, shopDay, staleReasons, summarise, swapMeal, useUps } from "./plan.js";
import { shoppingList, totalSpend } from "./shopping.js";
import { addShop, weeklySpend } from "./spend.js";
import { itemKey } from "./units.js";
import { listLink, listText, readListLink } from "./share.js";
import { makeBackup, readBackup } from "./backup.js";
import { qr } from "./qr.js";
import { findMeals, missingFavourites, isFavourite, isHidden, placeMeal, portionCost, rate } from "./meals.js";
import { icon, kindOf } from "./icons.js";

const SHOPS = { tesco: "Tesco", asda: "Asda", sainsburys: "Sainsbury's", aldi: "Aldi", lidl: "Lidl", morrisons: "Morrisons" };
const ALLERGENS = ["celery", "gluten", "crustaceans", "egg", "fish", "lupin", "milk", "molluscs", "mustard", "nuts", "peanuts", "sesame", "soya", "sulphites"];
const KIT = { hob: "Hob", oven: "Oven", airfryer: "Air fryer", microwave: "Microwave", slowcooker: "Slow cooker", blender: "Blender" };
const CHANGED = { budget: "budget", protein: "protein", days: "days", start: "first day", meals: "meals", allergens: "allergies", dislikes: "dislikes", equipment: "equipment", maxMinutes: "cooking time", batch: "batch cooking", freezer: "freezer space", batches: "freezer batches", snacks: "kind of snacks", simple: "the Keep it simple setting", work: "your work days", calories: "the calorie limit", shop: "supermarket", freezerMeals: "freezer meals to eat" };
const KEY = "meal-planner", OWN = "meal-planner-own-recipes";

const [open, catalog] = await Promise.all(["data/recipes.json", "data/items.json"].map((f) => fetch(f).then((r) => r.json())));
const items = catalog.items;
const stored = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
let own = withNutrition(stored(OWN) ?? [], items);
let recipes = [...open, ...own];
const today = () => new Date().toLocaleDateString("en-CA");

const fresh = () => ({
  view: "plan",
  inputs: { shop: "tesco", days: 5, start: today(), budget: 3000, protein: 100, calories: 2400, batch: true, freezer: 20, batches: [], freezerMeals: null, snacks: "quick", simple: true, work: true, maxMinutes: 45, meals: { breakfast: 1, lunch: 1, dinner: 1, snack: 0 }, allergens: [], dislikes: [], equipment: ["hob", "oven", "microwave"] },
  pantry: [], userPrices: [], plan: [], planned: null, ratings: {}, ticked: [], shops: [], startingWeekly: null,
  seed: 1, spent: 0, bought: null, closeGap: null, undo: null, sent: null, backedUp: null, batchSize: 10, listAt: 0, threeMeals: true,
});
function load(saved) {
  const s = { ...fresh(), ...saved, inputs: { ...fresh().inputs, ...saved.inputs }, ratings: { ...saved.ratings }, undo: null }; // an old undo could bring back a recipe that has gone
  // Slow cooker meals arrived with Keep it simple. Turn the slow cooker on once; it can be unticked.
  if (saved.inputs && saved.inputs.simple === undefined && !s.inputs.equipment.includes("slowcooker")) s.inputs.equipment = [...s.inputs.equipment, "slowcooker"];
  // Breakfast used to start switched off. Turn it on once; it can be turned off again.
  if (saved.inputs && !saved.threeMeals && !s.inputs.meals.breakfast) s.inputs.meals = { ...s.inputs.meals, breakfast: 1 };
  s.pantry = s.pantry.map((b) => ({ ...b, item: itemKey(b.item) }));
  if (s.planned) s.planned = { snacks: "quick", simple: false, work: false, calories: null, ...s.planned };
  // Ratings for open recipes that have been taken out of the app mean nothing now.
  s.ratings = Object.fromEntries(Object.entries(s.ratings).filter(([id]) => !/^(nhs|wikibooks|based|own|meal|quick|slow|packed|gym|home|snack|breakfast)-/.test(id) || open.some((r) => r.id === id)));
  s.plan = s.plan.map((x) => ({ cooked: x.id, ...x, recipeId: recipes.some((r) => r.id === x.recipeId) ? x.recipeId : null }));
  s.inputs.batches = s.inputs.batches.filter((b) => recipes.some((r) => r.id === b.recipeId));
  if (addDays(s.inputs.start, s.inputs.days - 1) < today()) s.inputs.start = today(); // last plan is over
  return s;
}
let state = load(stored(KEY) ?? {});
// The app opens on the plan, unless the list was in use in the last 3 hours: that is a shop in progress.
if (!(state.view === "list" && Date.now() - state.listAt < 3 * 3600e3)) state.view = "plan";
let installer = null; // the browser's offer to install, once it makes one
let code = null; // QR code on show
const browse = { find: "", meal: "", only: "", shown: 20, adding: null }; // the Meals screen
let due = false; // the screen needs drawing again once the user stops typing
let gapJob = 0;
let checking = false; // working out what meeting the protein target would cost
let finding = ""; // food being looked for in the pantry
const folds = new Set(); // sections of the setup screen left open
let picking = null; // freezer dishes on offer: "some", "all", or "prep" for a session of two
let turn = 0; // which pair of dishes the prep session offers
let kind = ""; // kind of freezer dish being looked at
let editing = null; // item whose price is being changed
let planning = false; // the plan settings are open, on a phone with a plan already made
let toastTimer;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pounds = (p) => `£${(p / 100).toFixed(2)}`;
const pence = (v) => { const m = /^£?\s*(\d+)(?:\.(\d{1,2}))?$/.exec(String(v).trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN; };
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const day = (iso, o = { weekday: "long", day: "numeric", month: "short" }) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", o);
const catalogue = new Map(items.map((i) => [i.item, i]));
const info = (name) => catalogue.get(name);
// A food as the screen shows it, on its own and inside a sentence.
const named = (item) => info(item)?.label ?? cap(item);
const inText = (item) => info(item)?.label ?? item;
const qty = (item, n, unit) => amount(n, unit, info(item)?.one);
let byId = { from: null };
function recipe(id) {
  if (byId.from !== recipes) byId = { from: recipes, map: new Map(recipes.map((r) => [r.id, r])) };
  return byId.map.get(id);
}

let priced = {};
function prices() {
  const { inputs: { shop }, userPrices } = state;
  if (priced.shop !== shop || priced.userPrices !== userPrices) priced = { shop, userPrices, rows: [...estimatesFor(shop, catalog), ...userPrices] };
  return priced.rows;
}
const extras = () => ({ ratings: state.ratings, pantry: state.pantry, prices: prices(), today: today() });
// Worked out once, then kept until something it depends on changes.
let last = {};
function current() {
  const { inputs, pantry, plan, spent } = state, rows = prices(), date = shopDay(inputs, today()), key = JSON.stringify([inputs, state.planned, date, spent]);
  if (last.key === key && last.pantry === pantry && last.plan === plan && last.rows === rows && last.recipes === recipes) return last.value;
  const needs = planNeeds(plan, recipes);
  const buy = (n) => shoppingList(n, pantry, rows, inputs.shop, date, items);
  const all = [...needs, ...batchNeeds(inputs.batches, recipes, date)], list = buy(all);
  const stale = state.planned ? staleReasons(state.planned, inputs) : [];
  if (plan.some((s) => !s.done && recipe(s.recipeId)?.shops?.includes(inputs.shop) === false)) stale.push("shop");
  const value = { list, ups: useUps(all, pantry, list, items), bulk: inputs.batches.length ? totalSpend(list).pence - totalSpend(buy(needs)).pence : 0, sum: summarise(plan, recipes, list, inputs, spent), stale };
  last = { key, pantry, plan, rows, recipes, value };
  return value;
}

// Slow work goes to a second thread. If this browser has none, it is done here.
let worker, jobNo = 0;
const waiting = new Map(), here = { plan: buildPlan, meet: planToMeetProtein };
function startWorker() {
  if (worker !== undefined) return;
  try {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (w) data.error ? w.no(new Error(data.error)) : w.yes(data.value); };
    worker.onerror = () => { worker = null; for (const w of waiting.values()) w.retry(); waiting.clear(); };
    worker.recipes = null;
  } catch { worker = null; }
}
function think(job, inputs, more) {
  startWorker();
  const local = () => (job === "dishes" ? rankDishes(recipes, inputs, items, more) : here[job](inputs, recipes, items, more));
  if (!worker) return new Promise((done) => setTimeout(() => done(local()), 40)); // let the message show
  if (worker.recipes !== recipes) { worker.postMessage({ id: 0, job: "load", args: { recipes, items } }); worker.recipes = recipes; }
  return new Promise((yes, no) => { const id = ++jobNo; waiting.set(id, { yes, no, retry: () => yes(local()) }); worker.postMessage({ id, job, args: { inputs, more } }); });
}

const estimated = (r) => (r.proteinEstimated ? " (estimated)" : "");
// Estimates are said once for each meal, after the figures they belong to.
const guess = (r) => (r.kcalEstimated ? (r.proteinEstimated ? " (estimates)" : " (estimate)") : r.proteinEstimated ? " (protein estimated)" : "");
const energy = (r, n = 1) => (r.kcal ? `${Math.round(r.kcal * n).toLocaleString("en-GB")} calories${r.fibre >= 0.5 ? `, ${Math.round(r.fibre * n)}g fibre` : ""}${guess(r)}` : guess(r).trim());
// Short on a row, in full once it is open.
const brief = (r, n = 1) => `${Math.round(r.protein * n)}g protein${r.kcal ? `, ${Math.round(r.kcal * n).toLocaleString("en-GB")} calories` : ""}`;
const more = (r, n = 1) => { const f = r.kcal && r.fibre >= 0.5 ? `${Math.round(r.fibre * n)}g fibre` : "", g = r.kcalEstimated ? (r.proteinEstimated ? "figures are estimates" : "calories are an estimate") : r.proteinEstimated ? "protein is an estimate" : ""; return f || g ? `<p class="soft small">${cap([f, g].filter(Boolean).join(", "))}</p>` : ""; };
const facts = (r, n = 1) => [`${Math.round(r.protein * n)}g protein`, energy(r, n)].filter(Boolean).join(r.kcal ? ", " : " ");
const warn = (html) => `<div class="note">${icon("alert")}<div>${html}</div></div>`;
const meter = (part, whole, bad = false) => `<span class="meter ${bad ? "bad" : ""}" aria-hidden="true"><i style="width:${Math.min(100, whole ? (part / whole) * 100 : 100).toFixed(0)}%"></i></span>`;
const credit = (r) => (r.source.book ? `From your copy of ${esc(r.source.book)}${r.source.page ? `, page ${esc(r.source.page)}` : ""}` : `${r.source.url ? `<a href="${esc(r.source.url)}" target="_blank" rel="noopener">${r.ready ? "Where the figure is from" : "Original recipe"}</a>. ` : ""}${esc(r.source.credit)}. Licence: ${esc(r.source.licence)}`);
// Sections that open and close. What is inside is only built once it is opened.
const inside = new Map();
const fold = (id, title, now, body) => { inside.set(id, body); return `<details class="fold" data-fold="${id}" ${folds.has(id) ? "open" : ""}><summary><span>${title}</span><span class="soft">${now}</span>${icon("down")}</summary><div class="body">${folds.has(id) ? body() : ""}</div></details>`; };

// Where a food lives at home, which is not always its supermarket aisle.
const AT_HOME = { "Rice, pasta and grains": "Rice, pasta and grains", "Sauces and dressings": "Sauces and condiments", "Baking and snacks": "Baking, nuts and crackers", "Dairy and eggs": "Fridge: dairy and eggs", "Meat and fish": "Fridge: meat and fish", "Fruit and veg": "Fruit and veg", "Bakery": "Bread and wraps", "Frozen": "Freezer", "Snacks and protein": "Protein snacks and shakes" };
const PLACES = ["Spices and seasonings", "Tinned goods", "Jars and pastes", "Rice, pasta and grains", "Oils, vinegars and cooking wine", "Sauces and condiments", "Baking, nuts and crackers", "Fridge: dairy and eggs", "Fridge: meat and fish", "Fruit and veg", "Bread and wraps", "Freezer", "Protein snacks and shakes"];
const plentiful = (i) => i.aisle.startsWith("Oils"); // not worth measuring
const placeOf = (i) => plentiful(i) ? (i.pack === 80 && i.unit === "ml") || ["salt", "black pepper", "msg", "stock cubes"].includes(i.item) ? PLACES[0] : PLACES[4] : i.aisle === "Tins and jars" ? i.unit === "each" || ["sweetcorn", "coconut milk"].includes(i.item) ? PLACES[1] : PLACES[2] : AT_HOME[i.aisle];
const places = Map.groupBy ? Map.groupBy(items, placeOf) : items.reduce((m, i) => m.set(placeOf(i), [...(m.get(placeOf(i)) ?? []), i]), new Map());
for (const list of places.values()) list.sort((a, b) => b.staple - a.staple || a.item.localeCompare(b.item));
const held = (i) => state.pantry.some((b) => b.item === i.item && !b.cooked);
const foodChip = (i) => `<label><input type="checkbox" data-staple="${esc(i.item)}" ${held(i) ? "checked" : ""}>${esc(named(i.item))}</label>`;
const found = () => { const w = finding.trim().toLowerCase(), hits = w.length < 2 ? [] : items.filter((i) => i.item.toLowerCase().includes(w)).slice(0, 24); return w.length < 2 ? "" : hits.length ? `<div class="chips">${hits.map(foodChip).join("")}</div>` : '<p class="soft small">No match. Add it under Something else.</p>'; };
function stock(i) { return plentiful(i) ? [...state.pantry, { item: i.item, plenty: true }] : addItem(state.pantry, { item: i.item, qty: i.pack, unit: i.unit, ...(i.life !== null && { useBy: addDays(today(), i.life), typical: true }) }); }
const staleNote = (stale) => stale.length ? warn(`<p><strong>This plan is out of date.</strong> Changed since you made it: ${stale.map((k) => CHANGED[k]).join(", ")}.</p><button class="btn" data-act="replan">Replan, keep locked meals</button>`) : "";
const empty = (title, text) => `<section class="empty"><h1>${title}</h1><p class="soft">${text}</p><button class="btn main" data-go="plan">Go to Plan</button></section>`;
// The top of the Plan screen, which is home. The drawing was made for this app.
const ART = '<svg class="art" viewBox="0 0 150 72" aria-hidden="true"><path d="M4 66h142M34 34h62v20a12 12 0 0 1-12 12H46a12 12 0 0 1-12-12zM30 34h70M34 42h-8a4 4 0 0 0 0 8h8M96 42h8a4 4 0 0 1 0 8h-8M44 30c4-8 38-8 42 0M65 24v-4M52 14c-3-4 3-6 0-10M78 14c-3-4 3-6 0-10M118 66c-8 0-10-8-8-14s6-8 10-8 9 2 10 8-2 14-12 14zM120 44c0-5 3-8 7-9M120 44c-1-5-5-7-8-7"/></svg>';
const hello = (title, text) => `<header class="hello"><div><h1>${title}</h1><p class="soft">${text}</p></div>${ART}</header>`;
const stepper = (label, name, value, min, max) => `<div class="stepper"><span id="l-${name}">${label}</span><div><button class="btn" data-step="${name}" data-by="-1" aria-label="Fewer: ${label}" ${value <= min ? "disabled" : ""}>${icon("minus")}</button><output aria-labelledby="l-${name}">${value}</output><button class="btn" data-step="${name}" data-by="1" aria-label="More: ${label}" ${value >= max ? "disabled" : ""}>${icon("plus")}</button></div></div>`;
const inWords = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
const goText = () => (!state.plan.length ? "Plan my week" : finished() ? "Plan my next week" : "Replan my week");
const wide = matchMedia("(min-width: 64rem)"); // room for the plan settings at the side

// The plan and pantry with the days gone by counted as eaten.
const settled = () => (state.plan.some((s) => s.recipeId && !s.done && s.date < today()) ? settle(state.plan, recipes, state.pantry, today(), current().ups) : state);
const inUse = (now) => state.spent > 0 || now.pantry !== state.pantry || state.plan.some((s) => s.done);
const finished = () => state.plan.length > 0 && state.plan.every((s) => s.date < today());
// The first day of the next plan. A week that has been shopped for or cooked from keeps
// its days. One that was only looked at starts again from today.
function firstDay(now = settled()) {
  const { start, days } = state.inputs, t = today();
  return start >= t || (inUse(now) && !finished() && addDays(start, days - 1) >= t) ? start : t;
}

// Everything a plan is made from, at the top of the Plan screen. On a phone it folds
// down to one line and a button once the plan is made and nothing has changed.
function planner(stale = [], sum = null) {
  const n = state.inputs, made = state.plan.length > 0, over = finished(), on = MEALS.filter((m) => n.meals[m]), first = firstDay();
  const changed = over ? [] : [...stale, ...["protein", "budget"].filter((k) => state.planned && state.planned[k] !== n[k])], shut = made && !over && !changed.length && !wide.matches;
  if (shut && !planning) return `<section class="panel planner"><p><strong>${cap(inWords(on))}</strong> for ${n.days} ${n.days === 1 ? "day" : "days"}. ${sum.complete ? "About" : "At least"} ${pounds(sum.pence)} of ${pounds(n.budget)}, with ${Math.round(sum.days.reduce((t, d) => t + d.protein, 0) / sum.days.length)}g of ${n.protein}g protein a day.</p><button class="btn main" data-act="settings">Change this plan</button></section>`;
  return `<section class="panel planner" aria-label="Plan settings">
    <fieldset><legend>Meals each day</legend><div class="chips">${MEALS.map((m) => `<label><input type="checkbox" data-meal="${m}" ${n.meals[m] ? "checked" : ""}>${cap(m)}</label>`).join("")}</div></fieldset>
    <div class="grid">
      <label>Protein a day (g)<input inputmode="numeric" data-in="protein" value="${n.protein}"></label>
      <label>Most calories a day<input inputmode="numeric" data-in="calories" value="${n.calories ?? ""}" placeholder="No limit"></label>
      <label>Budget (£)<input inputmode="decimal" data-in="budget" value="${(n.budget / 100).toFixed(2)}"></label>
      <label>Supermarket<select data-in="shop">${Object.entries(SHOPS).map(([v, l]) => `<option value="${v}" ${v === n.shop ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Days<select data-in="days">${Array.from({ length: 14 }, (_, i) => `<option ${i + 1 === n.days ? "selected" : ""}>${i + 1}</option>`).join("")}</select></label>
      <label>First day<input type="date" data-in="start" value="${first}" min="${first < today() ? first : today()}" required></label>
    </div>
    ${over ? "<p><strong>This plan has finished.</strong> Plan your next week here.</p>" : changed.length ? `<p><strong>Changed since you made this plan:</strong> ${inWords(changed.map((k) => CHANGED[k]))}. Replan to use the new settings.</p>` : ""}
    <button class="btn main" data-act="replan">${goText()}</button>
    ${made && !over ? '<p class="soft small">Replanning keeps the meals you\'ve locked.</p>' : ""}
    ${shut ? '<button class="btn text" data-act="settings">Close</button>' : ""}
    <button class="btn text" data-go="setup">Foods at home and allergies</button></section>`;
}
const PLANNING = '<div role="status"><div class="top"><h1>Planning your meals</h1></div><div class="wait"><i class="tall"></i><i class="line"></i><i></i><i></i></div></div>';

const views = {
  setup() {
    const { inputs: n, pantry } = state;
    const chips = (name, all, on) => `<div class="chips">${Object.entries(all).map(([v, l]) => `<label><input type="checkbox" data-set="${name}" value="${v}" ${on.includes(v) ? "checked" : ""}>${l}</label>`).join("")}</div>`;
    const leftOut = n.allergens.length + n.dislikes.length;
    const toggle = (name, title, text) => `<label class="toggle"><span>${title}<span class="small soft">${text}</span></span><input type="checkbox" role="switch" data-in="${name}" ${n[name] ? "checked" : ""}></label>`;
    return `<div class="setup"><div class="top"><h1>Setup</h1><div class="wide-only"><button class="btn main" data-act="replan">${goText()}</button></div></div>
    <div class="two"><div>
    <section class="panel">
    <div>${toggle("simple", "Keep it simple", n.simple ? "Meals need 25 minutes or less at the cooker, weekday breakfasts are eggs or skyr, and the plan eats from your freezer every day it can." : "Any recipe can turn up on any day, including cooked breakfasts and longer dinners.")}</div>
    <div class="rule">${toggle("work", "I'm at work Monday to Friday", n.work ? `Weekday lunches are never cooked on the day. They're ${n.batch ? "left over from the night before, " : ""}out of the freezer, or a packed lunch that takes 15 minutes or less.` : "Lunch can be cooked on any day.")}</div></section>
    ${freezerSection(stepper)}</div><div>
    <section class="block"><h2>Already in the house</h2>
    <p class="soft">Tick what you have and the plan uses it first. Spices and oils count as plenty. Other foods start as one full pack.</p>
    <label class="find">Find a food${icon("search")}<input type="search" data-find value="${esc(finding)}" placeholder="chickpeas, paprika, eggs" autocomplete="off"></label>
    <div id="found">${found()}</div>
    <div class="folds">
    ${pantry.length ? fold("have", "What you have", `${pantry.length} ${pantry.length === 1 ? "item" : "items"}`, () => `<ul class="rows">${pantry.map((b, i) => `<li><span><strong>${esc(b.cooked ? recipe(b.cooked)?.title ?? cap(b.item) : named(b.item))}</strong> ${b.plenty ? "plenty" : b.cooked ? `cooked, ${b.qty} ${b.qty === 1 ? "portion" : "portions"}` : `<label class="much"><input inputmode="decimal" data-much="${i}" value="${b.qty}" aria-label="Amount of ${esc(b.item)}">${b.unit === "each" ? info(b.item)?.one ? `${info(b.item).one}s` : "" : b.unit}</label>`}${b.frozen ? ", frozen" : ""}${b.useBy ? `<br><label class="useby small ${b.useBy < today() ? "over" : "soft"}">${b.useBy < today() ? "Past its use-by, not counted" : b.typical ? "Use by, my guess: check the packet" : "Use by"} <input type="date" data-useby="${i}" value="${b.useBy}"></label>` : ""}</span><span class="acts">${b.useBy && b.useBy >= today() && (b.cooked ? recipe(b.cooked)?.freezes : info(b.item)?.freezes) ? `<button class="btn" data-freeze="${i}" aria-label="Freeze ${esc(b.item)}">Freeze</button>` : ""}<button class="btn text" data-drop="${i}" aria-label="Remove ${esc(b.item)}">Remove</button></span></li>`).join("")}</ul>`) : ""}
    ${PLACES.map((p) => { const all = places.get(p) ?? [], n = all.filter(held).length, usual = all.filter((i) => i.staple && !held(i)); return fold(p, p, n ? `${n} of ${all.length}` : `${all.length}`, () => `${usual.length > 1 ? `<button class="btn" data-usual="${esc(p)}">Tick the ${usual.length} usual ones</button>` : ""}<div class="chips">${all.map(foodChip).join("")}</div>`); }).join("")}
    ${fold("other", "Something else", "", () => `<form data-form="pantry" class="addrow">
      <label>Food<input name="item" list="names" required autocomplete="off"></label>
      <label>Amount<input name="qty" inputmode="decimal" required></label>
      <label>Unit<select name="unit"><option value="g">g</option><option value="kg">kg</option><option value="ml">ml</option><option value="l">litres</option><option value="each">items</option></select></label>
      <label class="full">Use-by date (optional)<input type="date" name="useBy"></label>
      <button class="btn full">Add to pantry</button>
    </form>
    <datalist id="names">${items.map((i) => `<option value="${esc(i.label ?? i.item)}">`).join("")}</datalist>`)}
    </div></section>
    <section class="block"><h2>Settings</h2>
    <div class="folds">
    ${fold("portions", "Portions and snacks", "", () => `    <p class="soft small">Raise these if you cook for more than one person. Turn meals on and off on Plan.</p>
    ${MEALS.filter((m) => n.meals[m]).map((m) => stepper(`${cap(m)} portions`, m, n.meals[m], 1, 6)).join("")}
    ${n.meals.snack ? `<div class="chips"><label><input type="radio" name="snacks" data-in="snacks" value="quick" ${n.snacks === "quick" ? "checked" : ""}>Grab and go snacks</label><label><input type="radio" name="snacks" data-in="snacks" value="any" ${n.snacks === "any" ? "checked" : ""}>Baked and cooked too</label></div>` : ""}`)}
    ${fold("cook", "Time and equipment", `up to ${n.maxMinutes} minutes`, () => `    <label>Longest cooking time (minutes)<input inputmode="numeric" data-in="maxMinutes" value="${n.maxMinutes}"></label>
    ${toggle("batch", "Batch cook", "A dish covers 2 days if it keeps.")}
    ${stepper("Freezer space (portions)", "freezer", n.freezer, 0, 40)}
    <p class="soft small">For frozen meals, and fresh food that would go off before the day you cook it. At 0, the plan only uses food that lasts.</p>
    <h3>Equipment</h3>${chips("equipment", KIT, n.equipment)}`)}
    ${fold("foods", "Foods to leave out", leftOut ? `${leftOut} left out` : "none", () => `    ${chips("allergens", Object.fromEntries(ALLERGENS.map((a) => [a, cap(a)])), n.allergens)}
    <p class="soft small">Allergy tags are worked out from ingredient names and have not been verified. Check the full ingredients and packets before cooking.</p>
    <label>Dislikes, separated by commas<input data-in="dislikes" value="${esc(n.dislikes.join(", "))}" placeholder="mushrooms, aubergine"></label>`)}
    ${fold("recipes", "Recipes", `${recipes.length}`, () => `    <p>${open.length} open recipes${own.length ? ` and ${own.length} from your own books` : ""}.</p>
    <label class="btn file">${own.length ? "Replace my book recipes" : "Add my book recipes"}<input type="file" accept=".json,application/json" data-import></label>
    <p class="soft small">Choose the file my-recipes.json. It stays on this device.</p>`)}
    ${fold("device", "Backup and this device", state.backedUp ? `saved ${day(state.backedUp, { day: "numeric", month: "short" })}` : "not backed up", () => `    <p>Everything you enter is kept only on this device. Save a backup now and then, or to move to another device.${state.backedUp ? ` Last saved ${day(state.backedUp)}.` : ""}</p>
    <div class="acts"><button class="btn" data-act="backup">Save a backup</button><label class="btn file">Restore a backup<input type="file" accept=".json,application/json" data-restore></label></div>
    ${own.length ? '<p class="soft small">The backup includes your book recipes, so keep it to yourself.</p>' : ""}`)}
    </div>
    ${installer ? '<button class="btn wide" data-act="install">Install the app</button>' : ""}</section></div></div>
    <div class="dock"><button class="btn main" data-act="replan">${goText()}</button></div></div>`;
  },

  plan() {
    if (!state.plan.length) return `${hello("Plan your week", "Pick your meals and targets, then plan.")}<div class="start">${planner()}</div>${batchCards()}`;
    const { sum, stale, bulk, ups } = current(), { inputs } = state;
    const ahead = sum.days.filter((d) => d.date >= today()), worst = ahead.filter((d) => d.gap > 0), high = ahead.filter((d) => d.extra), tight = inputs.calories && worst.some((d) => d.kcal > inputs.calories * 0.85);
    const problems = [
      sum.overBudget && warn(`<p><strong>${pounds(sum.overBudget)} over budget.</strong> ${bulk ? "Your freezer batch is part of this. Make fewer portions, eat more of them in this plan, or raise the budget." : "This is the closest plan I found. Raise the budget, plan fewer meals, or add what you already have in setup."}</p>`),
      worst.length && warn(`<p><strong>Protein target missed on ${worst.length} of ${ahead.length} ${ahead.length === 1 ? "day" : "days"}.</strong> The biggest gap is ${Math.round(Math.max(...worst.map((d) => d.gap)))}g. ${checking ? "Working out what it would cost to close it." : state.closeGap?.key !== gapKey(sum) ? "Replan to see what it would cost to close it." : state.closeGap.cost ? `The cheapest plan I found that meets it costs about ${pounds(state.closeGap.cost)}, which is ${pounds(Math.max(0, state.closeGap.cost - inputs.budget))} over your budget.` : tight ? "Your calorie limit is what's stopping it: raise the limit or lower the protein target." : "Money alone won't fix it: turn on another meal, or allow more time or foods."}${!checking && inputs.simple && state.closeGap && !state.closeGap.cost && !tight ? " Turning off Keep it simple gives more choice too." : ""}</p>`),
      high.length && warn(`<p><strong>Over ${inputs.calories.toLocaleString("en-GB")} calories on ${high.length} of ${ahead.length} ${ahead.length === 1 ? "day" : "days"}.</strong> The most is ${Math.max(...high.map((d) => d.extra)).toLocaleString("en-GB")} too many. ${stale.length ? "Replan to bring it down." : "Swap a bigger meal, unlock one, or lower the portions."}</p>`),
      sum.unfilled && warn(`<p><strong>${sum.unfilled} ${sum.unfilled === 1 ? "meal has" : "meals have"} no recipe${stale.length ? "" : " that fits"}.</strong> ${stale.length ? "Replan to fill the gaps." : "Allow more time, equipment or foods, or turn that meal off."}</p>`),
    ].filter(Boolean);
    const date = (d) => day(d.date, { weekday: "short", day: "numeric", month: "short" });
    const section = (d) => `<section class="day block" id="day-${d.date}"><header><h2>${day(d.date, { weekday: "long" })}</h2><p class="small soft">${day(d.date, { day: "numeric", month: "short" })}. <span class="${d.gap ? "over" : ""}">${Math.round(d.protein)}g of ${inputs.protein}g protein</span>, <span class="${d.extra ? "over" : ""}">${d.kcal.toLocaleString("en-GB")}${d.extra ? ` of ${inputs.calories.toLocaleString("en-GB")}` : ""} calories</span>, ${d.fibre}g fibre</p></header>
      <div class="panel">${state.plan.filter((s) => s.date === d.date).map((s) => mealCard(s, ups)).join("")}</div></section>`;
    return `${hello("Your week", sum.days.length > 1 ? `${date(sum.days[0])} to ${date(sum.days.at(-1))}` : date(sum.days[0]))}<div class="cols plan">${planner(stale, sum)}
    <div class="days">${problems.length ? `<div class="notes">${problems.join("")}</div>` : ""}
    ${sum.days.length > 1 ? `<div class="strip">${sum.days.map((d) => `<button data-day="${d.date}" class="${d.gap ? "short" : ""}" aria-label="Go to ${day(d.date)}, ${Math.round(d.protein)}g protein"><span>${day(d.date, { weekday: "short" })}</span><strong>${Math.round(d.protein)}g</strong></button>`).join("")}</div>` : ""}
    ${sum.days.map(section).join("")}${batchCards(bulk, ups)}</div>
    <aside><h2>Week totals</h2>${totals(sum)}</aside></div>`;
  },

  meals() {
    const chip = (group, value, label) => `<button class="chip" data-show="${group}" data-value="${value}" aria-pressed="${browse[group] === value}">${label}</button>`, out = recipes.length - suitable().length;
    return `<div class="meals"><div class="top"><h1>Meals</h1></div>
    <div class="search"><label class="find">Find a meal or ingredient${icon("search")}<input type="search" data-findmeal value="${esc(browse.find)}" placeholder="chilli, chicken, beans" autocomplete="off"></label>
    <div class="chips">${chip("only", "favourites", "Favourites")}${MEALS.map((m) => chip("meal", m, cap(m))).join("")}${chip("only", "hidden", "Not suggested")}</div></div>
    ${out ? `<p class="soft small">${out} more are left out because of your allergies, dislikes or shop.</p>` : ""}
    <div id="results">${mealResults()}</div></div>`;
  },

  list() {
    if (!state.plan.length && !state.inputs.batches.length) return sentList() || empty("Nothing to buy yet", "Your shopping list appears once you have a plan.");
    const { list, sum, stale, ups } = current();
    const aisles = [...new Set(items.map((i) => i.aisle))].map((a) => [a, list.buy.filter((b) => info(b.item)?.aisle === a)]).filter(([, b]) => b.length);
    const cost = `${sum.complete ? "" : "At least "}<b class="${sum.overBudget ? "over" : ""}">${pounds(sum.pence)}</b> of ${pounds(state.inputs.budget)}${state.spent ? `, ${pounds(state.spent)} already bought` : ""}`;
    const put = (where) => (list.buy.length ? `<div class="${where}"><button class="btn main" data-act="bought" ${list.buy.some((b) => state.ticked.includes(b.item)) ? "" : "disabled"}>Put ticked items in the pantry</button></div>` : "");
    return `${sentList()}<header class="heading"><h1>${SHOPS[state.inputs.shop]} list</h1><p class="soft">${cost}</p></header>${staleNote(stale)}<div class="cols"><aside>${put("wide-only")}
    ${list.buy.length ? `<div class="acts even">${navigator.share ? '<button class="btn" data-act="share">Share</button>' : ""}<button class="btn" data-act="copy">Copy</button><button class="btn" data-act="qr" aria-expanded="${!!code}">${code ? "Hide QR" : "QR code"}</button></div>${code ?? ""}` : ""}
    <p class="soft small">Estimates are rough and start the same for every shop. Tap a price to correct it.</p></aside><div class="first">
    ${aisles.length ? `<section class="block"><h2>To buy</h2>${aisles.map(([a, buy]) => `<h3 class="aisle">${a}</h3><ul class="shelf">${buy.map(ticketRow).join("")}</ul>`).join("")}</section>` : "<p>You already have everything for this plan.</p>"}
    ${list.check.length ? `<section class="block"><h2>Check you have</h2><p class="soft small">The recipe gives no exact amount, so these are not in the total.</p><ul class="rows">${list.check.map((c) => `<li><label class="tick"><input type="checkbox" data-tick="check:${esc(c.item)}" ${state.ticked.includes(`check:${c.item}`) ? "checked" : ""}> ${esc(named(c.item))}</label><span class="soft">${c.amount === "to taste" && !items.find((i) => i.item === c.item)?.staple ? "amount not given" : c.amount}${c.buy ? ", fresh" : ""}</span></li>`).join("")}</ul></section>` : ""}
    ${list.have.length ? `<section class="block"><h2>Already have</h2><ul class="rows">${list.have.map((h) => `<li><span>${esc(named(h.item))}</span><span class="soft">uses ${qty(h.item, h.used, h.unit)}</span></li>`).join("")}</ul></section>` : ""}
    ${leftoverSection(sum.leftovers, ups)}
    <button class="btn wide till-link" data-go="till">Enter the till total</button></div></div>${put("dock")}`;
  },

  till() {
    const { shops, startingWeekly } = state, est = estimate();
    const weeks = weeklySpend(shops, startingWeekly);
    return `<div class="top"><h1>What you spent</h1></div>
    <div class="two till"><div><form data-form="till" class="panel pad grid">
      <label>Till total (£)<input name="till" inputmode="decimal" required></label>
      <label>Date<input type="date" name="date" value="${today()}" required></label>
      <p class="soft small full">${est !== null ? `This will be compared with the ${SHOPS[state.inputs.shop]} estimate of ${pounds(est)} for ${state.bought ? "what you put in the pantry" : "your current list"}.` : "With no shopping list, there is no estimate to compare against."}</p>
    <button class="btn main full">Save shop</button></form></div>
    <div><section class="block"><h2>Weekly spend</h2>
    <label class="field">What you used to spend a week (£)<input data-in="startingWeekly" inputmode="decimal" value="${startingWeekly === null ? "" : (startingWeekly / 100).toFixed(2)}"></label>
    <ul class="rows">${weeks.map((w) => `<li><span>Week of ${day(w.week, { day: "numeric", month: "short" })}</span><span><strong>${pounds(w.pence)}</strong>${w.saved === null ? "" : w.saved >= 0 ? `, ${pounds(w.saved)} less` : `, <span class="over">${pounds(-w.saved)} more</span>`}</span></li>`).join("") || '<li class="soft">Save a shop to see your weekly spend.</li>'}</ul></section>
    ${shops.length ? `<section class="block"><h2>Shops</h2><ul class="rows">${shops.map((s, i) => [s, i]).reverse().map(([s, i]) => `<li><span><strong>${pounds(s.till)}</strong> at ${SHOPS[s.shop]}, ${day(s.date, { day: "numeric", month: "short" })}<br><span class="small soft">${s.estimate === null ? "No estimate" : `Estimate ${pounds(s.estimate)}: ${s.diffPence === 0 ? "exactly right" : `${pounds(Math.abs(s.diffPence))}${s.percent === null ? "" : ` (${Math.abs(s.percent)}%)`} ${s.diffPence > 0 ? "over" : "under"}`}`}</span></span><button class="btn text" data-unshop="${i}" aria-label="Remove shop of ${pounds(s.till)}">Remove</button></li>`).join("")}</ul></section>` : ""}</div></div>`;
  },
};

// What the till total is compared with: food bought since the last till total,
// or the whole list if nothing has been put in the pantry yet.
function estimate() {
  if (state.bought !== null) return state.bought;
  const { list } = current();
  return list.buy.length ? list.buy.reduce((t, b) => t + (b.pence ?? 0), 0) : null;
}

// The cost of closing the protein gap is worked out for one plan, so it only holds
// while that plan, its cost and the targets stay the same.
const gapKey = (sum) => [sum.pence, state.spent, state.inputs.budget, state.inputs.protein, ...sum.days.map((d) => d.protein)].join();

function totals(sum) {
  const planned = sum.days.length > 0, avg = sum.days.reduce((t, d) => t + d.protein, 0) / sum.days.length, mean = (k) => Math.round(sum.days.reduce((t, d) => t + d[k], 0) / sum.days.length);
  const line = (name, value, of, bar = "", after = "") => `<div><div class="line"><dt>${name}</dt><dd>${value} ${of}</dd></div>${bar}${after}</div>`;
  return `<dl class="panel sum">${line("Estimated cost", `${sum.complete ? "" : "at least "}<b class="${sum.overBudget ? "over" : ""}">${pounds(sum.pence)}</b>`, `of ${pounds(state.inputs.budget)}`, meter(sum.pence, state.inputs.budget, sum.overBudget > 0), state.spent ? `<dd class="small">${pounds(state.spent)} already bought</dd>` : "")}${planned ? `${line("Average protein a day", `<b class="${avg < state.inputs.protein - 0.5 ? "over" : ""}">${Math.round(avg)}g</b>`, `of ${state.inputs.protein}g`, meter(avg, state.inputs.protein, avg < state.inputs.protein - 0.5))}${line("Average calories a day", `<b>${mean("kcal").toLocaleString("en-GB")}</b>`, state.inputs.calories ? `of ${state.inputs.calories.toLocaleString("en-GB")}` : "", state.inputs.calories ? meter(mean("kcal"), state.inputs.calories, mean("kcal") > state.inputs.calories) : "")}${line("Average fibre a day", `<b>${mean("fibre")}g</b>`, "")}` : ""}</dl>`;
}

// Pack ends to put in this dish, so nothing is left to go off.
const useUpNote = (ups, cook) => { const mine = (ups ?? []).filter((u) => u.cook === cook); return mine.length ? `<p class="small useup"><strong>Use it all:</strong> also put in the last ${mine.map((u) => `${qty(u.item, u.qty, u.unit)}${info(u.item).one ? "" : ` of ${esc(inText(u.item))}`}`).join(", ")}.</p>` : ""; };

const star = (r) => { const on = isFavourite(state.ratings, r.id); return `<button class="star" data-fav="${esc(r.id)}" aria-pressed="${on}" aria-label="Favourite: ${esc(r.title)}">${icon("star")}</button>`; };
const recipeBody = (r, portions = 0) => `<div class="full-recipe"><div class="acts"><button class="btn" data-rate="${r.id}" data-to="-1" aria-pressed="${isHidden(state.ratings, r.id)}">Don't suggest</button></div>${portions && portions !== r.servings ? `<p class="small"><strong>You need, for ${portions} ${portions === 1 ? "portion" : "portions"}:</strong> ${r.needs.filter((n) => n.qty).map((n) => `${esc(inText(n.item))} ${qty(n.item, Math.max(0.25, Math.round((n.qty * portions) / r.servings * (n.unit === "each" ? 4 : 1)) / (n.unit === "each" ? 4 : 1)), n.unit)}`).join(", ")}.</p>` : ""}<p class="small soft">The full recipe below serves ${r.servings}.</p><ul>${r.ingredients.map((i) => `<li>${esc(i)}</li>`).join("")}</ul><ol>${r.method.map((m) => `<li>${esc(m)}</li>`).join("")}</ol><p class="small soft">${credit(r)}.${r.needs.some((n) => /rice$/.test(n.item)) ? " Cook rice fresh each day, or cool it within an hour and eat it within 24 hours." : ""}</p></div>`;
// A main with nothing to fill you up, or no vegetables, says so.
const sideNote = (r) => { const no = lacks(r, catalogue); return no ? `<p class="small soft">${no === "carbs" ? "No carbs in this one. Add rice, potatoes or bread." : "No veg in this one. Add some on the side."}</p>` : ""; };
const hours = (m) => (m < 120 ? `${m} minutes` : `${Math.round(m / 60)} hours`);
const timeOf = (r) => (r.handsOn ? `${r.handsOn} minutes hands-on, then up to ${hours(r.minutes - r.handsOn)} on its own` : r.ready && !r.minutes ? "ready to eat" : r.minutes === null ? "time not given" : `${r.minutesApprox ? "about " : ""}${r.minutes} ${r.minutes === 1 ? "minute" : "minutes"}`);

// Meals that suit the user's foods and shop. Time and equipment are only shown.
let suited = { key: "" };
function suitable() {
  const { allergens, dislikes, shop } = state.inputs, key = JSON.stringify([allergens, dislikes, shop]);
  if (suited.key !== key || suited.from !== recipes) suited = { key, from: recipes, list: eligible(recipes, { allergens, dislikes, shop, maxMinutes: Infinity, equipment: Object.keys(KIT) }, items) };
  return suited.list;
}

// Days and meals a dish can go in: the plan's own days, or the days being set up.
function openings() {
  const n = state.inputs, planned = [...new Set(state.plan.map((s) => s.date))].filter((d) => d >= today());
  const days = planned.length ? planned : Array.from({ length: n.days }, (_, i) => addDays(n.start, i)).filter((d) => d >= today());
  return { days, meals: MEALS.filter((m) => n.meals[m]) };
}

function mealResults() {
  const all = findMeals(suitable(), state.ratings, browse), shown = all.slice(0, browse.shown), costs = prices(), priceOf = (item) => priceFor(costs, state.inputs.shop, item);
  const none = browse.only === "favourites" && !browse.find && !browse.meal && !Object.keys(state.ratings).some((id) => isFavourite(state.ratings, id) && recipe(id)) ? "No favourites yet. Tap the star on any meal to keep it here." : !all.length && findMeals(recipes, state.ratings, browse).length ? "Meals match, but your allergies, dislikes or shop leave them out. Change those in setup to see them." : "No meals match. Try another word or filter.";
  const { days, meals } = openings(), away = browse.only === "favourites" ? missingFavourites(recipes, state.ratings) : 0;
  return `<p class="soft small" role="status">${all.length} ${all.length === 1 ? "meal" : "meals"}${all.length > 1 ? ", most protein first" : ""}</p>
    ${shown.length ? '<div class="panel">' : ""}${shown.map((r) => `<details class="meal" data-id="meal-${esc(r.id)}"><summary><span class="what"><h3 class="dish">${esc(r.title)}</h3><span class="soft small">${brief(r)}</span><span class="soft small">${cap(timeOf(r))}, about ${pounds(portionCost(r, priceOf))} a portion</span></span>${icon("down")}</summary><div class="inside">${more(r)}${sideNote(r)}
      <div class="acts"><button class="btn" data-adding="${esc(r.id)}" aria-expanded="${browse.adding === r.id}">Add to plan</button>${star(r)}</div>
      ${browse.adding === r.id ? `<form data-form="place" data-id="${esc(r.id)}" class="grid cook"><label>Day<select name="date">${days.map((d) => `<option value="${d}">${day(d, { weekday: "short", day: "numeric", month: "short" })}</option>`).join("")}</select></label><label>Meal<select name="meal">${meals.map((m) => `<option value="${m}" ${m === (meals.find((x) => r.meals.includes(x)) ?? meals[0]) ? "selected" : ""}>${cap(m)}</option>`).join("")}</select></label><button class="btn">Add</button><button class="btn text" type="button" data-adding="${esc(r.id)}">Cancel</button></form>` : ""}${recipeBody(r)}</div></details>`).join("") || (away && !browse.find && !browse.meal && !Object.keys(state.ratings).some((id) => isFavourite(state.ratings, id) && recipe(id)) ? "" : `<p>${none}</p>`)}${shown.length ? "</div>" : ""}
    ${away ? `<p class="soft small">${away} ${away === 1 ? "favourite is" : "favourites are"} from recipes that aren't on this device. Add your book recipes in setup to see ${away === 1 ? "it" : "them"}.</p>` : ""}
    ${all.length > shown.length ? '<button class="btn wide" data-act="more">Show more</button>' : ""}`;
}

const plain = (t) => esc(t[0].toLowerCase() + t.slice(1));
// A meal in the plan: a row that opens.
function mealCard(s, ups) {
  const r = recipe(s.recipeId);
  if (!r) return `<p class="meal none">${cap(s.meal)}: no recipe</p>`;
  const batch = state.plan.filter((x) => x.recipeId && !x.leftover && x.cooked === s.cooked), first = s.leftover || s.cooked === s.id;
  const time = timeOf(r), work = menuFor(state.inputs, s.meal, s.date) === "packed lunch", made = day(state.plan.find((x) => x.id === s.cooked)?.date ?? s.date, { weekday: "long" });
  const ready = !s.leftover || state.pantry.some((b) => b.cooked === r.id && b.qty >= s.portions);
  const note = s.done ? "Already cooked, so replanning leaves it alone" : s.leftover && !ready ? "Eat this from your freezer batch, once you've cooked it" : s.frozen ? "From your freezer. Defrost it in the fridge overnight, eat within 24 hours and reheat until steaming hot" : s.leftover ? "Already cooked, from your pantry" : !first ? r.then ? `Made from the ${plain(r.title)} you cooked on ${made}. ${r.then.note}` : r.packed ? `Made on ${made}, keep it in the fridge` : work ? `Cooked on ${made}. Take it to work and reheat it until steaming hot` : `Cooked on ${made}, just reheat` : work && !r.packed ? `You're at work, so cook this the night before. ${cap(time)}` : r.packed ? `Make ${batch.length > 1 ? `${batch.reduce((t, x) => t + x.portions, 0)} portions, for ${batch.length} days, ` : "it "}that morning or the night before. ${cap(time)}` : batch.length > 1 ? `Cook ${batch.reduce((t, x) => t + x.portions, 0)} portions, for ${batch.length} meals. ${time[0].toUpperCase()}${time.slice(1)}` : time[0].toUpperCase() + time.slice(1);
  const early = !s.done && first && (s.frozen || work || r.packed); // has to be started before the meal, so it always shows
  const title = esc(first || !r.then ? r.title : r.then.title), tip = `<p class="small">${note}.${first && !s.leftover && !s.done && r.ahead ? ` ${r.ahead}.` : ""}${first && !s.done && r.then && batch.length > 1 ? ` The rest becomes a ${plain(r.then.title)}.` : ""}</p>`;
  return `<details class="meal" data-id="row-${s.id}"><summary><span class="what"><span class="soft small label">${cap(s.meal)}${s.portions > 1 ? `, ${s.portions} portions` : ""}${s.frozen ? icon("snowflake") : ""}${s.locked && !s.done ? icon("lock") : ""}</span><h3 class="dish">${title}</h3><span class="soft small">${brief(r, s.portions)}</span>${early ? tip.replace("<p", "<span").replace("</p>", "</span>") : ""}</span>${icon("down")}</summary><div class="inside">${more(r, s.portions)}${early ? "" : tip}${first && !s.leftover && !s.done ? useUpNote(ups, s.id) : ""}${sideNote(r)}
    <div class="acts even"><details data-id="${s.id}"><summary class="btn">${r.ready ? "Details" : "Recipe"}</summary>${recipeBody(r, s.leftover ? 0 : batch.reduce((t, x) => t + x.portions, 0))}</details>${s.done ? "" : `<button class="btn" data-swap="${s.id}" ${s.locked ? "disabled" : ""}>Swap</button><button class="btn" data-lock="${s.id}" aria-pressed="${s.locked}">${s.locked ? "Locked" : "Lock"}</button>`}${star(r)}</div></div></details>`;
}

// What will be left of each pack, and what to do with it.
function leftoverSection(rows, ups) {
  const inDish = new Set(ups.map((u) => u.item)), left = rows.filter((b) => !inDish.has(b.item)), from = shopDay(state.inputs, today());
  const group = (title, text, list, extra = () => "") => (list.length ? `<h3 class="aisle">${title}</h3><p class="soft small">${text}</p><ul class="rows">${list.map((b) => `<li><span>${esc(named(b.item))}${extra(b)}</span><span class="soft">${qty(b.item, b.leftover ?? b.qty, b.unit)}</span></li>`).join("")}</ul>` : "");
  const fresh = left.filter((b) => info(b.item).life !== null), worth = fresh.reduce((t, b) => t + (b.leftover / b.pack) * (b.pence / b.packs), 0);
  const until = (b) => `<br><span class="small soft">Keeps until about ${day(addDays(from, info(b.item).life))}</span>`;
  if (!left.length && !ups.length) return "";
  return `<section class="block"><h2>What's left over</h2>${worth >= 1 ? `<p>About ${pounds(Math.round(worth))} of fresh food will be left at the end.</p>` : "<p>All the fresh food gets used.</p>"}
    ${group("Goes in your meals", "Pack ends too small to keep. The plan tells you which dish to put them in.", ups)}
    ${group("Freeze what's left", "Freeze it before the date, then tap Freeze next to it in your pantry.", fresh.filter((b) => info(b.item).freezes), until)}
    ${group("Eat this soon", "It doesn't freeze well. Your next plan will try to use it first.", fresh.filter((b) => !info(b.item).freezes), until)}
    ${group("Keeps in the cupboard", "Your next plan can use these.", left.filter((b) => info(b.item).life === null))}</section>`;
}

// Big batches still to cook: on the plan screen, with amounts for the whole batch.
function batchCards(pence, ups = current().ups) {
  const { inputs, plan } = state;
  const cards = inputs.batches.map((b) => {
    const r = recipe(b.recipeId), used = plan.filter((s) => s.frozen && !s.done && s.recipeId === r.id).reduce((t, s) => t + s.portions, 0), times = Math.round((b.portions / r.servings) * 100) / 100;
    const needs = batchNeeds([b], recipes, today()).filter((n) => !n.vagueUnit);
    return `<article class="meal task"><span class="soft small label">Batch of ${b.portions} portions</span><h3 class="dish">${esc(r.title)}</h3><span class="soft small">${facts(r)}</span><p class="small">Cook on ${day(shopDay(inputs, today()), { weekday: "long" })}.${used ? ` This plan eats ${used}, so ${Math.max(0, b.portions - used)} stay in the freezer.` : ""}${pence && inputs.batches.length === 1 ? ` Adds ${pounds(pence)} to this shop.` : ""}</p>
    ${isSafe(r, inputs, items) ? "" : '<p class="over small"><strong>This contains something you\'ve left out. Remove it.</strong></p>'}${useUpNote(ups, b.id)}
    <button class="btn wide" data-batchdone="${b.id}">Cooked and frozen</button><div class="acts even"><details data-id="${b.id}"><summary class="btn">Recipe</summary><div class="full-recipe"><p class="small"><strong>Amounts for ${b.portions} portions</strong></p><ul>${needs.map((n) => `<li>${esc(named(n.item))}: ${qty(n.item, n.qty, n.unit)}</li>`).join("")}</ul>
    <p class="small"><strong>The recipe as written serves ${r.servings}.</strong> ${times === 1 ? "That's your batch, so use the amounts below." : `Make ${times} times the amounts below.`} ${r.handsOn ? "It fits a 5 to 6 litre pot." : "A big batch takes longer and may need two pans."}</p><ul>${r.ingredients.map((i) => `<li>${esc(i)}</li>`).join("")}</ul><ol>${r.method.map((m) => `<li>${esc(m)}</li>`).join("")}</ol>
    <p class="small soft">${/^(own|slow)-/.test(r.id) ? "Label it with the date." : "Cool it quickly in shallow tubs, freeze it within 2 hours of cooking and label it with the date."} It's best within 3 months.</p>
    <p class="small soft">${credit(r)}. Allergen tags are unverified, so check the ingredients.</p></div></details><button class="btn" data-unbatch="${b.id}">Remove</button></div></article>`;
  }).join("");
  return cards && `<section class="bulk block"><h2>To cook for the freezer</h2><div class="panel">${cards}</div></section>`;
}

// Freezer dishes in order, worked out in the background. null until they are ready.
let lastDishes = { key: "" };
function dishesFor() {
  const n = state.inputs, key = JSON.stringify([n, state.pantry, state.userPrices, state.ratings, state.batchSize, own.length, today()]);
  if (key !== lastDishes.key) {
    const old = lastDishes.rows;
    lastDishes = { key, rows: null, old };
    think("dishes", structuredClone(n), { ratings: state.ratings, wanted: state.batchSize, pantry: state.pantry, prices: prices(), date: shopDay(n, today()) }).then((rows) => {
      if (lastDishes.key !== key) return;
      lastDishes = { key, rows: rows.map((d) => ({ ...d, r: recipe(d.id) })).filter((d) => d.r) };
      if (picking && state.view === "setup") refresh();
    }, (err) => toast(err.message));
  }
  return lastDishes.rows ?? lastDishes.old ?? null;
}

const freezerRoom = () => state.inputs.freezer - state.pantry.filter((b) => b.cooked && b.frozen).reduce((t, b) => t + b.qty, 0) - state.inputs.batches.reduce((t, b) => t + b.portions, 0);
// Two dishes to cook in one go, with what the session makes, costs and takes.
function prepCard(dishes, space) {
  const cancel = '<button class="btn text" data-pick="">Cancel</button>';
  if (!dishes) return `<p class="soft">Finding two dishes that finish their packs</p><div class="acts">${cancel}</div>`;
  const pair = prepPair(dishes, recipes, { space, turn });
  if (!pair.length) return `<p>${dishes.length && space < 6 ? `There's room for ${Math.max(0, space)} more portions, and a session makes 6 or more. Raise your freezer space under Time and equipment.` : "No big batch fits your foods and equipment. Try Choose a dish."}</p><div class="acts">${cancel}</div>`;
  const meals = pair.reduce((t, d) => t + d.portions, 0), cost = pair.reduce((t, d) => t + d.each * d.portions, 0), minutes = pair.reduce((t, d) => t + handsOn(d.r), 0), slow = pair.filter((d) => d.r.handsOn);
  return `<p><strong>${meals} meals for about ${minutes} minutes of cooking${pair.length > 1 ? ", less if you overlap them" : ""}.</strong>${slow.length ? ` ${slow.length > 1 ? "Both pots" : "The slow pot"} then ${slow.length > 1 ? "look" : "looks"} after ${slow.length > 1 ? "themselves" : "itself"} for a few hours${slow.length > 1 ? ": use the slow cooker for one and the Dutch oven for the other" : ""}.` : ""} Costs about ${pounds(Math.round(cost))}, or ${pounds(Math.round(cost / meals))} a meal.</p>
    <ul class="rows dishes">${pair.map(({ r, portions }) => `<li><span><b>${esc(r.title)}</b><br><span class="small"><strong>${Math.round(r.protein)}g protein</strong>${estimated(r)}, ${portions} portions, ${timeOf(r)}</span></span></li>`).join("")}</ul>
    <div class="acts"><button class="btn" data-act="addprep">Add ${pair.length > 1 ? "both" : "it"}</button><button class="btn text" data-act="otherprep">Show me others</button>${cancel}</div>`;
}

// Setup: choose a dish to cook in bulk.
function freezerSection(stepper) {
  const n = state.inputs, frozen = state.pantry.filter((b) => b.cooked && b.frozen).reduce((t, b) => t + b.qty, 0), coming = n.batches.reduce((t, b) => t + b.portions, 0);
  const full = frozen + coming + (picking && picking !== "prep" ? state.batchSize : 0) > n.freezer;
  let dishes = [];
  const ready = picking && dishesFor();
  if (ready) dishes = ready;
  const group = (r) => ({ wrap: "Burritos", noodle: "Noodles and soup", rice: "Rice boxes", pot: "Chilli, curry, stew" })[kindOf(r)] ?? "Other";
  const groups = ["Burritos", "Noodles and soup", "Rice boxes", "Chilli, curry, stew", "Other"].filter((g) => dishes.some(({ r }) => group(r) === g));
  if (kind && groups.includes(kind)) dishes = dishes.filter(({ r }) => group(r) === kind);
  const shown = picking === "all" ? dishes : dishes.slice(0, 8);
  return `<section class="block"><h2>Cook for the freezer</h2><div class="panel freezer"><p>Make a big batch in one go and freeze it in portions. Your plans then use it up over the coming weeks.</p>
    ${n.batches.length ? `<ul class="rows">${n.batches.map((b) => `<li><span>${esc(recipe(b.recipeId).title)}<br><span class="small soft">${b.portions} portions to cook</span></span><button class="btn text" data-unbatch="${b.id}">Remove</button></li>`).join("")}</ul>` : ""}
    ${frozen ? `<p>${frozen} cooked ${frozen === 1 ? "meal" : "meals"} in your freezer.</p>` : ""}
    ${frozen + coming ? stepper("Freezer meals to eat in this plan", "freezerMeals", freezerMeals(n), 0, 40) : ""}
    ${picking === "prep" ? prepCard(ready, freezerRoom()) : picking ? `${stepper("About how many portions", "batchSize", state.batchSize, 2, 30)}<p class="soft small">Each dish is sized to finish its packs, so it can be a few portions either way.</p><div class="kinds">${["", ...groups].map((g) => `<button class="chip" data-kind="${g}" aria-pressed="${kind === g}">${g || "All"}</button>`).join("")}</div><ul class="rows dishes">${shown.map(({ r, each, portions, left }) => `<li><span><b>${esc(r.title)}</b><br><span class="small"><strong>${Math.round(r.protein)}g protein</strong>${estimated(r)}, ${portions} portions, about ${pounds(Math.round(each))} each. ${left < 50 ? "No fresh food left over" : `${pounds(Math.round(left))} of fresh food left over`}</span></span><button class="btn" data-addbatch="${esc(r.id)}" data-portions="${portions}" aria-label="Add ${portions} portions of ${esc(r.title)}">Add</button></li>`).join("") || `<li>${ready ? "No dish that freezes fits your foods and equipment." : "Sizing dishes to finish their packs"}</li>`}</ul>
      <div class="acts">${dishes.length > shown.length ? `<button class="btn" data-pick="all">Show all ${dishes.length}</button>` : ""}<button class="btn text" data-pick="">Cancel</button></div>` : `<div class="acts"><button class="btn" data-pick="prep">Plan a prep session</button><button class="btn text" data-pick="some">${n.batches.length ? "Add another dish" : "Choose a dish"}</button></div>`}
    ${full ? `<p class="over small">That's more than your freezer space of ${n.freezer} portions. Raise it under Time and equipment if you have the room.</p>` : ""}</div></section>`;
}

const packs = (b) => (b.pack === 1 && b.unit === "each" ? qty(b.item, b.packs, "each") : `${b.packs} × ${amount(b.pack, b.unit, info(b.item).one)}`);

// What is left to buy, in aisle order, for sending elsewhere.
function toSend() {
  const { list } = current(), left = list.buy.filter((b) => !state.ticked.includes(b.item));
  const aisles = [...new Set(items.map((i) => i.aisle))].map((a) => [a, left.filter((b) => info(b.item)?.aisle === a).map((b) => [named(b.item), `${packs(b)}${b.freeze ? ", freeze some at home" : ""}`])]);
  const check = list.check.filter((c) => !state.ticked.includes(`check:${c.item}`)).map((c) => [named(c.item), "no exact amount"]);
  return { shop: SHOPS[state.inputs.shop], aisles: [...aisles, ["Check you have", check]].filter(([, r]) => r.length) };
}

// A list opened from a link or QR code, kept apart from this device's own plan.
function sentList() {
  const s = state.sent;
  return s ? `<section class="sent"><div class="top"><h1>${esc(s.shop)} list sent to you</h1></div>${s.aisles.map(([a, rows], i) => `<h3 class="aisle">${esc(a)}</h3><ul class="shelf">${rows.map(([name, detail], k) => `<li class="${s.ticked.includes(`${i}.${k}`) ? "done" : ""}"><div class="line"><label><input type="checkbox" data-sent="${i}.${k}" ${s.ticked.includes(`${i}.${k}`) ? "checked" : ""}><span><b>${esc(name)}</b><span class="small soft">${esc(detail)}</span></span></label></div></li>`).join("")}</ul>`).join("")}<button class="btn wide" data-act="unsend">Remove this list</button></section>` : "";
}

async function showCode() {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  const grid = qr(await listLink(toSend(), location.href)), n = grid.length + 8;
  const path = grid.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join("");
  code = `<figure class="code"><svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code for this list"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path d="${path}"/></svg><figcaption>${local ? "This won't open on your phone yet: the app is only running on this computer." : "Scan it with your phone's camera to open this list there."}</figcaption></figure>`;
}

function saveBackup() {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([makeBackup(state, own, today())], { type: "application/json" })), download: `meal-planner-backup-${today()}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  state.backedUp = today();
  render();
  toast("Backup saved to your downloads");
}

async function restore(file) {
  try {
    const b = readBackup(await file.text());
    if (!confirm(`Replace everything on this device with the backup${b.date ? ` from ${day(b.date)}` : ""}? This can't be undone.`)) return render();
    const before = localStorage.getItem(OWN);
    try { localStorage.setItem(OWN, JSON.stringify(b.own)); localStorage.setItem(KEY, JSON.stringify(b.state)); }
    catch { before === null ? localStorage.removeItem(OWN) : localStorage.setItem(OWN, before); throw new Error("Not enough storage on this device, so nothing was changed"); }
    own = withNutrition(b.own, items);
    recipes = [...open, ...own];
    state = load(b.state);
    render(true);
    toast("Backup restored");
  } catch (err) { toast(err.message); }
}

function ticketRow(b) {
  const i = info(b.item), on = state.ticked.includes(b.item);
  return `<li class="${on ? "done" : ""}"><div class="line"><label><input type="checkbox" data-tick="${esc(b.item)}" ${on ? "checked" : ""}><span><b>${esc(named(b.item))}</b><span class="small soft">${packs(b)}, need ${b.vague ?? qty(b.item, b.shortfall, b.unit)}</span>${b.freeze ? `<span class="small freeze">Freeze ${b.vague ? "it" : qty(b.item, b.freeze, b.unit)} when you get home</span>` : ""}${b.spoils ? '<span class="small over">Won\'t last until you need it: buy it nearer the day</span>' : ""}</span></label>
    <button class="ticket ${b.source === "user" ? "mine" : ""}" data-price="${esc(b.item)}" aria-expanded="${editing === b.item}" aria-label="${esc(named(b.item))}, ${pounds(b.pence)}, ${b.source === "user" ? "your price" : "estimate"}. Change price"><strong>${pounds(b.pence)}</strong><span class="small">${b.source === "user" ? "your price" : "estimate"}</span></button></div>
    ${editing === b.item ? `<form class="price" data-form="price" data-item="${esc(b.item)}"><label>Price per pack (£)<input name="pence" inputmode="decimal" value="${(b.pence / b.packs / 100).toFixed(2)}" required></label><label>Pack size (${b.unit === "each" ? "items" : b.unit})<input name="pack" inputmode="decimal" value="${b.pack}" required></label><button class="btn">Save price</button><button class="btn text" type="button" data-price="${esc(b.item)}">Cancel</button></form>` : ""}</li>`;
}

function toast(text, undo = false) {
  clearTimeout(toastTimer);
  const box = document.getElementById("toast");
  box.textContent = text;
  if (undo) box.insertAdjacentHTML("beforeend", ' <button class="btn text" data-act="undo">Undo</button>');
  toastTimer = setTimeout(() => (box.textContent = ""), undo ? 9000 : 3500);
}
const remember = () => { const { plan, pantry, spent, bought, ticked, inputs, planned } = state; state.undo = structuredClone({ plan, pantry, spent, bought, ticked, inputs, planned }); };

const view = document.getElementById("view");
// For work that finishes in the background: never wipes out what is being typed.
function refresh() {
  if (document.body.classList.contains("busy")) return; // the plan on its way will draw the screen
  if (view.contains(document.activeElement) && document.activeElement.matches("input:not([type=checkbox], [type=radio]), select")) due = true;
  else render();
}
view.addEventListener("focusout", (e) => { if (due && !e.relatedTarget?.closest?.("form")) setTimeout(() => due && render()); });

function render(top = false) {
  due = false;
  if (state.view === "list") state.listAt = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { toast("This device is out of storage, so changes won't be saved"); }
  const open = [...view.querySelectorAll("details[open]")].map((d) => d.dataset.id);
  const attrs = ["data-lock", "data-swap", "data-tick", "data-price", "data-in", "data-staple", "data-meal", "data-useby", "data-sent", "data-kind", "data-much", "data-fav", "data-adding"];
  const a = document.activeElement, at = attrs.find((x) => a?.hasAttribute?.(x));
  let back = at && `[${at}="${CSS.escape(a.getAttribute(at))}"]`;
  if (a?.dataset?.step) back = `[data-step="${a.dataset.step}"][data-by="${a.dataset.by}"]`;
  if (a?.dataset?.rate) back = `[data-rate="${a.dataset.rate}"][data-to="${a.dataset.to}"]`;
  if (a?.dataset?.set) back = `[data-set="${a.dataset.set}"][value="${a.value}"]`;
  if (state.view !== "list") code = null;
  view.innerHTML = views[state.view]();
  view.querySelectorAll("details:not(.fold)").forEach((d) => (d.open = open.includes(d.dataset.id)));
  document.querySelectorAll("nav [data-go]").forEach((b) => (b.dataset.go === state.view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (top) { scrollTo(0, 0); view.focus({ preventScroll: true }); } else if (back) view.querySelector(back)?.focus({ preventScroll: true });
}

async function replan() {
  if (!MEALS.some((m) => state.inputs.meals[m])) return toast("Turn on at least one meal on Plan");
  if (document.body.classList.contains("busy")) return;
  const now = settled(), start = firstDay(now), eaten = now.pantry !== state.pantry;
  remember();
  Object.assign(state, { ...(inUse(now) && { plan: now.plan, pantry: now.pantry }), inputs: { ...state.inputs, start } });
  const { plan } = state, inputs = structuredClone(state.inputs);
  document.body.classList.add("busy");
  view.inert = true;
  view.innerHTML = PLANNING;
  scrollTo(0, 0);
  if (state.planned?.start !== start) state.spent = 0;
  if (plan.length) state.seed += 1;
  // What is already bought has used up part of the budget.
  const left = { ...inputs, budget: Math.max(0, inputs.budget - state.spent) }, more = { ...extras(), previous: plan, seed: state.seed };
  try { state.plan = await think("plan", left, more); } catch (err) { Object.assign(state, state.undo, { undo: null }); render(); return toast(err.message); } finally { document.body.classList.remove("busy"); view.inert = false; }
  Object.assign(state, { planned: inputs, closeGap: null, ticked: [], view: "plan" });
  planning = false;
  const { sum } = current(), made = state.plan, job = ++gapJob;
  checking = !sum.unfilled && sum.days.some((d) => d.gap && d.date >= today());
  show();
  if (eaten) toast("Food from the days gone by is taken out of your pantry", true);
  if (!checking) return;
  const met = await think("meet", left, more).catch(() => null);
  if (job !== gapJob) return; // planned again since
  checking = false;
  if (state.plan === made) {
    // It fits the budget after all, so use that plan.
    if (met && met.pence <= left.budget) state.plan = met.plan;
    state.closeGap = { cost: met ? met.pence + state.spent : null, key: gapKey(current().sum) };
  }
  refresh();
}

// Changes screen with a short fade where the browser can.
function show() {
  const go = () => render(true);
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(go);
  else go();
}

// Recipes from the user's own books: read from a file, kept on this device only.
async function importOwn(file) {
  try {
    const list = JSON.parse(await file.text()), known = new Set(items.map((i) => i.item));
    const ok = Array.isArray(list) && list.length && list.every((r) => r.id && r.title && r.servings > 0 && r.protein >= 0 && Array.isArray(r.meals) && Array.isArray(r.equipment) && Array.isArray(r.method) && Array.isArray(r.ingredients) && r.needs?.every((n) => known.has(n.item)));
    if (!ok) throw new Error();
    try { localStorage.setItem(OWN, JSON.stringify(list)); } catch { return toast("Not enough storage on this device for those recipes"); }
    own = withNutrition(list, items);
    recipes = [...open, ...own];
    state = load(state);
    render();
    toast(`${own.length} recipes added. Replan to use them.`);
  } catch { toast("That file isn't a recipe file this app can read"); }
}

document.addEventListener("click", (e) => {
  e.target.closest("summary")?.parentElement.classList.add("moved"); // slides open when tapped, not each time the screen is drawn
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.go) { state.view = d.go; editing = null; return show(); }
  if (d.usual) { for (const i of places.get(d.usual)) if (i.staple && !held(i)) state.pantry = stock(i); return render(); }
  if (d.act === "replan") return replan();
  if (d.act === "settings") { planning = !planning; render(); return planning && view.querySelector("[data-meal]").focus({ preventScroll: true }); }
  if (d.act === "install") { installer?.prompt(); installer = null; return render(); }
  if (d.act === "backup") return saveBackup();
  if (d.act === "share") return navigator.share({ title: "Shopping list", text: listText(toSend()) }).catch((err) => { if (err.name !== "AbortError") toast("Sharing didn't work. Try Copy list."); });
  if (d.act === "copy") return navigator.clipboard.writeText(listText(toSend())).then(() => toast("List copied"), () => toast("This browser wouldn't let me copy the list"));
  if (d.act === "qr") { if (code) { code = null; return render(); } return showCode().then(() => render(), (err) => toast(err.message)); }
  if (d.act === "unsend") { state.sent = null; return render(true); }
  if (d.step === "batchSize") { state.batchSize += Number(d.by); return render(); }
  if (d.step === "freezerMeals") { state.inputs.freezerMeals = freezerMeals(state.inputs) + Number(d.by); return render(); }
  if (d.freeze) { state.pantry = state.pantry.map((b, i) => { if (i !== Number(d.freeze)) return b; const { useBy, typical, ...rest } = b; return { ...rest, frozen: true }; }); render(); return toast("Moved to the freezer"); }
  if (d.act === "otherprep") {
    const ids = () => prepPair(dishesFor() ?? [], recipes, { space: freezerRoom(), turn }).map((x) => x.id).join(), now = ids();
    turn += 1;
    return ids() === now ? toast("That's the only session that fits your foods and freezer space") : render();
  }
  if (d.act === "addprep") {
    const n = state.inputs, pair = prepPair(dishesFor() ?? [], recipes, { space: freezerRoom(), turn }), meals = pair.reduce((t, x) => t + x.portions, 0);
    n.batches = [...n.batches, ...pair.map((x, i) => ({ id: `batch-${Date.now()}-${i}`, recipeId: x.id, portions: x.portions }))];
    picking = null;
    render();
    return toast(`${meals} freezer meals added. ${state.plan.length ? "Replan" : "Plan your meals"} to use them.`);
  }
  if ("pick" in d) { picking = d.pick || null; kind = picking === "all" ? kind : ""; return render(); }
  if ("kind" in d) { kind = d.kind; picking = "some"; return render(); }
  if (d.day) return document.getElementById(`day-${d.day}`).scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  if (d.addbatch) {
    state.inputs.batches = [...state.inputs.batches, { id: `batch-${Date.now()}`, recipeId: d.addbatch, portions: Number(d.portions) }];
    picking = null;
    render();
    return toast(`${d.portions} portions added. ${state.plan.length ? "Replan" : "Plan your meals"} to use them.`);
  }
  if (d.unbatch) { state.inputs.batches = state.inputs.batches.filter((b) => b.id !== d.unbatch); return render(); }
  if (d.batchdone) {
    remember();
    const b = state.inputs.batches.find((x) => x.id === d.batchdone), r = cookedBatch(b, recipes, state.pantry, { today: today(), extras: current().ups.filter((u) => u.cook === b.id) }), without = (n) => n && { ...n, batches: (n.batches ?? []).filter((x) => x.id !== b.id) };
    Object.assign(state, { pantry: r.pantry, inputs: without(state.inputs), planned: without(state.planned) }); // done, so the plan still stands
    render();
    return toast(`${b.portions} portions added to your freezer.${r.missing.length ? ` The pantry was short of ${r.missing.slice(0, 3).map((m) => inText(m.item)).join(", ")}${r.missing.length > 3 ? ` and ${r.missing.length - 3} more` : ""}.` : ""}`, true);
  }
  if (d.step) { const n = state.inputs, by = Number(d.by); d.step === "freezer" ? (n.freezer += by) : (n.meals = { ...n.meals, [d.step]: n.meals[d.step] + by }); return render(); }
  if (d.lock) { // a batch is cooked once, so it locks as one
    const one = state.plan.find((s) => s.id === d.lock);
    state.plan = state.plan.map((s) => (s === one || (!one.leftover && !s.leftover && s.cooked === one.cooked) ? { ...s, locked: !one.locked } : s));
    return render();
  }
  if (d.act === "undo") { Object.assign(state, state.undo, { undo: null }); render(); return toast("Undone"); }
  if (d.act === "bought") {
    const { list } = current(), rows = list.buy.filter((b) => state.ticked.includes(b.item)), cost = rows.reduce((t, b) => t + (b.pence ?? 0), 0);
    remember();
    state.pantry = bought(rows, state.pantry, items, today());
    state.spent += cost;
    state.bought = (state.bought ?? 0) + cost;
    state.ticked = state.ticked.filter((t) => !rows.some((b) => b.item === t));
    render(true);
    return toast(`${rows.length} ${rows.length === 1 ? "item" : "items"} added to your pantry`, true);
  }
  if (d.swap) {
    const r = swapMeal(state.plan, d.swap, recipes, { ...state.inputs, budget: Math.max(0, state.inputs.budget - state.spent) }, items, extras());
    if (!r.changed) return toast("No other recipe fits this meal");
    state.plan = r.plan;
    render();
    view.querySelector(`[data-swap="${CSS.escape(d.swap)}"]`)?.closest(".meal").classList.add("fresh");
    return toast(`Swapped to ${recipe(r.plan.find((s) => s.id === d.swap).recipeId).title}`);
  }
  if (d.fav) { state.ratings = rate(state.ratings, d.fav, 1); render(); return toast(isFavourite(state.ratings, d.fav) ? "Added to favourites" : "Removed from favourites"); }
  if (d.rate) { state.ratings = rate(state.ratings, d.rate, Number(d.to)); render(); return toast(isHidden(state.ratings, d.rate) ? "It won't be suggested again. Find it in Meals under Not suggested." : "It can be suggested again"); }
  if (d.show) { browse[d.show] = browse[d.show] === d.value ? "" : d.value; browse.shown = 20; render(); return view.querySelector(`[data-show="${d.show}"][data-value="${d.value}"]`)?.focus(); }
  if (d.act === "more") { browse.shown += 20; return render(); }
  if (d.adding) {
    const { days, meals } = openings();
    if (!days.length || !meals.length) return toast(meals.length ? "Choose a first day from today on, on Plan" : "Turn on at least one meal on Plan");
    browse.adding = browse.adding === d.adding ? null : d.adding;
    render();
    return browse.adding && view.querySelector("[data-form=place] select")?.focus();
  }
  if (d.price) { editing = editing === d.price ? null : d.price; render(); return editing && view.querySelector("[data-form=price] input")?.focus(); }
  if (d.drop) { state.pantry = state.pantry.filter((_, i) => i !== Number(d.drop)); return render(); }
  if (d.unshop) { state.shops = state.shops.filter((_, i) => i !== Number(d.unshop)); return render(); }
});

document.addEventListener("change", (e) => {
  const t = e.target, d = t.dataset, n = state.inputs;
  if ("restore" in d) return t.files[0] && restore(t.files[0]);
  if (d.sent) { const s = state.sent; state.sent = { ...s, ticked: t.checked ? [...s.ticked, d.sent] : s.ticked.filter((x) => x !== d.sent) }; return render(); }
  if ("import" in d) return t.files[0] && importOwn(t.files[0]);
  if (d.useby) { state.pantry = state.pantry.map((b, i) => { if (i !== Number(d.useby) || !t.value) return b; const { typical, ...rest } = b; return { ...rest, useBy: t.value }; }); return render(); }
  if (d.tick) { code = null; state.ticked = t.checked ? [...state.ticked, d.tick] : state.ticked.filter((x) => x !== d.tick); return render(); }
  if (d.set) { n[d.set] = t.checked ? [...n[d.set], t.value] : n[d.set].filter((x) => x !== t.value); return render(); }
  if (d.meal) { planning = true; n.meals = { ...n.meals, [d.meal]: t.checked ? Math.max(1, ...Object.values(n.meals)) : 0 }; return render(); }
  if (d.staple) {
    const i = info(d.staple);
    state.pantry = t.checked ? stock(i) : state.pantry.filter((b) => b.item !== i.item || b.cooked);
    return render();
  }
  if (d.much) {
    const q = Number(t.value);
    if (!(q > 0 && q < 100000)) toast("Enter an amount above 0, or tap Remove");
    else state.pantry = state.pantry.map((b, i) => (i === Number(d.much) ? { ...b, qty: q } : b));
    return render();
  }
  if (!d.in) return;
  if (state.view === "plan") planning = true; // stay open while settings are being changed
  const money = (v) => { const p = pence(v); if (!Number.isFinite(p)) toast("Enter an amount such as 35 or 35.50"); return p; };
  const whole = (v, min, max, what) => { const x = v.trim() ? Number(v) : NaN; if (Number.isInteger(x) && x >= min && x <= max) return x; toast(`${what} must be a whole number from ${min} to ${max}`); return null; };
  if (d.in === "startingWeekly") { const p = t.value.trim() ? money(t.value) : null; if (!Number.isNaN(p)) state.startingWeekly = p; }
  else if (d.in === "budget") { const p = money(t.value); if (!Number.isNaN(p)) n.budget = p; }
  else if (d.in === "protein") n.protein = whole(t.value, 0, 400, "Protein") ?? n.protein;
  else if (d.in === "calories") n.calories = t.value.trim() ? whole(t.value.replace(/,/g, ""), 1000, 6000, "Calories") ?? n.calories : null;
  else if (d.in === "maxMinutes") n.maxMinutes = whole(t.value, 1, 600, "Cooking time") ?? n.maxMinutes;
  else if (d.in === "batch" || d.in === "simple" || d.in === "work") n[d.in] = t.checked;
  else if (d.in === "dislikes") n.dislikes = t.value.split(",").map(itemKey).filter(Boolean);
  else if (d.in === "days") n.days = Number(t.value);
  else if (d.in === "start") n.start = t.value || n.start;
  else n[d.in] = t.value;
  render();
});

document.addEventListener("input", (e) => {
  if ("findmeal" in e.target.dataset) {
    Object.assign(browse, { find: e.target.value, shown: 20, adding: null });
    document.getElementById("results").innerHTML = mealResults();
    return;
  }
  if (!("find" in e.target.dataset)) return;
  finding = e.target.value;
  document.getElementById("found").innerHTML = found();
});
document.addEventListener("toggle", (e) => {
  const id = e.target.dataset?.fold;
  if (!id) return;
  if (!e.target.open) return void folds.delete(id);
  folds.add(id);
  const box = e.target.querySelector(".body");
  if (!box.innerHTML) box.innerHTML = inside.get(id)();
}, true);

document.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target, v = Object.fromEntries(new FormData(f));
  try {
    if (f.dataset.form === "place") {
      const r = recipe(f.dataset.id), old = state.plan.find((s) => s.id === `${v.date}-${v.meal}`), plan = placeMeal(state.plan, r, { date: v.date, meal: v.meal, portions: state.inputs.meals[v.meal] });
      if (!plan) throw new Error("That meal has already been eaten. Choose another.");
      remember();
      state.plan = plan;
      browse.adding = null;
      render();
      return toast(`Added to ${day(v.date, { weekday: "long" })} ${v.meal}${old?.recipeId && old.recipeId !== r.id ? `, replacing ${recipe(old.recipeId).title}` : ""}.${plan.length === 1 ? " Plan meals to fill the rest." : ""}`, true);
    } else if (f.dataset.form === "till") {
      state.shops = addShop(state.shops, { date: v.date, shop: state.inputs.shop, estimate: estimate(), till: pence(v.till) });
      state.bought = null;
      toast("Shop saved");
    } else if (f.dataset.form === "price") {
      const unit = info(f.dataset.item).unit;
      if (!Number.isFinite(pence(v.pence))) throw new Error("Enter a price such as 1.20");
      state.userPrices = setUserPrice(state.userPrices, { shop: state.inputs.shop, item: f.dataset.item, pack: Number(v.pack), unit, pence: pence(v.pence), date: today() });
      editing = null;
      toast("Price saved");
    } else if (f.dataset.form === "pantry") {
      const known = resolveItem(v.item, items), family = { kg: "g", l: "ml" }[v.unit] ?? v.unit;
      if (known && known.unit !== family) throw new Error(`Enter ${known.item} in ${known.unit === "each" ? "items, not by weight" : known.unit === "g" ? "g or kg" : "ml or litres"}`);
      const held = state.pantry.find((b) => b.item === (known?.item ?? itemKey(v.item)));
      if (held?.plenty) throw new Error(`${named(held.item)} is already ticked as plenty`);
      state.pantry = addItem(state.pantry, { item: known?.item ?? v.item, qty: Number(v.qty), unit: v.unit, useBy: v.useBy || undefined });
      toast(known ? "Added to pantry" : "Added. No current recipe uses this name.");
    }
    render();
  } catch (err) { toast(err.message); }
});

async function openSent() {
  const sent = await readListLink(location.hash);
  if (!location.hash.startsWith("#list=")) return;
  history.replaceState(null, "", location.pathname + location.search);
  if (!sent) return toast("That list link is incomplete");
  Object.assign(state, { sent: { ...sent, ticked: [] }, view: "list" });
  render(true);
}

render();
openSent();
(window.requestIdleCallback ?? setTimeout)(startWorker);
addEventListener("hashchange", openSent);
wide.addEventListener("change", refresh);
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installer = e; if (state.view === "setup") refresh(); });
navigator.storage?.persist?.(); // ask the browser not to clear the user's data
// Not on localhost, where a saved copy would hide changes being worked on.
if (location.hostname !== "localhost") navigator.serviceWorker?.register("sw.js");

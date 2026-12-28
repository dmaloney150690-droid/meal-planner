import { addItem } from "./pantry.js";
import { bought, cooked } from "./kitchen.js";
import { amount, estimatesFor, resolveItem } from "./catalog.js";
import { setUserPrice } from "./prices.js";
import { MEALS, addDays, buildPlan, costToMeetProtein, planNeeds, staleReasons, summarise, swapMeal } from "./plan.js";
import { shoppingList } from "./shopping.js";
import { addShop, weeklySpend } from "./spend.js";
import { itemKey } from "./units.js";
import { listLink, listText, readListLink } from "./share.js";
import { makeBackup, readBackup } from "./backup.js";
import { qr } from "./qr.js";

const SHOPS = { tesco: "Tesco", asda: "Asda", sainsburys: "Sainsbury's", aldi: "Aldi", lidl: "Lidl", morrisons: "Morrisons" };
const ALLERGENS = ["celery", "gluten", "crustaceans", "egg", "fish", "lupin", "milk", "molluscs", "mustard", "nuts", "peanuts", "sesame", "soya", "sulphites"];
const KIT = { hob: "Hob", oven: "Oven", airfryer: "Air fryer", microwave: "Microwave", slowcooker: "Slow cooker", blender: "Blender" };
const CHANGED = { days: "days", start: "start date", meals: "meals", allergens: "allergies", dislikes: "dislikes", equipment: "equipment", maxMinutes: "cooking time", batch: "batch cooking", freezer: "freezer space" };
const KEY = "meal-planner", OWN = "meal-planner-own-recipes";

const [open, catalog] = await Promise.all(["data/recipes.json", "data/items.json"].map((f) => fetch(f).then((r) => r.json())));
const items = catalog.items;
const stored = (key) => { try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return null; } };
let own = stored(OWN) ?? [];
let recipes = [...open, ...own];
const today = () => new Date().toLocaleDateString("en-CA");

const fresh = () => ({
  view: "setup",
  inputs: { shop: "tesco", days: 5, start: today(), budget: 3000, protein: 100, batch: true, freezer: 8, maxMinutes: 45, meals: { breakfast: 0, lunch: 1, dinner: 1, snack: 0 }, allergens: [], dislikes: [], equipment: ["hob", "oven", "microwave"] },
  pantry: [], userPrices: [], plan: [], planned: null, ratings: {}, ticked: [], shops: [], startingWeekly: null,
  seed: 1, spent: 0, bought: null, closeGap: null, undo: null, sent: null, backedUp: null,
});
function load(saved) {
  const s = { ...fresh(), ...saved, inputs: { ...fresh().inputs, ...saved.inputs } };
  s.plan = s.plan.map((x) => ({ cooked: x.id, ...x, recipeId: recipes.some((r) => r.id === x.recipeId) ? x.recipeId : null }));
  if (addDays(s.inputs.start, s.inputs.days - 1) < today()) s.inputs.start = today(); // last plan is over
  return s;
}
let state = load(stored(KEY) ?? {});
let installer = null; // the browser's offer to install, once it makes one
let code = null; // QR code on show
let editing = null; // item whose price is being changed
let cooking = null; // meal being marked as cooked
let toastTimer;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pounds = (p) => `£${(p / 100).toFixed(2)}`;
const pence = (v) => { const m = /^£?\s*(\d+)(?:\.(\d{1,2}))?$/.exec(String(v).trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : NaN; };
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const day = (iso, o = { weekday: "long", day: "numeric", month: "short" }) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", o);
const info = (name) => items.find((i) => i.item === name);
const qty = (item, n, unit) => amount(n, unit, info(item)?.one);
const recipe = (id) => recipes.find((r) => r.id === id);

const prices = () => [...estimatesFor(state.inputs.shop, catalog), ...state.userPrices];
const extras = () => ({ ratings: state.ratings, pantry: state.pantry, prices: prices(), today: today() });
function current() {
  const { inputs, pantry, plan } = state;
  const list = shoppingList(planNeeds(plan, recipes), pantry, prices(), inputs.shop, inputs.start > today() ? inputs.start : today(), items);
  return { list, sum: summarise(plan, recipes, list, inputs, state.spent), stale: state.planned ? staleReasons(state.planned, inputs) : [] };
}

const staleNote = (stale) => stale.length ? `<div class="warn"><p><strong>This plan is out of date.</strong> You changed: ${stale.map((k) => CHANGED[k]).join(", ")}.</p><button class="btn main" data-act="replan">Replan, keep locked meals</button></div>` : "";
const empty = (title, text) => `<h1>${title}</h1><p>${text}</p><button class="btn main wide" data-go="setup">Go to setup</button>`;

const views = {
  setup() {
    const { inputs: n, pantry } = state;
    const stepper = (label, name, value, min, max) => `<div class="stepper"><span id="l-${name}">${label}</span><div><button class="btn" data-step="${name}" data-by="-1" aria-label="Fewer: ${label}" ${value <= min ? "disabled" : ""}>−</button><output aria-labelledby="l-${name}">${value}</output><button class="btn" data-step="${name}" data-by="1" aria-label="More: ${label}" ${value >= max ? "disabled" : ""}>+</button></div></div>`;
    const chips = (name, all, on) => `<div class="chips">${Object.entries(all).map(([v, l]) => `<label><input type="checkbox" data-set="${name}" value="${v}" ${on.includes(v) ? "checked" : ""}>${l}</label>`).join("")}</div>`;
    const staples = items.filter((i) => i.staple);
    const spice = (i) => i.aisle.startsWith("Oils");
    return `<h1>Plan your meals</h1>
    <div class="grid">
      <label>Supermarket<select data-in="shop">${Object.entries(SHOPS).map(([v, l]) => `<option value="${v}" ${v === n.shop ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>First day<input type="date" data-in="start" value="${n.start}" required></label>
      <label>Budget for the period (£)<input inputmode="decimal" data-in="budget" value="${(n.budget / 100).toFixed(2)}"></label>
      <label>Protein per day (g)<input inputmode="numeric" data-in="protein" value="${n.protein}"></label>
    </div>
    <h2>Days and portions</h2>
    ${stepper("Days", "days", n.days, 1, 14)}
    ${MEALS.map((m) => stepper(`${cap(m)} portions a day`, m, n.meals[m], 0, 6)).join("")}
    <h2>Cooking</h2>
    <label>Longest cooking time (minutes)<input inputmode="numeric" data-in="maxMinutes" value="${n.maxMinutes}"></label>
    <div class="chips" style="margin-top:.8rem"><label><input type="checkbox" data-in="batch" ${n.batch ? "checked" : ""}>Batch cook, so a dish covers 2 days if it keeps</label></div>
    ${stepper("Freezer space (portions)", "freezer", n.freezer, 0, 40)}
    <p class="soft small">Used to freeze fresh food that would go off before the day you cook it. At 0, the plan only uses food that lasts.</p>
    <h3 style="margin:1.1rem 0 .5rem">Equipment</h3>${chips("equipment", KIT, n.equipment)}
    <h2>Foods to leave out</h2>
    ${chips("allergens", Object.fromEntries(ALLERGENS.map((a) => [a, cap(a)])), n.allergens)}
    <p class="soft small">Allergy tags are worked out from ingredient names and have not been verified. Check the full ingredients and packets before cooking.</p>
    <label>Dislikes, separated by commas<input data-in="dislikes" value="${esc(n.dislikes.join(", "))}" placeholder="mushrooms, aubergine"></label>
    <h2>Already in the house</h2>
    <p class="soft">Tick what you have. Spices and oils count as plenty; other ticks add the amount shown.</p>
    <div class="chips">${staples.map((i) => `<label><input type="checkbox" data-staple="${esc(i.item)}" ${pantry.some((b) => b.item === i.item) ? "checked" : ""}>${cap(i.item)}${spice(i) ? "" : `, ${amount(i.pack, i.unit, i.one)}`}</label>`).join("")}</div>
    <form data-form="pantry" class="addrow">
      <label>Something else<input name="item" list="names" required autocomplete="off"></label>
      <label>Amount<input name="qty" inputmode="decimal" required></label>
      <label>Unit<select name="unit"><option value="g">g</option><option value="kg">kg</option><option value="ml">ml</option><option value="l">litres</option><option value="each">items</option></select></label>
      <label class="full">Use-by date (optional)<input type="date" name="useBy"></label>
      <button class="btn full">Add to pantry</button>
    </form>
    <datalist id="names">${items.map((i) => `<option value="${esc(i.item)}">`).join("")}</datalist>
    <ul class="rows">${pantry.map((b, i) => `<li><span><strong>${esc(cap(b.item))}</strong> ${b.plenty ? "plenty" : b.cooked ? `cooked, ${b.qty} ${b.qty === 1 ? "portion" : "portions"}` : qty(b.item, b.qty, b.unit)}${b.frozen ? ", frozen" : ""}${b.useBy ? `<br><label class="useby small ${b.useBy < today() ? "over" : "soft"}">${b.useBy < today() ? "Past its use-by, not counted" : b.typical ? "Use by, my guess: check the packet" : "Use by"} <input type="date" data-useby="${i}" value="${b.useBy}"></label>` : ""}</span><button class="btn" data-drop="${i}" aria-label="Remove ${esc(b.item)}">Remove</button></li>`).join("")}</ul>
    <h2>Recipes</h2>
    <p>${open.length} open recipes${own.length ? ` and ${own.length} from your own books` : ""}.</p>
    <label class="btn file">${own.length ? "Replace my book recipes" : "Add my book recipes"}<input type="file" accept=".json,application/json" data-import></label>
    <p class="soft small">Choose the file my-recipes.json. It stays on this device.</p>
    <h2>This device</h2>
    ${installer ? '<button class="btn main" data-act="install">Install the app</button>' : ""}
    <p>Everything you enter is kept only on this device. Save a backup now and then, or to move to another device.${state.backedUp ? ` Last saved ${day(state.backedUp)}.` : ""}</p>
    <div class="acts"><button class="btn" data-act="backup">Save a backup</button><label class="btn file">Restore a backup<input type="file" accept=".json,application/json" data-restore></label></div>
    ${own.length ? '<p class="soft small">The backup includes your book recipes, so keep it to yourself.</p>' : ""}
    <button class="btn main wide" data-act="replan">${state.plan.length ? "Replan, keep locked meals" : "Plan meals"}</button>`;
  },

  plan() {
    if (!state.plan.length) return empty("No plan yet", "Set your days, budget and protein, then plan your meals.");
    const { sum, stale } = current(), { inputs } = state;
    const worst = sum.days.filter((d) => d.gap > 0);
    return `<h1>Your plan</h1>${staleNote(stale)}${totals(sum)}
    ${sum.overBudget ? `<div class="warn"><p><strong>${pounds(sum.overBudget)} over budget.</strong> This is the closest plan I found. Raise the budget, plan fewer meals, or add what you already have in setup.</p></div>` : ""}
    ${worst.length ? `<div class="warn"><p><strong>Protein target missed on ${worst.length} of ${sum.days.length} days.</strong> The biggest gap is ${Math.round(Math.max(...worst.map((d) => d.gap)))}g. ${state.closeGap?.key !== gapKey(sum) ? "Replan to see what it would cost to close it." : state.closeGap.cost ? `The cheapest plan I found that meets it costs about ${pounds(state.closeGap.cost)}, which is ${pounds(Math.max(0, state.closeGap.cost - inputs.budget))} over your budget.` : "Money alone won't fix it: add a portion or another meal, or allow more time or foods."}</p></div>` : ""}
    ${sum.unfilled ? `<div class="warn"><p><strong>${sum.unfilled} ${sum.unfilled === 1 ? "meal has" : "meals have"} no recipe that fits.</strong> Allow more time, equipment or foods, or turn that meal off.</p></div>` : ""}
    ${sum.days.map((d) => `<section class="day"><header><h2>${day(d.date)}</h2><span class="${d.gap ? "over" : ""}">${Math.round(d.protein)}g of ${inputs.protein}g protein</span></header>
      ${state.plan.filter((s) => s.date === d.date).map(mealCard).join("")}</section>`).join("")}
    <button class="btn wide" data-act="replan">Replan, keep locked meals</button>`;
  },

  list() {
    if (!state.plan.length) return sentList() || empty("Nothing to buy yet", "Your shopping list appears once you have a plan.");
    const { list, sum, stale } = current();
    const aisles = [...new Set(items.map((i) => i.aisle))].map((a) => [a, list.buy.filter((b) => info(b.item)?.aisle === a)]).filter(([, b]) => b.length);
    return `${sentList()}<h1>${SHOPS[state.inputs.shop]} list</h1>${staleNote(stale)}${totals(sum)}
    ${list.buy.length ? `<div class="acts">${navigator.share ? '<button class="btn main" data-act="share">Share list</button>' : ""}<button class="btn" data-act="copy">Copy list</button><button class="btn" data-act="qr" aria-expanded="${!!code}">${code ? "Hide QR code" : "Show QR code"}</button></div>${code ?? ""}` : ""}
    <p class="key small"><span><i></i>Estimate</span><span><i class="mine"></i>Your price</span></p>
    <p class="soft small">Estimates are rough and start the same for every shop. Tap a price to correct it.</p>
    ${aisles.map(([a, buy]) => `<h2>${a}</h2><ul class="shelf">${buy.map(ticketRow).join("")}</ul>`).join("") || "<p>You already have everything for this plan.</p>"}
    ${list.check.length ? `<h2>Check you have</h2><p class="soft small">The recipe gives no exact amount, so these are not in the total.</p><ul class="rows">${list.check.map((c) => `<li><label class="tick"><input type="checkbox" data-tick="check:${esc(c.item)}" ${state.ticked.includes(`check:${c.item}`) ? "checked" : ""}> ${cap(esc(c.item))}</label><span class="soft">${c.amount === "to taste" && !items.find((i) => i.item === c.item)?.staple ? "amount not given" : c.amount}${c.buy ? ", fresh" : ""}</span></li>`).join("")}</ul>` : ""}
    ${list.have.length ? `<h2>Already have</h2><ul class="rows">${list.have.map((h) => `<li><span>${cap(esc(h.item))}</span><span class="soft">uses ${qty(h.item, h.used, h.unit)}</span></li>`).join("")}</ul>` : ""}
    ${sum.leftovers.length ? `<h2>Expected leftovers</h2><ul class="rows">${sum.leftovers.map((b) => `<li><span>${cap(esc(b.item))}</span><span class="soft">${qty(b.item, b.leftover, b.unit)}</span></li>`).join("")}</ul>` : ""}
    ${list.buy.length ? `<button class="btn main wide" data-act="bought" ${list.buy.some((b) => state.ticked.includes(b.item)) ? "" : "disabled"}>Put ticked items in the pantry</button>` : ""}
    <button class="btn wide" data-go="till">Enter the till total</button>`;
  },

  till() {
    const { shops, startingWeekly } = state, est = estimate();
    const weeks = weeklySpend(shops, startingWeekly);
    return `<h1>What you spent</h1>
    <form data-form="till" class="grid">
      <label>Till total (£)<input name="till" inputmode="decimal" required></label>
      <label>Date<input type="date" name="date" value="${today()}" required></label>
      <button class="btn main" style="grid-column:1/-1">Save shop</button>
    </form>
    <p class="soft small">${est !== null ? `This will be compared with the ${SHOPS[state.inputs.shop]} estimate of ${pounds(est)} for ${state.bought ? "what you put in the pantry" : "your current list"}.` : "With no shopping list, there is no estimate to compare against."}</p>
    <h2>Weekly spend</h2>
    <label>What you used to spend a week (£)<input data-in="startingWeekly" inputmode="decimal" value="${startingWeekly === null ? "" : (startingWeekly / 100).toFixed(2)}"></label>
    <ul class="rows">${weeks.map((w) => `<li><span>Week of ${day(w.week, { day: "numeric", month: "short" })}</span><span><strong>${pounds(w.pence)}</strong>${w.saved === null ? "" : w.saved >= 0 ? `, ${pounds(w.saved)} less` : `, <span class="over">${pounds(-w.saved)} more</span>`}</span></li>`).join("") || '<li class="soft">Save a shop to see your weekly spend.</li>'}</ul>
    ${shops.length ? `<h2>Shops</h2><ul class="rows">${shops.map((s, i) => [s, i]).reverse().map(([s, i]) => `<li><span><strong>${pounds(s.till)}</strong> at ${SHOPS[s.shop]}, ${day(s.date, { day: "numeric", month: "short" })}<br><span class="small soft">${s.estimate === null ? "No estimate" : `Estimate ${pounds(s.estimate)}: ${s.diffPence === 0 ? "exactly right" : `${pounds(Math.abs(s.diffPence))}${s.percent === null ? "" : ` (${Math.abs(s.percent)}%)`} ${s.diffPence > 0 ? "over" : "under"}`}`}</span></span><button class="btn" data-unshop="${i}" aria-label="Remove shop of ${pounds(s.till)}">Remove</button></li>`).join("")}</ul>` : ""}`;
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
  const avg = sum.days.reduce((t, d) => t + d.protein, 0) / sum.days.length;
  return `<dl class="totals"><div><dt>Estimated cost</dt><dd class="${sum.overBudget ? "over" : ""}">${sum.complete ? "" : "<small>at least</small> "}${pounds(sum.pence)} <small>of ${pounds(state.inputs.budget)}</small></dd>${state.spent ? `<dd class="small soft">${pounds(state.spent)} already bought</dd>` : ""}</div><div><dt>Average protein</dt><dd>${Math.round(avg)}g <small>of ${state.inputs.protein}g a day</small></dd></div></dl>`;
}

function mealCard(s) {
  const r = recipe(s.recipeId);
  if (!r) return `<article class="meal"><h3>${cap(s.meal)}: nothing fits</h3></article>`;
  const rating = state.ratings[r.id] ?? 0, batch = state.plan.filter((x) => x.recipeId && !x.leftover && x.cooked === s.cooked), first = s.leftover || s.cooked === s.id;
  const time = r.minutes === null ? "time not given" : `${r.minutesApprox ? "about " : ""}${r.minutes} minutes`;
  const note = s.leftover ? "Already cooked, from your pantry" : !first ? `Cooked on ${day(state.plan.find((x) => x.id === s.cooked)?.date ?? s.date, { weekday: "long" })}, just reheat` : batch.length > 1 ? `Cook ${batch.reduce((t, x) => t + x.portions, 0)} portions, enough for ${batch.length} days. ${time[0].toUpperCase()}${time.slice(1)}` : time[0].toUpperCase() + time.slice(1);
  return `<article class="meal ${s.locked ? "locked" : ""} ${s.done ? "eaten" : ""}"><p class="soft small">${cap(s.meal)}${s.portions > 1 ? `, ${s.portions} portions` : ""}</p><h3>${esc(r.title)}</h3>
    <p class="small">${Math.round(r.protein * s.portions)}g protein${r.proteinEstimated ? " (estimated)" : ""}. ${note}.</p>
    ${s.done ? '<p class="small"><strong>Cooked</strong></p>' : `<div class="acts">${first ? `<button class="btn main" data-cook="${s.id}" aria-expanded="${cooking === s.id}">${s.leftover ? "Eaten" : "Cooked"}</button>` : ""}<button class="btn" data-lock="${s.id}" aria-pressed="${s.locked}">${s.locked ? "Locked" : "Lock"}</button><button class="btn" data-swap="${s.id}" ${s.locked ? "disabled" : ""}>Swap</button><button class="btn" data-rate="${r.id}" data-to="1" aria-pressed="${rating > 0}">Like</button><button class="btn" data-rate="${r.id}" data-to="-1" aria-pressed="${rating < 0}">Don't suggest</button></div>`}
    ${cooking === s.id ? `<form data-form="cook" data-id="${s.id}" class="grid cook"><label>Extra portions you made<input name="extra" inputmode="numeric" value="0"></label><label class="tick"><input type="checkbox" name="freeze"> Extras are going in the freezer</label><button class="btn main">Update pantry</button><button class="btn" type="button" data-cook="${s.id}">Cancel</button></form>` : ""}
    <details data-id="${s.id}"><summary>Ingredients and method</summary><p class="small soft">The full recipe serves ${r.servings}. Your list is scaled to the portions you planned.</p><ul>${r.ingredients.map((i) => `<li>${esc(i)}</li>`).join("")}</ul><ol>${r.method.map((m) => `<li>${esc(m)}</li>`).join("")}</ol><p class="small soft">${r.source.book ? `From your copy of ${esc(r.source.book)}${r.source.page ? `, page ${esc(r.source.page)}` : ""}` : `<a href="${esc(r.source.url)}" target="_blank" rel="noopener">Original recipe</a>. ${esc(r.source.credit)}. Licence: ${esc(r.source.licence)}`}.${r.needs.some((n) => /rice$/.test(n.item)) ? " Cook rice fresh each day, or cool it within an hour and eat it within 24 hours." : ""}</p></details></article>`;
}

const packs = (b) => (b.pack === 1 && b.unit === "each" ? qty(b.item, b.packs, "each") : `${b.packs} × ${amount(b.pack, b.unit, info(b.item).one)}`);

// What is left to buy, in aisle order, for sending elsewhere.
function toSend() {
  const { list } = current(), left = list.buy.filter((b) => !state.ticked.includes(b.item));
  const aisles = [...new Set(items.map((i) => i.aisle))].map((a) => [a, left.filter((b) => info(b.item)?.aisle === a).map((b) => [cap(b.item), `${packs(b)}${b.freeze ? ", freeze some at home" : ""}`])]);
  const check = list.check.filter((c) => !state.ticked.includes(`check:${c.item}`)).map((c) => [cap(c.item), "no exact amount"]);
  return { shop: SHOPS[state.inputs.shop], aisles: [...aisles, ["Check you have", check]].filter(([, r]) => r.length) };
}

// A list opened from a link or QR code, kept apart from this device's own plan.
function sentList() {
  const s = state.sent;
  return s ? `<section class="sent"><h1>${esc(s.shop)} list sent to you</h1>${s.aisles.map(([a, rows], i) => `<h2>${esc(a)}</h2><ul class="shelf">${rows.map(([name, detail], k) => `<li class="${s.ticked.includes(`${i}.${k}`) ? "done" : ""}"><div class="line"><label><input type="checkbox" data-sent="${i}.${k}" ${s.ticked.includes(`${i}.${k}`) ? "checked" : ""}><span><b>${esc(name)}</b><span class="small soft">${esc(detail)}</span></span></label></div></li>`).join("")}</ul>`).join("")}<button class="btn wide" data-act="unsend">Remove this list</button></section>` : "";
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
    own = b.own;
    recipes = [...open, ...own];
    state = load(b.state);
    render(true);
    toast("Backup restored");
  } catch (err) { toast(err.message); }
}

function ticketRow(b) {
  const i = info(b.item), on = state.ticked.includes(b.item);
  return `<li class="${on ? "done" : ""}"><div class="line"><label><input type="checkbox" data-tick="${esc(b.item)}" ${on ? "checked" : ""}><span><b>${cap(esc(b.item))}</b><span class="small soft">${packs(b)}, need ${b.vague ?? qty(b.item, b.shortfall, b.unit)}</span>${b.freeze ? `<span class="small freeze">Freeze ${b.vague ? "it" : qty(b.item, b.freeze, b.unit)} when you get home</span>` : ""}${b.spoils ? '<span class="small over">Won\'t last until you need it: buy it nearer the day</span>' : ""}</span></label>
    <button class="ticket ${b.source === "user" ? "mine" : ""}" data-price="${esc(b.item)}" aria-expanded="${editing === b.item}" aria-label="${cap(esc(b.item))}, ${pounds(b.pence)}, ${b.source === "user" ? "your price" : "estimate"}. Change price"><strong>${pounds(b.pence)}</strong><span class="small">${b.source === "user" ? "your price" : "estimate"}</span></button></div>
    ${editing === b.item ? `<form class="price" data-form="price" data-item="${esc(b.item)}"><label>Price per pack (£)<input name="pence" inputmode="decimal" value="${(b.pence / b.packs / 100).toFixed(2)}" required></label><label>Pack size (${b.unit === "each" ? "items" : b.unit})<input name="pack" inputmode="decimal" value="${b.pack}" required></label><button class="btn main">Save price</button><button class="btn" type="button" data-price="${esc(b.item)}">Cancel</button></form>` : ""}</li>`;
}

function toast(text, undo = false) {
  clearTimeout(toastTimer);
  const box = document.getElementById("toast");
  box.textContent = text;
  if (undo) box.insertAdjacentHTML("beforeend", ' <button class="btn" data-act="undo">Undo</button>');
  toastTimer = setTimeout(() => (box.textContent = ""), undo ? 9000 : 3500);
}
const remember = () => { const { plan, pantry, spent, bought, ticked } = state; state.undo = { plan, pantry, spent, bought, ticked }; };

const view = document.getElementById("view");
function render(top = false) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { toast("This device is out of storage, so changes won't be saved"); }
  const open = [...view.querySelectorAll("details[open]")].map((d) => d.dataset.id);
  const attrs = ["data-lock", "data-swap", "data-tick", "data-price", "data-in", "data-staple", "data-cook", "data-useby", "data-sent"];
  const a = document.activeElement, at = attrs.find((x) => a?.hasAttribute?.(x));
  let back = at && `[${at}="${CSS.escape(a.getAttribute(at))}"]`;
  if (a?.dataset?.step) back = `[data-step="${a.dataset.step}"][data-by="${a.dataset.by}"]`;
  if (a?.dataset?.rate) back = `[data-rate="${a.dataset.rate}"][data-to="${a.dataset.to}"]`;
  if (a?.dataset?.set) back = `[data-set="${a.dataset.set}"][value="${a.value}"]`;
  if (state.view !== "list") code = null;
  view.innerHTML = views[state.view]();
  view.querySelectorAll("details").forEach((d) => (d.open = open.includes(d.dataset.id)));
  document.querySelectorAll("nav [data-go]").forEach((b) => (b.dataset.go === state.view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (top) { scrollTo(0, 0); view.focus({ preventScroll: true }); } else if (back) view.querySelector(back)?.focus({ preventScroll: true });
}

async function replan() {
  const { inputs, plan } = state;
  if (!MEALS.some((m) => inputs.meals[m])) return toast("Choose at least one meal a day");
  document.querySelectorAll("[data-act=replan]").forEach((b) => { b.disabled = true; b.textContent = "Planning, this can take a few seconds"; });
  await new Promise((done) => setTimeout(done, 40)); // let the message show
  if (state.planned?.start !== inputs.start) state.spent = 0;
  if (state.plan.length) state.seed += 1;
  // What is already bought has used up part of the budget.
  const left = { ...inputs, budget: Math.max(0, inputs.budget - state.spent) }, more = { ...extras(), previous: plan, seed: state.seed };
  state.plan = buildPlan(left, recipes, items, more);
  const { sum } = current(), cost = sum.proteinMet || sum.unfilled ? null : costToMeetProtein(left, recipes, items, more);
  // It fits the budget after all, so use that plan.
  if (cost !== null && cost <= left.budget) state.plan = buildPlan({ ...left, budget: 1e7 }, recipes, items, more);
  state.closeGap = { cost: cost === null ? null : cost + state.spent, key: gapKey(current().sum) };
  state.planned = structuredClone(inputs);
  state.ticked = [];
  state.view = "plan";
  render(true);
}

function markCooked(id, extra, freeze) {
  remember();
  const r = cooked(state.plan, id, recipes, state.pantry, { today: today(), extra, freeze });
  Object.assign(state, { plan: r.plan, pantry: r.pantry });
  cooking = null;
  render();
  toast(r.missing.length ? `Pantry updated. It was short of ${r.missing.slice(0, 3).map((m) => m.item).join(", ")}${r.missing.length > 3 ? ` and ${r.missing.length - 3} more` : ""}.` : "Pantry updated", true);
}

// Recipes from the user's own books: read from a file, kept on this device only.
async function importOwn(file) {
  try {
    const list = JSON.parse(await file.text()), known = new Set(items.map((i) => i.item));
    const ok = Array.isArray(list) && list.length && list.every((r) => r.id && r.title && r.servings > 0 && Array.isArray(r.method) && Array.isArray(r.ingredients) && r.needs?.every((n) => known.has(n.item)));
    if (!ok) throw new Error();
    localStorage.setItem(OWN, JSON.stringify(list));
    own = list;
    recipes = [...open, ...own];
    render();
    toast(`${own.length} recipes added. Replan to use them.`);
  } catch { toast("That file isn't a recipe file this app can read"); }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if (d.go) { state.view = d.go; editing = null; return render(true); }
  if (d.act === "replan") return replan();
  if (d.act === "install") { installer?.prompt(); installer = null; return render(); }
  if (d.act === "backup") return saveBackup();
  if (d.act === "share") return navigator.share({ title: "Shopping list", text: listText(toSend()) }).catch((err) => { if (err.name !== "AbortError") toast("Sharing didn't work. Try Copy list."); });
  if (d.act === "copy") return navigator.clipboard.writeText(listText(toSend())).then(() => toast("List copied"), () => toast("This browser wouldn't let me copy the list"));
  if (d.act === "qr") { if (code) { code = null; return render(); } return showCode().then(() => render(), (err) => toast(err.message)); }
  if (d.act === "unsend") { state.sent = null; return render(true); }
  if (d.step) { const n = state.inputs, by = Number(d.by); d.step === "days" || d.step === "freezer" ? (n[d.step] += by) : (n.meals = { ...n.meals, [d.step]: n.meals[d.step] + by }); return render(); }
  if (d.lock) { // a batch is cooked once, so it locks as one
    const one = state.plan.find((s) => s.id === d.lock);
    state.plan = state.plan.map((s) => (s === one || (!one.leftover && !s.leftover && s.cooked === one.cooked) ? { ...s, locked: !one.locked } : s));
    return render();
  }
  if (d.cook) { cooking = cooking === d.cook ? null : d.cook; if (cooking && state.plan.find((s) => s.id === d.cook).leftover) { cooking = null; return markCooked(d.cook, 0, false); } render(); return cooking && view.querySelector("[data-form=cook] input")?.focus(); }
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
    return toast(`Swapped to ${recipe(r.plan.find((s) => s.id === d.swap).recipeId).title}`);
  }
  if (d.rate) { const to = Number(d.to); state.ratings = { ...state.ratings, [d.rate]: state.ratings[d.rate] === to ? 0 : to }; render(); return to < 0 && state.ratings[d.rate] < 0 ? toast("It won't be suggested again. Swap it to change this plan.") : undefined; }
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
  if (d.staple) {
    const i = info(d.staple);
    if (!t.checked) state.pantry = state.pantry.filter((b) => b.item !== i.item);
    else state.pantry = i.aisle.startsWith("Oils") ? [...state.pantry, { item: i.item, plenty: true }] : addItem(state.pantry, { item: i.item, qty: i.pack, unit: i.unit });
    return render();
  }
  if (!d.in) return;
  const money = (v) => { const p = pence(v); if (!Number.isFinite(p)) toast("Enter an amount such as 35 or 35.50"); return p; };
  const whole = (v, min, max, what) => { const x = Number(v); if (Number.isInteger(x) && x >= min && x <= max) return x; toast(`${what} must be a whole number from ${min} to ${max}`); return null; };
  if (d.in === "startingWeekly") { const p = t.value.trim() ? money(t.value) : null; if (!Number.isNaN(p)) state.startingWeekly = p; }
  else if (d.in === "budget") { const p = money(t.value); if (!Number.isNaN(p)) n.budget = p; }
  else if (d.in === "protein") n.protein = whole(t.value, 0, 400, "Protein") ?? n.protein;
  else if (d.in === "maxMinutes") n.maxMinutes = whole(t.value, 1, 600, "Cooking time") ?? n.maxMinutes;
  else if (d.in === "batch") n.batch = t.checked;
  else if (d.in === "dislikes") n.dislikes = t.value.split(",").map(itemKey).filter(Boolean);
  else if (d.in === "start") n.start = t.value || n.start;
  else n[d.in] = t.value;
  render();
});

document.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target, v = Object.fromEntries(new FormData(f));
  try {
    if (f.dataset.form === "cook") {
      const extra = Number(v.extra || 0);
      if (!Number.isInteger(extra) || extra < 0 || extra > 20) throw new Error("Extra portions must be a whole number from 0 to 20");
      return markCooked(f.dataset.id, extra, !!v.freeze);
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
      if (held?.plenty) throw new Error(`${cap(held.item)} is already ticked as plenty`);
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
addEventListener("hashchange", openSent);
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installer = e; if (state.view === "setup") render(); });
navigator.storage?.persist?.(); // ask the browser not to clear the user's data
// Not on localhost, where a saved copy would hide changes being worked on.
if (location.hostname !== "localhost") navigator.serviceWorker?.register("sw.js");

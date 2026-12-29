// A small picture for each dish: the shape says what kind of dish it is, the
// colour says where most of its protein comes from.
const KINDS = [
  ["wrap", /burrito|wrap|taco|fajita|quesadilla|enchilada|kebab|gyro/i],
  ["noodle", /noodle|ramen|broth|soup|pho\b|udon|pad thai|chow mein|laksa/i],
  ["pasta", /pasta|spag|bolognese|lasagn|mac\b|macaroni|penne|carbonara|ragu|orzo|stroganoff/i],
  ["bun", /burger|sandwich|sarnie|bagel|toast|roll\b|patties|sub\b/i],
  ["pot", /curry|chil+i|stew|casserole|masala|korma|keema|tagine|goulash|jalfrezi|jhol|gumbo|rendang|hotpot|rajma|maff|pot\b|picadillo|cacciatore|coq au vin|riro/i],
  ["rice", /rice|biryani|paella|jambalaya|kedgeree|bowl|poke|teriyaki|stir.?fry/i],
  ["egg", /egg|omelet|frittata|shakshuka|breakfast|pancake|oat/i],
  ["salad", /salad|slaw/i],
];
const SNACKS = [["shake", /shake|drink/i], ["bar", /bar$|toast|jerky|cracker/i], ["egg", /egg/i], ["tub", /./]];
export const kindOf = (r) => (r.ready ? SNACKS : KINDS).find(([, rx]) => rx.test(r.title))?.[0] ?? "plate";

const MEATS = [["chicken", /chicken|guinea/], ["turkey", /turkey/], ["beef", /beef|(?<!tuna )steak|brisket|veal|venison/], ["pork", /pork|bacon|ham$|sausage|chorizo|prosciutto/], ["lamb", /lamb|rabbit/], ["fish", /fish|cod |haddock|salmon|tuna|mackerel|prawn/], ["egg", /egg(s$| whites)/], ["dairy", /protein|skyr|quark|yog|cottage|cheddar|ufit|müller|babybel|grenade|milk$/]];
const heavy = { "eggs": 52, "tinned tuna": 102, "whole chicken": 1000, "tinned salmon": 150 };
export function sourceOf(r) {
  const tally = {};
  for (const n of r.needs) {
    const k = !/stock|sauce|noodle|cube/.test(n.item) && MEATS.find(([, rx]) => rx.test(n.item))?.[0];
    if (k && n.qty) tally[k] = (tally[k] ?? 0) + n.qty * (n.unit === "each" ? heavy[n.item] ?? 50 : 1);
  }
  return Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "veg";
}

const BOWL = '<path class="f" d="M5 23h38c0 10-6 17-14 18H19C11 40 5 33 5 23z"/>';
const SHAPES = {
  wrap: '<path class="f" d="M12 31 30 9c5-4 13 3 9 9L20 38c-6 5-13-2-8-7z"/><path d="M12 31c4 0 8 3 8 7M30 9c1 5 4 8 9 9M20 22l7 7"/>',
  noodle: BOWL + '<path d="M11 23c0-6 6-6 6 0s6 6 6 0 6-6 6 0 6 6 6 0M28 15 40 5M33 17l11-9"/>',
  pasta: BOWL + '<path d="M12 23c1-8 9-11 13-7 6-3 11 1 11 7M17 21c2-4 6-4 8 0M25 20c2-3 6-2 7 1M36 14V5M33 5v5c0 4 6 4 6 0V5"/>',
  bun: '<path class="f" d="M7 21C8 6 40 6 41 21zM7 33h34c0 5-3 8-7 8H14c-4 0-7-3-7-8z"/><path d="M6 27c5-4 7 3 12 0s7 3 12 0 7 3 12 0M18 14h.1M25 12h.1M31 15h.1"/>',
  pot: '<path class="f" d="M8 20h32v14c0 4-3 7-7 7H15c-4 0-7-3-7-7z"/><path d="M8 25H3M45 25h-5M17 14c-3-3 3-5 0-9M25 14c-3-3 3-5 0-9M33 14c-3-3 3-5 0-9"/>',
  rice: '<path class="f" d="M6 14h36v20c0 4-3 6-6 6H12c-3 0-6-2-6-6z"/><path d="M25 14v26M12 21h.1M18 24h.1M13 29h.1M19 33h.1M31 22l5 4M31 31c3-3 5-1 6 1"/>',
  egg: '<path class="f" d="M9 27c-5-9 5-18 14-15 7-6 18 1 16 10 5 7-1 17-10 15-7 5-19 0-20-10z"/><circle cx="24" cy="25" r="6"/>',
  salad: BOWL + '<path d="M12 23c-3-8 5-12 9-7 1-8 11-8 11 0 5-3 9 2 5 7M21 16v7M31 17l-2 6"/>',
  shake: '<path class="f" d="M13 15h22l-3 24c0 2-2 3-4 3h-8c-2 0-4-1-4-3z"/><path d="M11 15h26M16 15l2-6h12l2 6M27 9l3-6M15 26h18"/>',
  bar: '<path class="f" d="M8 17h32v14H8z"/><path d="M8 17l-4 3 4 4-4 4 4 3M40 17l4 3-4 4 4 4-4 3M17 24h14"/>',
  tub: '<path class="f" d="M10 17h28l-4 22c0 1-2 2-3 2H17c-1 0-3-1-3-2z"/><path d="M8 12h32v5H8zM15 27c4-3 7 3 10 0s6 0 8 0"/>',
  plate: '<circle class="f" cx="24" cy="24" r="15"/><circle cx="24" cy="24" r="8"/><path d="M4 9v7M4 16v23M44 9v30M44 9c-3 3-3 10 0 13"/>',
};
export const tile = (r) => `<svg class="tile ${sourceOf(r)}" viewBox="0 0 48 48" aria-hidden="true">${SHAPES[kindOf(r)]}</svg>`;

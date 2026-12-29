// Lucide icons (lucide.dev, ISC licence, see icons/lucide-licence.txt). The bottom bar's are in index.html.
const PATHS = {
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  snowflake: '<path d="m10 20-1.25-2.5L6 18"/><path d="M10 4 8.75 6.5 6 6"/><path d="m14 20 1.25-2.5L18 18"/><path d="m14 4 1.25 2.5L18 6"/><path d="m17 21-3-6h-4"/><path d="m17 3-3 6 1.5 3"/><path d="M2 12h6.5L10 9"/><path d="m20 10-1.5 2 1.5 2"/><path d="M22 12h-6.5L14 15"/><path d="m4 10 1.5 2L4 14"/><path d="m7 21 3-6-1.5-3"/><path d="m7 3 3 6h4"/>',
  star: '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
};
export const icon = (name) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;

// What kind of dish it is, for sorting freezer meals into groups.
const KINDS = [
  ["wrap", /burrito|wrap|taco|fajita|quesadilla|enchilada|kebab|gyro/i],
  ["noodle", /noodle|ramen|broth|soup|pho\b|udon|pad thai|chow mein|laksa/i],
  ["pasta", /pasta|spag|bolognese|lasagn|mac\b|macaroni|penne|carbonara|ragu|orzo|stroganoff/i],
  ["bun", /burger|sandwich|sarnie|bagel|toast|roll\b|patties|sub\b/i],
  ["pot", /curry|chil+i|stew|casserole|masala|korma|keema|tagine|goulash|jalfrezi|jhol|gumbo|rendang|hotpot|rajma|maff|pot\b|picadillo|cacciatore|coq au vin|riro/i],
  ["rice", /rice|biryani|paella|jambalaya|kedgeree|bowl|poke|teriyaki|stir.?fry/i],
];
export const kindOf = (r) => KINDS.find(([, rx]) => rx.test(r.title))?.[0] ?? "plate";

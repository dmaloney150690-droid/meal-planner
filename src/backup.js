// One file with everything the app keeps on the device, the user's own recipes included.
const LISTS = ["pantry", "userPrices", "plan", "ticked", "shops"];

export function makeBackup(state, own, date) {
  const { undo, ...rest } = state;
  return JSON.stringify({ app: "meal-planner", version: 1, date, state: rest, own });
}

export function readBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { b = null; }
  if (b?.app !== "meal-planner" || !b.state) throw new Error("That file isn't a meal planner backup");
  if (b.version !== 1) throw new Error("That backup is from a newer version of the app. Update the app first.");
  const whole = LISTS.every((k) => Array.isArray(b.state[k])) && typeof b.state.inputs === "object" && Array.isArray(b.own) && b.own.every((r) => r.id && r.title && Array.isArray(r.needs));
  if (!whole) throw new Error("That backup is damaged, so nothing was changed");
  return { state: b.state, own: b.own, date: b.date };
}

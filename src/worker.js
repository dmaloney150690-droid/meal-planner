// Does the slow thinking away from the screen, so the app never freezes.
import { buildPlan, planToMeetProtein, rankDishes } from "./plan.js";

let recipes = [], items = [];
const jobs = {
  load: (d) => { ({ recipes, items } = d); },
  plan: ({ inputs, more }) => buildPlan(inputs, recipes, items, more),
  meet: ({ inputs, more }) => planToMeetProtein(inputs, recipes, items, more),
  dishes: ({ inputs, more }) => rankDishes(recipes, inputs, items, more),
};
onmessage = ({ data: { id, job, args } }) => {
  try { postMessage({ id, value: jobs[job](args) }); } catch (err) { postMessage({ id, error: err.message }); }
};

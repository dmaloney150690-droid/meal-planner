# Meal planner

Plans meals to a protein target and a budget, using what is already in the house first. It is a static web app with no accounts and no server. Everything you enter stays on your own device.

Prices, use-by dates and allergen tags are estimates. Check the packet.

## Recipe sources and licences

Every recipe shows its source, credit and licence in the app. They were adapted: ingredients matched to shop items, protein worked out where the source gave none.

- NHS recipes: contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- Wikibooks Cookbook recipes: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The adapted versions in `data/recipes.json` are under the same licence.
- based.cooking recipes: released under the Unlicense.
- Freezer recipes whose id starts with `own-`: written for this app and released under CC0 1.0. They have not been kitchen-tested yet.
- Everyday meals whose id starts with `meal-`: written for this app and released under CC0 1.0. They have not been kitchen-tested yet.
- Quick meals whose id starts with `quick-`, slow cooker meals whose id starts with `slow-`, packed lunches whose id starts with `packed-`, meals whose id starts with `gym-` or `home-` and breakfasts whose id starts with `breakfast-`: written for this app and released under CC0 1.0. They have not been kitchen-tested yet.
- Snacks whose id starts with `snack-`: written for this app and released under CC0 1.0. Protein in bought snacks comes from the page linked on each one, and figures marked as estimates should be checked against the pack. Prices are estimates.
- Typeface: [Inter](https://github.com/rsms/inter), SIL Open Font License 1.1, trimmed to the characters used here. The licence is in `licences/`.
- Icons: [Lucide](https://github.com/lucide-icons/lucide), ISC licence, also in `licences/`.
- Protein, calorie and fibre values: UK Composition of Foods Integrated Dataset (CoFID), Open Government Licence v3.0.

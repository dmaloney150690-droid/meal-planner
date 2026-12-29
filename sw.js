// Keeps the whole app on the phone so it opens with no signal. VERSION is set by
// tools/stamp.py from the files' contents: a new one makes phones fetch the new
// app in the background, switch to it at once and reload any open tab. Waiting for
// every tab to close left phones on an old version for good.
const VERSION = "0aa093349639";
const FILES = ["./", "index.html", "styles.css", "manifest.webmanifest", "data/items.json", "data/recipes.json", "fonts/inter.woff2", "icons/icon-192.png", "icons/icon-512.png", "src/app.js", "src/backup.js", "src/catalog.js", "src/icons.js", "src/kitchen.js", "src/meals.js", "src/pantry.js", "src/plan.js", "src/prices.js", "src/qr.js", "src/search.js", "src/share.js", "src/shopping.js", "src/spend.js", "src/units.js", "src/worker.js"];
const CACHE = `meal-planner-${VERSION}`;

self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));

self.addEventListener("activate", (e) => e.waitUntil((async () => {
  const old = (await caches.keys()).filter((k) => k.startsWith("meal-planner-") && k !== CACHE);
  for (const k of old) await caches.delete(k);
  await self.clients.claim();
  // Not awaited: the reload itself waits for this step to finish.
  if (old.length) for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(self.registration.scope).catch(() => {});
})()));

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(e.request.mode === "navigate" ? "./" : e.request, { ignoreSearch: true })) ?? fetch(e.request);
  })());
});

// A shopping list to send elsewhere: { shop, aisles: [[aisle, [[name, detail], …]], …] }.

export function listText({ shop, aisles }) {
  return [`${shop} list`, ...aisles.map(([aisle, rows]) => `\n${aisle}\n${rows.map(([name, detail]) => `- ${name}: ${detail}`).join("\n")}`)].join("\n");
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

// The list goes after the # of the link, which browsers never send to the server.
export async function listLink(list, base) {
  const packed = await pipe(new TextEncoder().encode(JSON.stringify([list.shop, list.aisles])), new CompressionStream("deflate-raw"));
  return `${base.split(/[?#]/)[0]}#list=${btoa(String.fromCharCode(...packed)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

export async function readListLink(hash) {
  const code = /^#list=([\w-]+)$/.exec(hash)?.[1];
  if (!code) return null;
  try {
    const packed = Uint8Array.from(atob(code.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const [shop, aisles] = JSON.parse(new TextDecoder().decode(await pipe(packed, new DecompressionStream("deflate-raw"))));
    const text = (s) => typeof s === "string" && s.length < 200;
    if (!text(shop) || !Array.isArray(aisles) || !aisles.every(([a, rows]) => text(a) && Array.isArray(rows) && rows.every((r) => r.length === 2 && r.every(text)))) return null;
    return { shop, aisles };
  } catch { return null; }
}

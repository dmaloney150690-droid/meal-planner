// Draws text as a QR code, low error correction, since it is read off a screen.
// Follows ISO/IEC 18004. Returns rows of 0 and 1, without the quiet border.
const CHECK = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];

const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
const times = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function checkBytes(data, count) {
  let gen = [1];
  for (let i = 0; i < count; i++) {
    const next = [...gen, 0];
    gen.forEach((g, k) => { next[k + 1] ^= times(g, EXP[i]); });
    gen = next;
  }
  const rest = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) gen.forEach((g, k) => { rest[i + k] ^= times(g, f); }); }
  return rest.slice(data.length);
}

function centres(version) { // of the small alignment squares
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2, size = version * 4 + 17;
  const step = Math.floor((version * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
  return [6, ...Array.from({ length: n - 1 }, (_, i) => size - 7 - i * step).reverse()];
}

function roomFor(version) { // whole bytes, data and check together
  let bits = (16 * version + 128) * version + 64;
  if (version >= 2) { const n = Math.floor(version / 7) + 2; bits -= (25 * n - 10) * n - 55; if (version >= 7) bits -= 36; }
  return Math.floor(bits / 8);
}

function remainder(value, by, bits) {
  let r = value;
  for (let i = 0; i < bits; i++) r = (r << 1) ^ ((r >>> (bits - 1)) * by);
  return (value << bits) | r;
}

const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => ((x * y) % 2) + ((x * y) % 3), (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2];

export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  let version = 1;
  const holds = (v) => roomFor(v) - CHECK[v - 1] * BLOCKS[v - 1];
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + bytes.length * 8 > holds(version) * 8) version++;
  if (version > 40) throw new Error("This list is too long for a QR code. Share it instead.");

  const bits = [];
  const put = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
  put(4, 4); put(bytes.length, version < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, holds(version) * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < holds(version); pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks, the shorter ones first, then weave them together.
  const count = BLOCKS[version - 1], check = CHECK[version - 1], short = Math.floor(data.length / count), longer = data.length % count;
  const blocks = [];
  for (let i = 0, at = 0; i < count; i++) { const n = short + (i >= count - longer ? 1 : 0); blocks.push(data.slice(at, at + n)); at += n; }
  const checks = blocks.map((b) => checkBytes(b, check)), all = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.length) all.push(b[i]);
  for (let i = 0; i < check; i++) for (const c of checks) all.push(c[i]);

  const size = version * 4 + 17, grid = Array.from({ length: size }, () => Array(size).fill(0)), fixed = grid.map((r) => r.slice());
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < size && y < size) { grid[y][x] = v ? 1 : 0; fixed[y][x] = 1; } };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, d !== 2 && d !== 4); }
  const at = centres(version), last = at.length - 1;
  at.forEach((cx, i) => at.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  if (version >= 7) { const v = remainder(version, 0x1f25, 12); for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3), on = (v >>> i) & 1; set(a, b, on); set(b, a, on); } }
  const format = (mask) => {
    const f = remainder((1 << 3) | mask, 0x537, 10) ^ 0x5412, on = (i) => (f >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, on(i));
    set(8, 7, on(6)); set(8, 8, on(7)); set(7, 8, on(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, on(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, on(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, on(i));
    set(8, size - 8, 1);
  };
  format(0);

  let n = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      if (!fixed[y][x] && n < all.length * 8) { grid[y][x] = (all[n >>> 3] >>> (7 - (n & 7))) & 1; n++; }
    }
  }
  const flip = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[m](x, y) === 0) grid[y][x] ^= 1; };
  let best = 0, least = Infinity;
  for (let m = 0; m < 8; m++) { flip(m); format(m); const p = penalty(grid); if (p < least) { least = p; best = m; } flip(m); }
  flip(best); format(best);
  return grid;
}

function penalty(g) { // how hard the pattern is to scan
  const n = g.length;
  let p = 0, dark = 0;
  for (const cell of [(a, b) => g[a][b], (a, b) => g[b][a]]) for (let a = 0; a < n; a++) {
    let run = 1, line = "";
    for (let b = 0; b < n; b++) {
      line += cell(a, b);
      if (b && cell(a, b) === cell(a, b - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
    }
    for (const bad of ["10111010000", "00001011101"]) for (let i = line.indexOf(bad); i >= 0; i = line.indexOf(bad, i + 1)) p += 40;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { dark += g[y][x]; if (x && y && g[y][x] === g[y - 1][x] && g[y][x] === g[y][x - 1] && g[y][x] === g[y - 1][x - 1]) p += 3; }
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

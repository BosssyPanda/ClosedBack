// Builds the game maps from real geography.
//
// Usage: node scripts/build-map.mjs <natural earth folder> <raster folder> [map id ...]
//   natural earth folder: ne_50m_land/lakes.geojson (and ne_10m_* for maps that ask for 10m)
//   raster folder: output of scripts/prep-rasters.py (world heights and Blue Marble colours)
// With no map ids it builds every map in scripts/maps/config.mjs.
//
// Output per map (committed, so the game never needs the network):
//   src/map/<id>.json         tiles, sea crossings, ground types, places, seas, countries, tribes,
//                             smooth coastlines
//   src/map/<id>-relief.png   heights at 2 pixels per tile, for hill shading
//   (the Europe test map keeps its old file names: europe.json and relief.png)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { MAPS } from './maps/config.mjs';
import { PLACES } from './maps/places.mjs';
import { TRIBES } from './maps/tribes.mjs';
import { SEAS } from './maps/seas.mjs';
import { makeProjection } from './maps/projection.mjs';

const [neDir, rasterDir, ...only] = process.argv.slice(2);
if (!neDir || !rasterDir) {
  console.error('Usage: node scripts/build-map.mjs <natural earth folder> <raster folder> [map id ...]');
  process.exit(1);
}

const SEA = 0, LAND = 1, CUT_OFF = 2;
const GROUND = { PLAINS: 0, FOREST: 1, HILLS: 2, MOUNTAINS: 3, DESERT: 4 };
const RELIEF_SCALE = 2;

// ------------------------------------------------------------------ inputs

const geoCache = new Map();
function geo(name) {
  if (!geoCache.has(name)) geoCache.set(name, JSON.parse(readFileSync(join(neDir, `${name}.geojson`), 'utf8')));
  return geoCache.get(name);
}
const sizes = JSON.parse(readFileSync(join(rasterDir, 'sizes.json'), 'utf8'));
const TOPO = { w: sizes.topology[0], h: sizes.topology[1], d: readFileSync(join(rasterDir, 'topology.bin')), c: 1 };
const MARBLE = { w: sizes.bluemarble[0], h: sizes.bluemarble[1], d: readFileSync(join(rasterDir, 'bluemarble.bin')), c: 3 };

/** Bilinear sample of an equirectangular world image at a longitude and latitude. */
function sample(img, lon, lat, ch = 0) {
  let fx = ((lon + 180) / 360) * img.w - 0.5;
  const fy = Math.min(img.h - 1, Math.max(0, ((90 - lat) / 180) * img.h - 0.5));
  fx = ((fx % img.w) + img.w) % img.w;
  const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const x1 = (x0 + 1) % img.w, y1 = Math.min(img.h - 1, y0 + 1);
  const at = (x, y) => img.d[(y * img.w + x) * img.c + ch];
  return (at(x0, y0) * (1 - tx) + at(x1, y0) * tx) * (1 - ty) + (at(x0, y1) * (1 - tx) + at(x1, y1) * tx) * ty;
}

// ------------------------------------------------------------------ geometry helpers

/** Projects every ring of the features into tile coordinates, keeping rings whole across the seam. */
function projectRings(proj, features, keep) {
  const out = [];
  for (const f of features) {
    if (keep && !keep(f)) continue;
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) {
      for (const ring of poly) {
        if (proj.seam === null) { out.push(ring.map(([lon, lat]) => proj.forwardRel(lon, lat))); continue; }
        // Unwrap so the ring never jumps by 360 degrees, then move it to the side where most of it lies.
        const rel = [];
        let prev = null;
        for (const [lon, lat] of ring) {
          let r = proj.wrapLon(lon);
          if (prev !== null) { while (r - prev > 180) r -= 360; while (r - prev < -180) r += 360; }
          rel.push([r, lat]);
          prev = r;
        }
        const mean = rel.reduce((s, p) => s + p[0], 0) / rel.length;
        const shift = mean >= 180 ? -360 : mean < -180 ? 360 : 0;
        out.push(rel.map(([r, lat]) => proj.forwardRel(r + shift, lat)));
      }
    }
  }
  return out;
}

/** Even-odd scanline fill at tile centres. */
function rasterize(rings, W, H, grid, value) {
  const rows = Array.from({ length: H }, () => []);
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      let [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
      if (y0 === y1) continue;
      if (y0 > y1) { [x0, y0, x1, y1] = [x1, y1, x0, y0]; }
      const ys = Math.max(0, Math.ceil(y0 - 0.5)), ye = Math.min(H - 1, Math.floor(y1 - 0.5));
      for (let y = ys; y <= ye; y++) {
        const cy = y + 0.5;
        if (cy < y0 || cy >= y1) continue;
        rows[y].push(x0 + ((cy - y0) / (y1 - y0)) * (x1 - x0));
      }
    }
  }
  for (let y = 0; y < H; y++) {
    const xs = rows[y].sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = Math.max(0, Math.ceil(xs[i] - 0.5)), b = Math.min(W - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = a; x <= b; x++) grid[y * W + x] = value;
    }
  }
}

function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]);
  return Math.abs(a / 2);
}

/** Douglas-Peucker line simplification. A closed ring is split at its farthest point first. */
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const [fx, fy] = pts[0], [lx, ly] = pts[pts.length - 1];
  if (fx === lx && fy === ly) {
    let far = 1, fd = -1;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = (pts[i][0] - fx) ** 2 + (pts[i][1] - fy) ** 2;
      if (d > fd) { fd = d; far = i; }
    }
    return [...simplify(pts.slice(0, far + 1), tol).slice(0, -1), ...simplify(pts.slice(far), tol)];
  }
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    let best = -1, bestD = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > bestD) { bestD = d; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Clips a closed ring to a rectangle (Sutherland-Hodgman). */
function clipRing(ring, x0, y0, x1, y1) {
  let pts = ring;
  const edges = [
    (p) => p[0] >= x0, (p) => p[0] <= x1, (p) => p[1] >= y0, (p) => p[1] <= y1,
  ];
  const cut = [
    (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y0]; },
    (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y1]; },
  ];
  for (let e = 0; e < 4 && pts.length; e++) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i];
      const ina = edges[e](a), inb = edges[e](b);
      if (inb) { if (!ina) out.push(cut[e](a, b)); out.push(b); } else if (ina) out.push(cut[e](a, b));
    }
    pts = out;
  }
  return pts;
}

// ------------------------------------------------------------------ PNG (8-bit grey)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function greyPng(w, h, pix) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 1; // Sub filter: smaller files for smooth images
    for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (pix[y * w + x] - (x ? pix[y * w + x - 1] : 0)) & 255;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function rle(arr) {
  const out = [];
  let cur = arr[0], n = 0;
  for (const v of arr) { if (v === cur) n++; else { out.push(cur, n); cur = v; n = 1; } }
  out.push(cur, n);
  return out;
}

// ------------------------------------------------------------------ one map

function build(cfg) {
  const proj = makeProjection(cfg);
  const W = proj.width, H = proj.height, N = W * H;
  const res = cfg.land ?? '50m';
  const southLimit = cfg.dropBelowLat ?? -90;
  const keepLand = (f) => {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    let maxLat = -90;
    for (const p of polys) for (const [, lat] of p[0]) if (lat > maxLat) maxLat = lat;
    return maxLat > southLimit;
  };
  const landRings = projectRings(proj, geo(`ne_${res}_land`).features, keepLand);
  const lakeRings = projectRings(proj, geo(`ne_${res}_lakes`).features, (f) => (f.properties.scalerank ?? 9) <= (cfg.lakeRank ?? 4));
  const grid = new Uint8Array(N);
  rasterize(landRings, W, H, grid, LAND);
  rasterize(lakeRings, W, H, grid, SEA);

  // Latitude and longitude at each tile centre (null outside the projection).
  const lonA = new Float32Array(N), latA = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ll = proj.inverse(x + 0.5, y + 0.5);
    const i = y * W + x;
    if (!ll) { lonA[i] = NaN; latA[i] = NaN; grid[i] = SEA; continue; }
    lonA[i] = ll[0]; latA[i] = ll[1];
    if (ll[1] < southLimit) grid[i] = SEA;
  }

  // ---- ground types from heights and Blue Marble colours, averaged over each tile.
  // Hills and mountains come from how much the height changes within about 45 km, so flat
  // high plateaus (Mongolia, Iran) stay open ground.
  const SUB = 3;
  const ground = new Uint8Array(N);
  const ice = new Uint8Array(N);
  const OFF = [-0.4, -0.2, 0, 0.2, 0.4];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (grid[i] === SEA) continue;
    let e = 0, r = 0, g = 0, b = 0, n = 0;
    for (let sy = 0; sy < SUB; sy++) for (let sx = 0; sx < SUB; sx++) {
      const ll = proj.inverse(x + (sx + 0.5) / SUB, y + (sy + 0.5) / SUB);
      if (!ll) continue;
      e += sample(TOPO, ll[0], ll[1]);
      r += sample(MARBLE, ll[0], ll[1], 0); g += sample(MARBLE, ll[0], ll[1], 1); b += sample(MARBLE, ll[0], ll[1], 2);
      n++;
    }
    if (!n) continue;
    e /= n; r /= n; g /= n; b /= n;
    const lat = latA[i], lon = lonA[i];
    const kx = 1 / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
    let lo = 1e9, hi = -1e9;
    for (const oy of OFF) for (const ox of OFF) {
      const h = sample(TOPO, lon + ox * kx, lat + oy);
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    const relief = hi - lo;
    const bright = (r + g + b) / 3;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    // Ice sheets and glaciers: very bright, grey-white.
    // Ice sheets (Greenland, Arctic ice caps): very bright, grey-white and high. Snowy lowland
    // tundra in the same picture stays open ground.
    if (bright > 195 && sat < 28 && e > 45 && Math.abs(lat) > 58) { ice[i] = 1; continue; }
    const greenness = g - (r + b) / 2;
    if (e > (cfg.mountainHeight ?? 110) || (e > 55 && relief > 45)) ground[i] = GROUND.MOUNTAINS;
    else if ((bright > 112 && r - b > 30) || (r > 105 && g < 0.68 * r)) ground[i] = GROUND.DESERT;
    else if (relief > (cfg.hillRelief ?? 26) || (e > 45 && relief > 14)) ground[i] = GROUND.HILLS;
    else if (bright < 42 && greenness > -1) ground[i] = GROUND.FOREST;
    else ground[i] = GROUND.PLAINS;
  }
  // Ice: drawn as land but never owned.
  if (cfg.iceIsCutOff) for (let i = 0; i < N; i++) if (grid[i] === LAND && ice[i]) grid[i] = CUT_OFF;

  // ---- land pieces, small islands, sea crossings
  const comps = () => {
    const comp = new Int32Array(N).fill(-1);
    const sz = [];
    const stack = [];
    for (let i = 0; i < N; i++) {
      if (grid[i] !== LAND || comp[i] !== -1) continue;
      const id = sz.length;
      let s = 0;
      comp[i] = id; stack.push(i);
      while (stack.length) {
        const t = stack.pop(); s++;
        const x = t % W;
        for (const n of [x + 1 < W ? t + 1 : -1, x > 0 ? t - 1 : -1, t + W < N ? t + W : -1, t - W]) {
          if (n >= 0 && grid[n] === LAND && comp[n] === -1) { comp[n] = id; stack.push(n); }
        }
      }
      sz.push(s);
    }
    return { comp, sz };
  };
  let { comp, sz } = comps();
  for (let i = 0; i < N; i++) if (grid[i] === LAND && sz[comp[i]] < cfg.minIsland) grid[i] = SEA;
  ({ comp, sz } = comps());

  const isCoast = (t) => {
    const x = t % W;
    return (x + 1 < W && grid[t + 1] === SEA) || (x > 0 && grid[t - 1] === SEA) || (t + W < N && grid[t + W] === SEA) || (t >= W && grid[t - W] === SEA);
  };
  const coastTiles = [];
  const coastSet = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (grid[i] === LAND && isCoast(i)) { coastTiles.push(i); coastSet[i] = 1; }
  const best = new Map();
  const MC = cfg.maxCrossing;
  for (const t of coastTiles) {
    const x = t % W, y = (t / W) | 0, c = comp[t];
    for (let dy = -MC; dy <= MC; dy++) for (let dx = -MC; dx <= MC; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (!coastSet[n] || comp[n] <= c) continue;
      const d = Math.hypot(dx, dy);
      if (d > MC) continue;
      const key = c + ',' + comp[n];
      const cur = best.get(key);
      if (!cur || d < cur.d) best.set(key, { a: c, b: comp[n], d, ta: t, tb: n });
    }
  }
  const parent = sz.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const crossings = [];
  for (const e of [...best.values()].sort((p, q) => p.d - q.d)) {
    const ra = find(e.a), rb = find(e.b);
    if (ra !== rb) { parent[ra] = rb; crossings.push(e); } else if (e.d <= cfg.shortCrossing) crossings.push(e);
  }
  const nearestCoast = (lat, lon) => {
    const [px, py] = proj.forward(lon, lat);
    let bt = -1, bd = Infinity;
    for (const t of coastTiles) {
      const d = (t % W + 0.5 - px) ** 2 + (((t / W) | 0) + 0.5 - py) ** 2;
      if (d < bd) { bd = d; bt = t; }
    }
    return [bt, Math.sqrt(bd)];
  };
  for (const [name, la, lo, lb, lob] of cfg.extraCrossings ?? []) {
    const [ta, da] = nearestCoast(la, lo), [tb, db] = nearestCoast(lb, lob);
    if (da > 6 || db > 6) console.warn(`  ${cfg.id}: crossing "${name}" snapped far from its ends (${da.toFixed(1)}, ${db.toFixed(1)} tiles)`);
    if (comp[ta] === comp[tb]) { console.warn(`  ${cfg.id}: crossing "${name}" joins land that is already joined`); }
    if (process.env.MAP_DEBUG) console.log(`  ${name}: tiles ${ta % W},${(ta / W) | 0} (piece ${sz[comp[ta]]}) to ${tb % W},${(tb / W) | 0} (piece ${sz[comp[tb]]})`);
    crossings.push({ a: comp[ta], b: comp[tb], d: 0, ta, tb, name });
    const ra = find(comp[ta]), rb = find(comp[tb]);
    if (ra !== rb) parent[ra] = rb;
  }
  const main = sz.indexOf(Math.max(...sz));
  for (let i = 0; i < N; i++) if (grid[i] === LAND && find(comp[i]) !== find(main)) grid[i] = CUT_OFF;
  const used = crossings.filter((e) => find(e.a) === find(main));
  for (let i = 0; i < N; i++) if (grid[i] === SEA) ground[i] = 0;

  // ---- snapping lat/lon to playable land
  const snap = (lat, lon, radius) => {
    const [fx, fy] = proj.forward(lon, lat);
    const px = Math.floor(fx), py = Math.floor(fy);
    let bt = -1, bd = Infinity;
    for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
      const x = px + dx, y = py + dy;
      if (x < 0 || y < 0 || x >= W || y >= H || grid[y * W + x] !== LAND) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; bt = y * W + x; }
    }
    return bt;
  };
  const inside = (lat, lon) => {
    const [x, y] = proj.forward(lon, lat);
    return x >= 0 && y >= 0 && x < W && y < H;
  };
  const dist = (a, b) => Math.hypot(a % W - b % W, ((a / W) | 0) - ((b / W) | 0));

  // ---- places: each era picks its own names with spacing, biggest first
  const places = new Map(); // tile -> place
  for (const kind of ['town', 'land']) {
    for (const era of ['ancient', 'medieval']) {
      const chosen = [];
      const spacing = kind === 'town' ? cfg.townSpacing : cfg.landSpacing;
      const cands = PLACES.filter((p) => p[5] === kind && p[4] <= (kind === 'town' ? cfg.maxTownRank : cfg.maxLandRank)
        && (era === 'ancient' ? p[0] : p[1] === null ? p[0] : p[1]) && inside(p[2], p[3]))
        .sort((p, q) => p[4] - q[4]);
      for (const p of cands) {
        const t = kind === 'town' ? snap(p[2], p[3], 3) : (() => { const [x, y] = proj.forward(p[3], p[2]); return Math.floor(y) * W + Math.floor(x); })();
        if (t < 0 || (kind === 'land' && grid[t] === SEA && !cfg.landLabelsOnSea)) continue;
        if (chosen.some((c) => dist(c, t) < spacing)) continue;
        chosen.push(t);
        const key = `${kind}:${p[0] || p[1]}:${p[2]}`;
        if (!places.has(key)) places.set(key, { p, t, eras: new Set() });
        places.get(key).eras.add(era);
      }
    }
  }
  const placeOut = [];
  for (const { p, t, eras } of places.values()) {
    const ancient = eras.has('ancient') ? p[0] : '';
    const medieval = eras.has('medieval') ? (p[1] === null ? p[0] : p[1]) : '';
    const o = { name: ancient, x: t % W, y: (t / W) | 0, kind: p[5] };
    if (medieval !== ancient) o.medieval = medieval;
    placeOut.push(o);
  }

  // ---- countries and tribes
  const countries = [];
  for (const c of cfg.countries) {
    const t = snap(c.lat, c.lon, 6);
    if (t < 0) { console.warn(`  ${cfg.id}: country ${c.name} is not on playable land`); continue; }
    countries.push({ name: c.name, color: c.color, tile: t, lat: c.lat, lon: c.lon });
  }
  const tribes = [];
  for (const [name, lat, lon, tier] of TRIBES) {
    if ((tier ?? 1) > cfg.maxTribeTier || !inside(lat, lon)) continue;
    const t = snap(lat, lon, 4);
    if (t < 0) continue;
    if (countries.some((c) => dist(c.tile, t) < cfg.tribeGapCountry)) continue;
    if (tribes.some((o) => dist(o.tile, t) < cfg.tribeGap)) continue;
    tribes.push({ name, tile: t });
  }

  // ---- seas
  const seas = [];
  for (const [ancient, medieval, lat, lon, sizeDeg, angle, set] of SEAS) {
    if (set !== (cfg.seaSet ?? 'r') || !inside(lat, lon)) continue;
    const [x, y] = proj.forward(lon, lat);
    const [, y2] = proj.forward(lon, lat - 1);
    const size = +(Math.min(cfg.maxSeaSize ?? 9, sizeDeg * (y2 - y))).toFixed(2);
    if (size < 1.2) continue;
    // Keep flat labels inside the map: the basemap draws them in capitals with wide letter spacing.
    let cx = x;
    if (!angle) {
      const half = (Math.max(ancient.length, (medieval ?? '').length) * size * 0.98) / 2;
      cx = Math.min(W - half - 1, Math.max(half + 1, x));
    }
    const s = { name: ancient, x: +cx.toFixed(1), y: +y.toFixed(1), size, angle: angle ?? 0 };
    if (medieval && medieval !== ancient) s.medieval = medieval;
    seas.push(s);
  }

  // ---- smooth coastlines for drawing (land and big lakes), in tiles
  const coast = [];
  const tol = cfg.coastTolerance ?? 0.3;
  for (const ring of [...landRings, ...lakeRings]) {
    let r = clipRing(ring.slice(0, -1), -2, -2, W + 2, H + 2);
    if (r.length < 3 || ringArea(r) < cfg.minIsland * 0.6) continue;
    r = simplify([...r, r[0]], tol);
    if (r.length < 4) continue;
    const flat = [];
    for (let i = 0; i < r.length - 1; i++) flat.push(Math.round(r[i][0] * 10) / 10, Math.round(r[i][1] * 10) / 10);
    coast.push(flat);
  }

  // ---- heights for hill shading
  const RW = W * RELIEF_SCALE, RH = H * RELIEF_SCALE;
  const relief = new Uint8Array(RW * RH);
  for (let y = 0; y < RH; y++) for (let x = 0; x < RW; x++) {
    const ll = proj.inverse((x + 0.5) / RELIEF_SCALE, (y + 0.5) / RELIEF_SCALE);
    if (!ll) continue;
    relief[y * RW + x] = Math.round(sample(TOPO, ll[0], ll[1]));
  }

  const playable = grid.reduce((n, v) => n + (v === LAND ? 1 : 0), 0);
  const out = {
    id: cfg.id,
    name: cfg.name,
    source: 'Natural Earth 1:' + res + ' land and lakes (public domain); heights and land cover from three-globe (MIT) / NASA Blue Marble',
    width: W,
    height: H,
    bounds: cfg.projection === 'equalearth'
      ? { lon0: cfg.center - 180, lon1: cfg.center + 180, lat0: cfg.latBottom, lat1: cfg.latTop }
      : { lon0: cfg.lon0, lon1: cfg.lon1, lat0: cfg.lat0, lat1: cfg.lat1 },
    projection: proj.params,
    rle: rle(grid),
    ground: rle(ground),
    crossings: used.map((e) => [e.ta, e.tb]),
    places: placeOut,
    seas,
    countries,
    tribes,
    coast,
  };
  const file = cfg.id === 'europe' ? 'europe.json' : `${cfg.id}.json`;
  const reliefFile = cfg.id === 'europe' ? 'relief.png' : `${cfg.id}-relief.png`;
  writeFileSync(new URL(`../src/map/${file}`, import.meta.url), JSON.stringify(out));
  writeFileSync(new URL(`../src/map/${reliefFile}`, import.meta.url), greyPng(RW, RH, relief));
  const gc = [0, 0, 0, 0, 0];
  for (let i = 0; i < N; i++) if (grid[i] === LAND) gc[ground[i]]++;
  const pct = (n) => ((n / playable) * 100).toFixed(0) + '%';
  console.log(`${cfg.id}: ${W}x${H}, playable ${playable}, cut off ${grid.filter((v) => v === CUT_OFF).length}, crossings ${used.length}, ` +
    `towns ${placeOut.filter((p) => p.kind === 'town').length}, lands ${placeOut.filter((p) => p.kind === 'land').length}, seas ${seas.length}, ` +
    `countries ${countries.length}, tribes ${tribes.length}, coast points ${coast.reduce((n, r) => n + r.length / 2, 0)}, ` +
    `ground plains ${pct(gc[0])} forest ${pct(gc[1])} hills ${pct(gc[2])} mountains ${pct(gc[3])} desert ${pct(gc[4])}, json ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
  return { out, grid, ground, W, H };
}

const results = {};
for (const cfg of MAPS) {
  if (only.length && !only.includes(cfg.id)) continue;
  results[cfg.id] = build(cfg);
}
if (process.env.MAP_DEBUG) {
  // Writes a picture of each map's ground types, for checking the classification by eye.
  for (const [id, r] of Object.entries(results)) {
    const pix = new Uint8Array(r.W * r.H);
    const tone = [150, 70, 190, 255, 120];
    for (let i = 0; i < pix.length; i++) pix[i] = r.grid[i] === SEA ? 0 : r.grid[i] === CUT_OFF ? 40 : tone[r.ground[i]];
    writeFileSync(`/tmp/ground-${id}.png`, greyPng(r.W, r.H, pix));
  }
}

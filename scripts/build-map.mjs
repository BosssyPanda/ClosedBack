// Builds the Europe test map from Natural Earth data (public domain).
// Usage: node scripts/build-map.mjs <dir with ne_50m_land.geojson and ne_50m_lakes.geojson>
// Output: src/map/europe.json (committed, so the game never needs the network).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dataDir = process.argv[2];
if (!dataDir) {
  console.error('Pass the folder that holds ne_50m_land.geojson and ne_50m_lakes.geojson');
  process.exit(1);
}

// Map window and size.
const LON0 = -12, LON1 = 42, LAT0 = 33, LAT1 = 62;
const WIDTH = 480;
const COS = Math.cos(((LAT0 + LAT1) / 2) * Math.PI / 180);
const PX_PER_DEG = WIDTH / ((LON1 - LON0) * COS);
const HEIGHT = Math.round((LAT1 - LAT0) * PX_PER_DEG);
const MIN_ISLAND = 12;   // land pieces smaller than this become sea
const MAX_CROSSING = 11; // longest sea crossing, in tiles (about 90 km)
const SHORT_CROSSING = 3;

const lonToX = (lon) => (lon - LON0) * COS * PX_PER_DEG;
const latToY = (lat) => (LAT1 - lat) * PX_PER_DEG;

function rings(geojson, keep = () => true) {
  const out = [];
  for (const f of geojson.features) {
    if (!keep(f)) continue;
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    for (const poly of polys) for (const ring of poly) out.push(ring.map(([lon, lat]) => [lonToX(lon), latToY(lat)]));
  }
  return out;
}

// Even-odd scanline fill, sampling each tile at its centre.
function rasterize(allRings, grid, value) {
  const edges = [];
  for (const ring of allRings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i], [x1, y1] = ring[i + 1];
      if (y0 === y1) continue;
      edges.push(y0 < y1 ? [x0, y0, x1, y1] : [x1, y1, x0, y0]);
    }
  }
  const rows = Array.from({ length: HEIGHT }, () => []);
  for (const [x0, y0, x1, y1] of edges) {
    const yStart = Math.max(0, Math.ceil(y0 - 0.5)), yEnd = Math.min(HEIGHT - 1, Math.floor(y1 - 0.5));
    for (let y = yStart; y <= yEnd; y++) {
      const cy = y + 0.5;
      if (cy < y0 || cy >= y1) continue;
      rows[y].push(x0 + ((cy - y0) / (y1 - y0)) * (x1 - x0));
    }
  }
  for (let y = 0; y < HEIGHT; y++) {
    const xs = rows[y].sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = Math.max(0, Math.ceil(xs[i] - 0.5)), b = Math.min(WIDTH - 1, Math.floor(xs[i + 1] - 0.5));
      for (let x = a; x <= b; x++) grid[y * WIDTH + x] = value;
    }
  }
}

const land = JSON.parse(readFileSync(join(dataDir, 'ne_50m_land.geojson'), 'utf8'));
const lakes = JSON.parse(readFileSync(join(dataDir, 'ne_50m_lakes.geojson'), 'utf8'));
const grid = new Uint8Array(WIDTH * HEIGHT); // 0 sea, 1 land, 2 land nobody can reach
rasterize(rings(land), grid, 1);
rasterize(rings(lakes, (f) => (f.properties.scalerank ?? 9) <= 4), grid, 0);

// Connected land pieces (4-neighbour).
function components() {
  const comp = new Int32Array(WIDTH * HEIGHT).fill(-1);
  const sizes = [];
  const stack = [];
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === 0 || comp[i] !== -1) continue;
    const id = sizes.length;
    let size = 0;
    comp[i] = id; stack.push(i);
    while (stack.length) {
      const t = stack.pop(); size++;
      const x = t % WIDTH, y = (t / WIDTH) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= WIDTH || ny >= HEIGHT) continue;
        const n = ny * WIDTH + nx;
        if (grid[n] !== 0 && comp[n] === -1) { comp[n] = id; stack.push(n); }
      }
    }
    sizes.push(size);
  }
  return { comp, sizes };
}

let { comp, sizes } = components();
for (let i = 0; i < grid.length; i++) if (grid[i] && sizes[comp[i]] < MIN_ISLAND) grid[i] = 0;
({ comp, sizes } = components());

// Sea crossings: closest pair of coast tiles between two land pieces.
const isCoast = (t) => {
  const x = t % WIDTH, y = (t / WIDTH) | 0;
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
    const nx = x + dx, ny = y + dy;
    return nx >= 0 && ny >= 0 && nx < WIDTH && ny < HEIGHT && grid[ny * WIDTH + nx] === 0;
  });
};
const coast = [];
for (let i = 0; i < grid.length; i++) if (grid[i] && isCoast(i)) coast.push(i);
const coastSet = new Uint8Array(grid.length);
for (const t of coast) coastSet[t] = 1;
const best = new Map(); // "a,b" -> {d, ta, tb}
for (const t of coast) {
  const x = t % WIDTH, y = (t / WIDTH) | 0, c = comp[t];
  for (let dy = -MAX_CROSSING; dy <= MAX_CROSSING; dy++) {
    for (let dx = -MAX_CROSSING; dx <= MAX_CROSSING; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= WIDTH || ny >= HEIGHT) continue;
      const n = ny * WIDTH + nx;
      if (!coastSet[n] || comp[n] <= c) continue;
      const d = Math.hypot(dx, dy);
      if (d > MAX_CROSSING) continue;
      const key = c + ',' + comp[n];
      const cur = best.get(key);
      if (!cur || d < cur.d) best.set(key, { a: c, b: comp[n], d, ta: t, tb: n });
    }
  }
}
// Keep a minimum spanning forest, plus every very short strait.
const candidates = [...best.values()].sort((p, q) => p.d - q.d);
const parent = sizes.map((_, i) => i);
const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
const crossings = [];
for (const e of candidates) {
  const ra = find(e.a), rb = find(e.b);
  if (ra !== rb) { parent[ra] = rb; crossings.push(e); }
  else if (e.d <= SHORT_CROSSING) crossings.push(e);
}
// Hand-placed crossings, so no island hangs on one easily held strait.
// [name, lat, lon, lat, lon]: each end snaps to the nearest coast tile.
const EXTRA_CROSSINGS = [
  ['Britain to Brittany', 50.35, -4.15, 48.7, -3.95],
  ['Britain to the Low Countries', 52.45, 1.75, 52.35, 4.6],
];
function nearestCoast(lat, lon) {
  const px = lonToX(lon) - 0.5, py = latToY(lat) - 0.5;
  let best = -1, bestD = Infinity;
  for (const t of coast) {
    const d = (t % WIDTH - px) ** 2 + (((t / WIDTH) | 0) - py) ** 2;
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}
for (const [, la, lo, lb, lob] of EXTRA_CROSSINGS) {
  const ta = nearestCoast(la, lo), tb = nearestCoast(lb, lob);
  crossings.push({ a: comp[ta], b: comp[tb], d: 0, ta, tb });
  const ra = find(comp[ta]), rb = find(comp[tb]);
  if (ra !== rb) parent[ra] = rb;
}

// Land not joined to the largest piece can never be reached: mark it.
const main = sizes.indexOf(Math.max(...sizes));
for (let i = 0; i < grid.length; i++) if (grid[i] && find(comp[i]) !== find(main)) grid[i] = 2;
const usedCrossings = crossings.filter((e) => find(e.a) === find(main));

// Place names: ancient towns and lands (approximate positions).
const PLACES = [
  ['Londinium', 51.51, -0.12, 't'], ['Eboracum', 53.96, -1.08, 't'], ['Deva', 53.19, -2.89, 't'],
  ['Camulodunum', 51.89, 0.9, 't'], ['Isca', 50.72, -3.53, 't'], ['Lutetia', 48.85, 2.35, 't'],
  ['Burdigala', 44.84, -0.58, 't'], ['Lugdunum', 45.76, 4.83, 't'], ['Massalia', 43.3, 5.37, 't'],
  ['Narbo', 43.18, 3.0, 't'], ['Durocortorum', 49.25, 4.03, 't'], ['Gesoriacum', 50.73, 1.6, 't'],
  ['Condate', 48.11, -1.68, 't'], ['Tarraco', 41.12, 1.25, 't'], ['Caesaraugusta', 41.65, -0.88, 't'],
  ['Toletum', 39.86, -4.02, 't'], ['Corduba', 37.88, -4.78, 't'], ['Gades', 36.53, -6.29, 't'],
  ['Olisipo', 38.72, -9.14, 't'], ['Emerita', 38.92, -6.34, 't'], ['Brigantium', 43.37, -8.4, 't'],
  ['Carthago Nova', 37.6, -0.98, 't'], ['Valentia', 39.47, -0.38, 't'], ['Asturica', 42.46, -6.06, 't'],
  ['Roma', 41.9, 12.5, 't'], ['Neapolis', 40.85, 14.27, 't'], ['Mediolanum', 45.46, 9.19, 't'],
  ['Ravenna', 44.42, 12.2, 't'], ['Aquileia', 45.77, 13.37, 't'], ['Genua', 44.41, 8.93, 't'],
  ['Tarentum', 40.47, 17.24, 't'], ['Syracusae', 37.07, 15.29, 't'], ['Panormus', 38.12, 13.36, 't'],
  ['Caralis', 39.22, 9.11, 't'], ['Aleria', 42.1, 9.5, 't'], ['Colonia', 50.94, 6.96, 't'],
  ['Mogontiacum', 50.0, 8.27, 't'], ['Treverorum', 49.75, 6.64, 't'], ['Argentoratum', 48.58, 7.75, 't'],
  ['Vindobona', 48.2, 16.37, 't'], ['Aquincum', 47.5, 19.05, 't'], ['Sirmium', 44.97, 19.61, 't'],
  ['Salona', 43.54, 16.48, 't'], ['Dyrrachium', 41.32, 19.45, 't'], ['Pella', 40.76, 22.52, 't'],
  ['Thessalonica', 40.64, 22.94, 't'], ['Athenae', 37.98, 23.73, 't'], ['Sparta', 37.07, 22.43, 't'],
  ['Corinthus', 37.91, 22.88, 't'], ['Delphi', 38.48, 22.5, 't'], ['Serdica', 42.7, 23.32, 't'],
  ['Philippopolis', 42.14, 24.75, 't'], ['Byzantium', 41.01, 28.98, 't'], ['Odessos', 43.2, 27.9, 't'],
  ['Tomis', 44.17, 28.65, 't'], ['Olbia', 46.69, 31.9, 't'], ['Chersonesus', 44.61, 33.49, 't'],
  ['Sinope', 42.03, 35.15, 't'], ['Ancyra', 39.93, 32.85, 't'], ['Ephesus', 37.94, 27.34, 't'],
  ['Pergamon', 39.13, 27.18, 't'], ['Troia', 39.96, 26.24, 't'], ['Rhodos', 36.43, 28.22, 't'],
  ['Knossos', 35.3, 25.16, 't'], ['Salamis', 35.18, 33.9, 't'], ['Tarsus', 36.92, 34.9, 't'],
  ['Antiochia', 36.2, 36.16, 't'], ['Trapezus', 41.0, 39.72, 't'], ['Carthago', 36.85, 10.32, 't'],
  ['Hippo Regius', 36.88, 7.75, 't'], ['Cirta', 36.37, 6.61, 't'], ['Caesarea', 36.6, 2.19, 't'],
  ['Tingis', 35.77, -5.8, 't'], ['Volubilis', 34.07, -5.55, 't'], ['Tyrus', 33.27, 35.2, 't'],
  ['Apulum', 46.07, 23.57, 't'], ['Sarmizegetusa', 45.62, 23.31, 't'], ['Tyras', 46.2, 30.35, 't'],
  ['Caledonia', 57.0, -4.5, 'r'], ['Hibernia', 53.3, -8.0, 'r'], ['Britannia', 52.5, -1.5, 'r'],
  ['Gallia', 46.8, 2.5, 'r'], ['Hispania', 40.2, -4.0, 'r'], ['Italia', 42.8, 12.6, 'r'],
  ['Germania', 52.0, 10.5, 'r'], ['Scandia', 59.5, 15.0, 'r'], ['Sarmatia', 52.0, 31.0, 'r'],
  ['Dacia', 46.0, 25.0, 'r'], ['Pannonia', 46.8, 18.0, 'r'], ['Thracia', 42.0, 26.0, 'r'],
  ['Graecia', 39.5, 22.0, 'r'], ['Anatolia', 39.0, 33.0, 'r'], ['Africa', 35.0, 8.0, 'r'],
  ['Mauretania', 34.5, -3.0, 'r'], ['Aestii', 55.0, 23.0, 'r'], ['Venedi', 52.5, 20.0, 'r'],
  ['Cimbri', 56.0, 9.3, 'r'], ['Raetia', 47.3, 10.5, 'r'], ['Illyria', 43.5, 18.5, 'r'],
];
const places = [];
for (const [name, lat, lon, kind] of PLACES) {
  const px = Math.round(lonToX(lon) - 0.5), py = Math.round(latToY(lat) - 0.5);
  let found = -1, bestD = 1e9;
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    const x = px + dx, y = py + dy;
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) continue;
    if (grid[y * WIDTH + x] !== 1) continue;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; found = y * WIDTH + x; }
  }
  if (found >= 0) places.push({ name, x: found % WIDTH, y: (found / WIDTH) | 0, kind: kind === 't' ? 'town' : 'land' });
}

// Run-length encode the grid: [value, count, value, count, ...]
const rle = [];
let cur = grid[0], count = 0;
for (const v of grid) {
  if (v === cur) count++;
  else { rle.push(cur, count); cur = v; count = 1; }
}
rle.push(cur, count);

const playable = grid.reduce((n, v) => n + (v === 1 ? 1 : 0), 0);
const out = {
  name: 'Europe (test map)',
  source: 'Natural Earth 1:50m land and lakes (public domain)',
  width: WIDTH,
  height: HEIGHT,
  bounds: { lon0: LON0, lon1: LON1, lat0: LAT0, lat1: LAT1 },
  rle,
  crossings: usedCrossings.map((e) => [e.ta, e.tb]),
  places,
};
writeFileSync(new URL('../src/map/europe.json', import.meta.url), JSON.stringify(out));
console.log(`map ${WIDTH}x${HEIGHT}, playable land ${playable} tiles, unreachable ${grid.filter((v) => v === 2).length}, crossings ${usedCrossings.length}, places ${places.length}, rle values ${rle.length}`);

// Map projections shared by the map builder. src/game/projection.ts mirrors the forward maths
// so the game can turn a latitude and longitude into a tile.

const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2;
const RAD = Math.PI / 180;

/** Equal Earth (Šavrič, Patterson, Jenny 2018): equal area, so every tile is the same real size. */
function eeForward(lonRel, lat) {
  const th = Math.asin(M * Math.sin(lat * RAD));
  const t2 = th * th, t6 = t2 * t2 * t2;
  const x = (lonRel * RAD * Math.cos(th)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)));
  const y = th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2));
  return [x, y];
}
function eeInverse(x, y) {
  let th = y;
  for (let i = 0; i < 12; i++) {
    const t2 = th * th, t6 = t2 * t2 * t2;
    const f = th * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y;
    const fp = A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2);
    const d = f / fp;
    th -= d;
    if (Math.abs(d) < 1e-10) break;
  }
  const t2 = th * th, t6 = t2 * t2 * t2;
  const lonRel = (M * x * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))) / Math.cos(th) / RAD;
  const s = Math.sin(th) / M;
  if (Math.abs(s) > 1) return null;
  return [lonRel, Math.asin(s) / RAD];
}

/**
 * Builds a projection from a map's settings. Coordinates are in tiles: tile (x, y) covers
 * [x, x+1) x [y, y+1). forward() returns [x, y]; inverse() returns [lon, lat] or null.
 */
export function makeProjection(cfg) {
  if (cfg.projection === 'equalearth') {
    const { center, latTop, latBottom, width } = cfg;
    const [xMax] = eeForward(180, 0);
    const scale = width / (2 * xMax);
    const yTop = eeForward(0, latTop)[1], yBot = eeForward(0, latBottom)[1];
    const height = Math.round((yTop - yBot) * scale);
    const params = { type: 'equalearth', center, scale, x0: width / 2, y0: yTop * scale };
    const wrapLon = (lon) => {
      let r = lon - center;
      while (r < -180) r += 360;
      while (r >= 180) r -= 360;
      return r;
    };
    return {
      width, height, params, seam: center - 180,
      // lonRel lets callers keep a ring continuous across the seam.
      forwardRel(lonRel, lat) {
        const [x, y] = eeForward(lonRel, lat);
        return [params.x0 + x * scale, params.y0 - y * scale];
      },
      forward(lon, lat) { return this.forwardRel(wrapLon(lon), lat); },
      inverse(px, py) {
        const r = eeInverse((px - params.x0) / scale, (params.y0 - py) / scale);
        if (!r || r[0] < -180 || r[0] > 180) return null;
        return [r[0] + center, r[1]];
      },
      wrapLon,
    };
  }
  const { lon0, lon1, lat0, lat1, width } = cfg;
  const cos = Math.cos(((lat0 + lat1) / 2) * RAD);
  const ppd = width / ((lon1 - lon0) * cos);
  const height = Math.round((lat1 - lat0) * ppd);
  const params = { type: 'equirect', lon0, lat1, cos, ppd };
  return {
    width, height, params, seam: null,
    forwardRel(lon, lat) { return [(lon - lon0) * cos * ppd, (lat1 - lat) * ppd]; },
    forward(lon, lat) { return this.forwardRel(lon, lat); },
    inverse(px, py) { return [lon0 + px / (cos * ppd), lat1 - py / ppd]; },
    wrapLon: (lon) => lon,
  };
}

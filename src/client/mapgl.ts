import { LAND, SEA } from '../game/map';
import type { BaseLayers } from './basemap';
import type { Palette } from './palette';
import type { ClientState } from './state';
import { perfFlags, timed } from './perf';

/**
 * Draws the map on the GPU, smooth at every zoom (Cindy, 13 Dec 2026: "way too pixelated").
 *
 * The rules work on a grid of tiles, but the screen should never show the grid. For every screen
 * pixel the shader looks at the four nearest tiles and blends them (bilinear), then draws each
 * realm's edge where its share crosses one half. That turns stair-step tile edges into smooth lines,
 * and lets borders, coastlines and the gold edge of your realm be drawn a fixed number of screen
 * pixels wide, crisp on high-DPI screens at any zoom.
 */

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FRAG = (taps: number) => `#version 300 es
#define TAPS ${taps}
#define N ${taps * taps}
precision highp float;
precision highp int;

uniform highp sampler2D uTiles;   // per tile: owner (12 bits) + live, seen, land flags + news time (16 bits)
uniform highp sampler2D uPal;     // per player: colour, and kind in alpha (0 tribe, 1 country, 2 you, 3 human)
uniform sampler2D uPaper;         // land colours
uniform sampler2D uShade;         // hill shading, soft-light
uniform sampler2D uSea;           // sea colours, names and crossings
uniform sampler2D uMistTex;       // cloudy white
uniform sampler2D uFog;           // 1 where land was never seen (linear filtered)

uniform vec2 uMapSize;   // tiles
uniform vec2 uCam;       // tile at screen centre
uniform float uZoom;     // CSS px per tile
uniform vec2 uView;      // CSS px
uniform float uDpr;
uniform float uNow;      // seconds of game time
uniform float uLive, uLiveTribe, uStale, uStaleOld, uStaleLift, uBorderDarken;
uniform vec3 uStaleMix, uGlowYou, uSeaDeep, uCoast;
uniform float uOwnedMute, uUnseenMute;

in vec2 vUv;
out vec4 outColor;

struct T { int owner; bool live; bool seen; bool land; bool edge; float time; };

T tileAt(ivec2 c) {
  T t;
  if (c.x < 0 || c.y < 0 || c.x >= int(uMapSize.x) || c.y >= int(uMapSize.y)) {
    t.owner = 0; t.live = false; t.seen = true; t.land = false; t.edge = true; t.time = 0.0;
    return t;
  }
  vec4 v = floor(texelFetch(uTiles, c, 0) * 255.0 + 0.5);
  int g = int(v.g);
  t.owner = int(v.r) + ((g & 15) << 8);
  t.live = (g & 16) != 0;
  t.seen = (g & 32) != 0;
  t.land = (g & 64) != 0;
  t.edge = (g & 128) != 0;
  t.time = v.b + v.a * 256.0;
  return t;
}

vec4 palOf(int id) { return texelFetch(uPal, ivec2(id & 1023, 0), 0); }

/** Takes colour out of the painted ground (under a realm's fill, or on land never seen). */
vec3 mute(vec3 c, float k) {
  return mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))) * vec3(1.02, 1.0, 0.96), k);
}

float softLight(float b, float s) {
  if (s <= 0.5) return b - (1.0 - 2.0 * s) * b * (1.0 - b);
  float d = b <= 0.25 ? ((16.0 * b - 12.0) * b + 4.0) * b : sqrt(b);
  return b + (2.0 * s - 1.0) * (d - b);
}

/** Coverage of a band [0, width] (device px) at signed distance d, anti-aliased over one pixel. */
float band(float d, float width) {
  return clamp(min(d + 0.5, width - d + 0.5), 0.0, 1.0);
}

// Smoothing kernel over the 4x4 nearest tiles: mostly a cubic B-spline (turns tile stair-steps
// into smooth lines), mixed with a little bilinear so single tiles and one-tile corridors still show.
// Zoomed far out (a tile is only a few pixels) the 2x2 bilinear version looks the same and costs a
// quarter as much (Cindy's Mac dropped to 16-25 fps on the whole World map).
const float SHARP = 0.35;
#if TAPS == 4
void kernel(float t, out vec4 w, out vec4 d) {
  float u = 1.0 - t, t2 = t * t, t3 = t2 * t;
  vec4 bs = vec4(u * u * u, 3.0 * t3 - 6.0 * t2 + 4.0, -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0, t3) / 6.0;
  vec4 dbs = vec4(-u * u, 3.0 * t2 - 4.0 * t, -3.0 * t2 + 2.0 * t + 1.0, t2) * 0.5;
  w = mix(bs, vec4(0.0, 1.0 - t, t, 0.0), SHARP);
  d = mix(dbs, vec4(0.0, -1.0, 1.0, 0.0), SHARP);
}
#else
void kernel(float t, out vec2 w, out vec2 d) {
  w = vec2(1.0 - t, t);
  d = vec2(-1.0, 1.0);
}
#endif

/** Mist over land never seen, and the map's edge fading into the sea. near = a seen/unseen edge may be close. */
vec3 finish(vec3 col, vec2 p, vec2 uv, bool near, bool unseen) {
  // ---- mist over land never seen (far from its edge it is all or nothing: one look is enough)
  float fogv = unseen ? 1.0 : 0.0;
  if (near) {
    fogv = 0.0;
    for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
      float wt = (dx == 0 ? 2.0 : 1.0) * (dy == 0 ? 2.0 : 1.0);
      fogv += texture(uFog, (p + vec2(float(dx), float(dy)) * 0.9) / uMapSize).r * wt;
    }
    fogv /= 16.0;
  }
  // The ground stays painted (its shape is known); only who holds it is hidden, under a light veil.
  float unseenK = smoothstep(0.08, 0.7, fogv);
  col = mute(col, uUnseenMute * unseenK);
  vec4 mt = texture(uMistTex, uv);
  float mistA = unseenK * mt.a * 0.95;
  col = mix(col, mt.rgb, mistA);

  // ---- the edge of the map fades into the sea, like an atlas page margin
  float edge = min(min(p.x, p.y), min(uMapSize.x - p.x, uMapSize.y - p.y));
  col = mix(uSeaDeep, col, smoothstep(0.0, 22.0, edge));
  if (p.x < 0.0 || p.y < 0.0 || p.x > uMapSize.x || p.y > uMapSize.y) col = uSeaDeep;

  return col;
}

void main() {
  vec2 css = vec2(vUv.x, 1.0 - vUv.y) * uView;
  vec2 p = uCam + (css - uView * 0.5) / uZoom;            // map position in tiles
  float pxPerTile = uZoom * uDpr;                         // device px per tile

  vec2 uv = p / uMapSize;
  vec3 col = texture(uPaper, uv).rgb;

  // ---- fast path: no edge, coast or sight boundary within two tiles (most of the map)
  T here = tileAt(ivec2(floor(p)));
  if (!here.edge) {
    vec2 q2 = p - 0.5;
    vec2 f2 = q2 - floor(q2);
    ivec2 c2 = ivec2(floor(q2));
    vec4 w4 = vec4((1.0 - f2.x) * (1.0 - f2.y), f2.x * (1.0 - f2.y), (1.0 - f2.x) * f2.y, f2.x * f2.y);
    float fade = 0.0;
    for (int k = 0; k < 4; k++) {
      T t = tileAt(c2 + ivec2(k & 1, k >> 1));
      fade += w4[k] * (t.live ? 0.0 : clamp((uNow - t.time) / 120.0, 0.0, 1.0));
    }
    if (here.land && here.seen && here.owner > 0) {
      vec4 pc = palOf(here.owner);
      int kind = int(floor(pc.a * 255.0 + 0.5));
      float stale = here.live ? 0.0 : 1.0;
      vec3 rgb = mix(pc.rgb, uStaleMix, min(0.85, uStaleLift + 0.28 * fade) * stale);
      col = mute(col, uOwnedMute);
      col = mix(col, rgb, mix(kind == 0 ? uLiveTribe : uLive, uStale - uStaleOld * fade, stale));
    }
    if (!here.land) col = texture(uSea, uv).rgb;
    else {
      vec4 sh = texture(uShade, uv);
      vec3 lit = vec3(softLight(col.r, sh.r), softLight(col.g, sh.g), softLight(col.b, sh.b));
      col = mix(col, lit, sh.a);
    }
    outColor = vec4(finish(col, p, uv, false, here.land && !here.seen), 1.0);
    return;
  }

  // ---- the nearest tiles (4x4, or 2x2 zoomed out) and their smoothing weights (and the weights' slopes)
  vec2 q = p - 0.5;
  vec2 i0 = floor(q);
  vec2 f = q - i0;
#if TAPS == 4
  ivec2 c = ivec2(i0) - 1;
  vec4 kx, dkx, ky, dky;
#else
  ivec2 c = ivec2(i0);
  vec2 kx, dkx, ky, dky;
#endif
  kernel(f.x, kx, dkx);
  kernel(f.y, ky, dky);
  int keys[N];
  float L[N], W[N], WX[N], WY[N], FADE[N], LIVE[N];
  float den = 0.0, denx = 0.0, deny = 0.0;
  for (int j = 0; j < TAPS; j++) for (int i = 0; i < TAPS; i++) {
    int k = j * TAPS + i;
    T t = tileAt(c + ivec2(i, j));
    // Keys: the owner of seen land; unseen land counts as nobody's (the mist covers it).
    keys[k] = t.seen ? t.owner : 0;
    L[k] = t.land ? 1.0 : 0.0;
    W[k] = kx[i] * ky[j];
    WX[k] = dkx[i] * ky[j];
    WY[k] = kx[i] * dky[j];
    LIVE[k] = t.live ? 1.0 : 0.0;
    FADE[k] = t.live ? 0.0 : clamp((uNow - t.time) / 120.0, 0.0, 1.0);
    den += W[k] * L[k]; denx += WX[k] * L[k]; deny += WY[k] * L[k];
  }

  // ---- land and sea: a smooth coastline from the same tiles
  vec2 landG = vec2(denx, deny);
  float landD = (den - 0.5) / max(length(landG), 1e-4) * pxPerTile;   // device px, + = inland
  vec2 toLand = length(landG) > 1e-4 ? normalize(landG) : vec2(0.0);

  // ---- territory
  if (den > 0.02) {
    int best = -1, second = -1;
    float vb = -1.0, vs = -1.0;
    vec2 gb = vec2(0.0), gs = vec2(0.0);
    float liveV = 0.0, fadeV = 0.0;
    // Most pixels sit inside one realm: skip the edge search there.
    int first = -1;
    bool same = true;
    for (int k = 0; k < N; k++) {
      if (L[k] == 0.0) continue;
      if (first < 0) first = keys[k];
      else if (keys[k] != first) { same = false; break; }
    }
    if (same) { best = first; vb = 1.0; }
    for (int k = 0; k < N; k++) {
      liveV += W[k] * L[k] * LIVE[k];
      fadeV += W[k] * L[k] * FADE[k];
      if (same || L[k] == 0.0) continue;
      int key = keys[k];
      if (key == best || key == second) continue;
      float num = 0.0, nx = 0.0, ny = 0.0;
      for (int j = 0; j < N; j++) {
        if (keys[j] != key || L[j] == 0.0) continue;
        num += W[j]; nx += WX[j]; ny += WY[j];
      }
      float v = num / den;
      vec2 g = vec2(nx * den - num * denx, ny * den - num * deny) / (den * den);
      if (v > vb) { second = best; vs = vb; gs = gb; best = key; vb = v; gb = g; }
      else if (v > vs) { second = key; vs = v; gs = g; }
    }
    liveV /= den;
    fadeV /= den;
    // Signed distance (device px) from the edge between the two strongest keys; + = inside best.
    float d = 1e6;
    if (second >= 0) d = (vb - vs) / max(length(gb - gs), 1e-4) * pxPerTile;

    float bw = clamp(0.9 + uZoom * 0.12, 1.0, 2.6) * uDpr;    // border width, device px
    float stale = 1.0 - liveV;

    for (int side = 0; side < 2; side++) {
      int id = side == 0 ? best : second;
      if (id <= 0) continue;
      float sd = side == 0 ? d : -d;                           // signed distance into this realm
      vec4 pc = palOf(id);
      vec3 rgb = pc.rgb;
      int kind = int(floor(pc.a * 255.0 + 0.5));
      // Old news keeps the owner's colour but grows paler with age.
      rgb = mix(rgb, uStaleMix, min(0.85, uStaleLift + 0.28 * fadeV) * stale);
      float fillA = mix(kind == 0 ? uLiveTribe : uLive, uStale - uStaleOld * fadeV, stale);
      if (side == 0) col = mix(mute(col, uOwnedMute * clamp(sd + 0.5, 0.0, 1.0)), rgb, fillA);
      // Border line on this realm's side of the edge.
      col = mix(col, rgb * uBorderDarken, band(sd, bw) * mix(0.95, 0.8, stale));
      // Glow: gold round your own realm, a soft light edge round countries.
      if (sd > -0.5) {
        if (kind == 2) {
          float g = exp(-max(sd, 0.0) / min(5.0 * uDpr, pxPerTile * 0.5)) * 0.55 + band(sd - bw, 1.3 * uDpr) * 0.9;
          col = mix(col, uGlowYou, clamp(g, 0.0, 1.0));
        } else if (kind == 1) {
          vec3 light = rgb + (1.0 - rgb) * 0.5;
          float g = exp(-max(sd, 0.0) / min(3.5 * uDpr, pxPerTile * 0.4)) * mix(0.55, 0.3, stale);
          col = mix(col, light, g * step(bw, sd + 0.5));
        }
      }
    }
  }

  // ---- hill shading over land and territory
  vec4 sh = texture(uShade, uv);
  vec3 lit = vec3(softLight(col.r, sh.r), softLight(col.g, sh.g), softLight(col.b, sh.b));
  col = mix(col, lit, sh.a);

  // ---- sea, with a crisp coastline (sea colour sampled a little offshore, away from the old ink)
  vec4 sea = texture(uSea, (p - toLand * 0.45) / uMapSize);
  float seaA = 1.0 - clamp(landD + 0.5, 0.0, 1.0);
  col = mix(col, sea.rgb, seaA);
  float cw = clamp(0.6 + uZoom * 0.08, 0.9, 1.8) * uDpr;
  col = mix(col, uCoast, clamp(min(landD + cw * 0.5 + 0.5, cw * 0.5 - landD + 0.5), 0.0, 1.0) * 0.9);

  outColor = vec4(finish(col, p, uv, true, false), 1.0);
}`;

/** One compiled version of the map shader and where its settings live. */
interface Program { prog: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }

/** Below this many device pixels per tile the cheaper 2x2 smoothing is used (it looks the same there). */
const LOD_PX_PER_TILE = 3;

export class MapGL {
  private gl: WebGL2RenderingContext;
  private fine: Program;
  private coarse: Program;
  private tiles: WebGLTexture;
  private pal: WebGLTexture;
  private fog: WebGLTexture;
  private tileData: Uint8Array;
  private fogData: Uint8Array;
  private keyData: Int32Array;
  private edgeA: Uint8Array;
  private edgeB: Uint8Array;
  private palData = new Uint8Array(1024 * 4);
  private paletteKey = '';
  private textures: WebGLTexture[] = [];
  private buffer: WebGLBuffer | null = null;
  private px = new Uint8Array(4);
  /** What the last frame showed; the map is only drawn again when something here changes. */
  private shown = '';
  private uploads = 0;

  static create(canvas: HTMLCanvasElement, s: ClientState, base: BaseLayers, pal: Palette): MapGL | null {
    try {
      const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
      if (!gl) return null;
      return new MapGL(gl, s, base, pal);
    } catch (e) {
      console.warn('WebGL map unavailable, using the 2D map', e);
      return null;
    }
  }

  private constructor(gl: WebGL2RenderingContext, private s: ClientState, base: BaseLayers, pal: Palette) {
    this.gl = gl;
    this.fine = this.compile(FRAG(4));
    this.coarse = this.compile(FRAG(2));
    const buf = gl.createBuffer();
    this.buffer = buf;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const m = s.map;
    this.tileData = new Uint8Array(m.size * 4);
    this.fogData = new Uint8Array(m.size);
    this.keyData = new Int32Array(m.size);
    this.edgeA = new Uint8Array(m.size);
    this.edgeB = new Uint8Array(m.size);
    this.tiles = this.texture(0, 'uTiles', gl.NEAREST, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, m.width, m.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.pal = this.texture(1, 'uPal', gl.NEAREST, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1024, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.fog = this.texture(2, 'uFog', gl.LINEAR, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, m.width, m.height, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    // The still pictures get mipmaps: zoomed out they are shrunk, and shrinking without them shimmers and is slow.
    const images: [string, HTMLCanvasElement][] = [['uPaper', base.paper], ['uShade', base.shade], ['uSea', base.sea], ['uMistTex', base.mistTexture]];
    images.forEach(([name, img], i) => {
      this.texture(3 + i, name, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
    });

    for (const pr of [this.fine, this.coarse]) {
      gl.useProgram(pr.prog);
      const u = pr.u;
      const f3 = (name: string, v: number[]) => gl.uniform3f(u[name], v[0] / 255, v[1] / 255, v[2] / 255);
      ['uTiles', 'uPal', 'uFog', 'uPaper', 'uShade', 'uSea', 'uMistTex'].forEach((name, unit) => gl.uniform1i(u[name] ?? null, unit));
      gl.uniform2f(u.uMapSize, m.width, m.height);
      gl.uniform1f(u.uLive, pal.live);
      gl.uniform1f(u.uOwnedMute, pal.ownedMute);
      gl.uniform1f(u.uUnseenMute, pal.unseenMute);
      gl.uniform1f(u.uLiveTribe, pal.liveTribe);
      gl.uniform1f(u.uStale, pal.stale);
      gl.uniform1f(u.uStaleOld, pal.staleOld);
      gl.uniform1f(u.uStaleLift, pal.staleLift);
      gl.uniform1f(u.uBorderDarken, pal.borderDarken);
      f3('uStaleMix', pal.staleMix);
      f3('uGlowYou', pal.glowYou);
      f3('uSeaDeep', pal.seaDeep);
      f3('uCoast', pal.coast);
    }
    this.upload();
    // Draw one pixel with each version now, while the start card says the map is being drawn: the
    // graphics driver finishes building a shader on its first use, which froze the first frames of a match.
    for (const pr of [this.fine, this.coarse]) {
      gl.useProgram(pr.prog);
      gl.viewport(0, 0, 1, 1);
      gl.uniform2f(pr.u.uCam, m.width / 2, m.height / 2);
      gl.uniform1f(pr.u.uZoom, 1);
      gl.uniform2f(pr.u.uView, 1, 1);
      gl.uniform1f(pr.u.uDpr, 1);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  private compile(frag: string): Program {
    const gl = this.gl;
    const prog = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]] as const) {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader');
      gl.attachShader(prog, sh);
    }
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
    const u: Program['u'] = {};
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i)!;
      u[info.name] = gl.getUniformLocation(prog, info.name);
    }
    return { prog, u };
  }

  private texture(unit: number, _name: string, minFilter: number, magFilter: number): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    this.textures.push(t);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  /** Frees the GPU memory (when another map is picked; the canvas keeps its WebGL context). */
  destroy(): void {
    const gl = this.gl;
    for (const t of this.textures) gl.deleteTexture(t);
    this.textures = [];
    if (this.buffer) gl.deleteBuffer(this.buffer);
    this.buffer = null;
    gl.deleteProgram(this.fine.prog);
    gl.deleteProgram(this.coarse.prog);
  }

  /**
   * Sends what the player knows to the GPU, for the rows that changed (all rows when none are given).
   * Updating only the changed rows matters: on the World map a full update took up to 82 ms on Cindy's Mac.
   */
  upload(rows?: [number, number]): void {
    const s = this.s, m = s.map, gl = this.gl, d = this.tileData, fog = this.fogData, W = m.width, H = m.height;
    const y0 = rows ? Math.max(0, rows[0]) : 0, y1 = rows ? Math.min(H - 1, rows[1]) : H - 1;
    if (y0 > y1) return;
    for (let t = y0 * W, end = (y1 + 1) * W; t < end; t++) {
      const land = m.terrain[t] !== SEA ? 64 : 0;
      const playable = m.terrain[t] === LAND;
      const tm = s.time[t];
      const seen = tm >= 0 || !playable;
      const o = playable && seen ? s.owner[t] : 0;
      // Our own land is always drawn bright, like live sight (Cindy, 13 Dec 2026). What we know stays
      // what we know: land we lost without hearing of it still looks like ours until news comes.
      const live = s.live[t] === 1 || (o !== 0 && o === s.you);
      const sec = seen && tm > 0 ? Math.min(65535, Math.floor(tm / 10)) : 0;
      const i = t * 4;
      d[i] = o & 255;
      d[i + 1] = ((o >> 8) & 15) | (live ? 16 : 0) | (seen ? 32 : 0) | land;
      d[i + 2] = sec & 255;
      d[i + 3] = sec >> 8;
      fog[t] = playable && !seen ? 255 : 0;
      this.keyData[t] = (o << 3) | (live ? 4 : 0) | (seen ? 2 : 0) | (land ? 1 : 0);
    }
    // Edge flags reach three rows past the change.
    const f0 = Math.max(0, y0 - 3), f1 = Math.min(H - 1, y1 + 3);
    this.markEdges(y0, y1, f0, f1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tiles);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, f0, W, f1 - f0 + 1, gl.RGBA, gl.UNSIGNED_BYTE, d, f0 * W * 4);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.fog);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, W, y1 - y0 + 1, gl.RED, gl.UNSIGNED_BYTE, fog, y0 * W);
    this.uploadPalette();
    this.uploads++;
  }

  /**
   * Flags (bit 128 of G) every tile with a change of realm, coast, sight or news within two tiles.
   * The shader draws all other pixels with a cheap path: its smoothing would find one realm there.
   * Keys changed in rows y0..y1, so the flags of rows f0..f1 are worked out again.
   */
  private markEdges(y0: number, y1: number, f0: number, f1: number): void {
    const m = this.s.map, W = m.width, H = m.height, key = this.keyData, a = this.edgeA, b = this.edgeB;
    // a: the tile differs from a neighbour. b: a within two tiles across.
    const a0 = Math.max(0, y0 - 1), a1 = Math.min(H - 1, y1 + 1);
    for (let y = a0; y <= a1; y++) {
      for (let x = 0; x < W; x++) {
        const t = y * W + x, k = key[t];
        a[t] = (x > 0 && key[t - 1] !== k) || (x + 1 < W && key[t + 1] !== k) || (y > 0 && key[t - W] !== k) || (y + 1 < H && key[t + W] !== k) ? 1 : 0;
      }
    }
    for (let y = a0; y <= a1; y++) {
      const r = y * W;
      for (let x = 0; x < W; x++) {
        let v = 0;
        for (let dx = -2; dx <= 2 && !v; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < W) v = a[r + xx];
        }
        b[r + x] = v;
      }
    }
    const d = this.tileData;
    for (let y = f0; y <= f1; y++) {
      for (let x = 0; x < W; x++) {
        let v = x < 2 || y < 2 || x >= W - 2 || y >= H - 2 ? 1 : 0;
        for (let dy = -2; dy <= 2 && !v; dy++) {
          const yy = y + dy;
          if (yy >= 0 && yy < H) v = b[yy * W + x];
        }
        const i = (y * W + x) * 4 + 1;
        d[i] = v ? d[i] | 128 : d[i] & 127;
      }
    }
  }

  private uploadPalette(): void {
    const key = [...this.s.players.keys()].join(',') + ':' + this.s.you;
    if (key === this.paletteKey) return;
    this.paletteKey = key;
    const d = this.palData;
    d.fill(0);
    for (const [id, p] of this.s.players) {
      if (id >= 1024) continue;
      d[id * 4] = p.rgb.r; d[id * 4 + 1] = p.rgb.g; d[id * 4 + 2] = p.rgb.b;
      d[id * 4 + 3] = id === this.s.you ? 2 : p.kind === 'country' ? 1 : p.kind === 'human' ? 3 : 0;
    }
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.pal);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 1, gl.RGBA, gl.UNSIGNED_BYTE, d);
  }

  /**
   * Draws the map, but only when the view, the knowledge or (twice a second) the age of old news
   * changed: a still map costs the graphics card nothing. Returns whether it drew.
   */
  draw(cam: { x: number; y: number; zoom: number }, W: number, H: number, dpr: number): boolean {
    const gl = this.gl;
    const cw = gl.canvas.width, ch = gl.canvas.height;
    const now = Math.floor(this.s.smoothTick() / 5) / 2; // seconds, in half-second steps
    const key = `${cam.x},${cam.y},${cam.zoom},${cw},${ch},${dpr},${this.uploads},${now}`;
    if (key === this.shown) return false;
    this.shown = key;
    const pr = cam.zoom * dpr < LOD_PX_PER_TILE ? this.coarse : this.fine;
    gl.viewport(0, 0, cw, ch);
    gl.useProgram(pr.prog);
    gl.uniform2f(pr.u.uCam, cam.x, cam.y);
    gl.uniform1f(pr.u.uZoom, cam.zoom);
    gl.uniform2f(pr.u.uView, W, H);
    gl.uniform1f(pr.u.uDpr, dpr);
    gl.uniform1f(pr.u.uNow, now);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (perfFlags.gpu) timed('gpu', () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.px));
    return true;
  }
}

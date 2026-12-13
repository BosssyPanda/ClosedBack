/**
 * Frame timing, for finding stutters on real laptops. Always records (it is cheap); `?perf` in the
 * address shows a small meter, and `window.__perf.report()` returns the numbers for a test script.
 * `?perf=gpu` also waits for the graphics card after each map draw, so its time counts too (slower).
 */
const params = new URLSearchParams(location.search);
/** Speed-test builds (VITE_PERF=1) always show the meter: the Claude viewer drops the address's query. */
export const PERF_ON = params.has('perf') || import.meta.env.VITE_PERF === '1';
export const perfFlags = { gpu: params.get('perf') === 'gpu', info: '' };

interface Stat { n: number; total: number; max: number }

const sections = new Map<string, Stat>();
const frameSections = new Map<string, number>();
const frames: number[] = [];
const longFrames: { at: number; ms: number; parts: Record<string, number> }[] = [];
const longTasks: { at: number; ms: number }[] = [];
let frameStart = 0;
let lastFrameEnd = 0;
let box: HTMLDivElement | null = null;
let lastShow = 0;

/** Times one piece of work inside the current frame. */
export function timed<T>(name: string, fn: () => T): T {
  const t0 = performance.now();
  try {
    return fn();
  } finally {
    const ms = performance.now() - t0;
    let s = sections.get(name);
    if (!s) { s = { n: 0, total: 0, max: 0 }; sections.set(name, s); }
    s.n++; s.total += ms; s.max = Math.max(s.max, ms);
    frameSections.set(name, (frameSections.get(name) ?? 0) + ms);
  }
}

export function frameBegin(): void {
  frameStart = performance.now();
}

export function frameEnd(): void {
  const now = performance.now();
  // Time between frames catches work done outside our own frame (messages, layout, the GPU).
  if (lastFrameEnd) {
    const gap = now - lastFrameEnd;
    frames.push(gap);
    if (frames.length > 600) frames.shift();
    if (gap > 50) {
      longFrames.push({ at: Math.round(now), ms: Math.round(gap), parts: Object.fromEntries([...frameSections].map(([k, v]) => [k, Math.round(v * 10) / 10])) });
      if (longFrames.length > 40) longFrames.shift();
    }
  }
  lastFrameEnd = now;
  frameSections.clear();
  if (PERF_ON && now - lastShow > 500) { lastShow = now; show(); }
  void frameStart;
}

if (typeof PerformanceObserver !== 'undefined') {
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        longTasks.push({ at: Math.round(e.startTime), ms: Math.round(e.duration) });
        if (longTasks.length > 40) longTasks.shift();
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch { /* not supported */ }
}

function fpsOver(ms: number): { fps: number; worst: number } {
  let sum = 0, n = 0, worst = 0;
  for (let i = frames.length - 1; i >= 0 && sum < ms; i--) { sum += frames[i]; n++; worst = Math.max(worst, frames[i]); }
  return { fps: n && sum ? Math.round((n * 1000) / sum) : 0, worst: Math.round(worst) };
}

export function report(): Record<string, unknown> {
  const out: Record<string, { avg: number; max: number; n: number }> = {};
  for (const [k, s] of sections) out[k] = { avg: Math.round((s.total / s.n) * 100) / 100, max: Math.round(s.max * 10) / 10, n: s.n };
  return { ...fpsOver(3000), sections: out, longFrames: longFrames.slice(-12), longTasks: longTasks.slice(-12) };
}

export function resetPerf(): void {
  sections.clear();
  longFrames.length = 0;
  longTasks.length = 0;
  frames.length = 0;
}

function show(): void {
  if (!box) {
    box = document.createElement('div');
    box.style.cssText = 'position:fixed;right:8px;top:52px;z-index:99;font:12px/1.3 ui-monospace,monospace;background:rgba(0,0,0,.72);color:#cfe;padding:6px 8px;border-radius:4px;pointer-events:none;white-space:pre';
    document.body.append(box);
  }
  const { fps, worst } = fpsOver(2000);
  const lines = [`${fps} fps · worst ${worst} ms${perfFlags.gpu ? ' · GPU wait on' : ''}`, perfFlags.info];
  for (const [k, s] of sections) lines.push(`${k.padEnd(10)} ${(s.total / s.n).toFixed(2).padStart(6)} avg ${s.max.toFixed(1).padStart(6)} max`);
  for (const f of longFrames.slice(-4)) lines.push(`long ${f.ms}ms: ${Object.entries(f.parts).filter(([, v]) => v >= 1).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (longTasks.length) lines.push(`tasks: ${longTasks.slice(-5).map((t) => t.ms).join(', ')} ms`);
  lines.push('P = reset, G = GPU wait');
  box.textContent = lines.join('\n');
}

(window as unknown as { __perf: unknown }).__perf = { report, reset: resetPerf };
if (PERF_ON) {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'p' || e.key === 'P') resetPerf();
    if (e.key === 'g' || e.key === 'G') perfFlags.gpu = !perfFlags.gpu;
  });
}

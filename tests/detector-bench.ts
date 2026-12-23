/** Banc de măsurători pentru detector: sintetizează interpretări din mostrele reale Salamander
 *  (cu zgomot și reverberație de cameră) și măsoară rapel, note false și latență. */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
// @ts-ignore
const src = readFileSync(new URL('../public/pitch-worklet.js', import.meta.url), 'utf8'); (0, eval)(src);
const Detector = (globalThis as any).LegatoDetector;
const SR = +(process.env.SR || 48000); const SDIR = '/tmp/claude-0/s/801629400694/scratchpad/dl/piano/Salamander';
const NAMES = ['C', 'Cs', 'D', 'Ds', 'E', 'F', 'Fs', 'G', 'Gs', 'A', 'As', 'B'];
const cache = new Map<string, Float32Array>();
function sample(midiS: number, layer: number): Float32Array {
  const name = `${NAMES[midiS % 12]}${Math.floor(midiS / 12) - 1}v${layer}`; let b = cache.get(name);
  if (!b) {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', `${SDIR}/${name}.mp3`, '-t', '6', '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
    const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength >> 2); let s = 0; while (s < f.length && Math.abs(f[s]) < 0.004) s++;
    b = f.slice(Math.max(0, s - 32)); cache.set(name, b);
  }
  return b;
}
const sampled = (m: number) => { let best = 21; for (let s = 21; s <= 108; s += 3) if (Math.abs(s - m) < Math.abs(best - m)) best = s; return best; };
let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
interface Ev { t: number; midi: number; layer: number; dur: number }
function render(evs: Ev[], total: number, opts = { noise: 0.0015, reverb: true, gain: 0.25 }): Float32Array {
  const out = new Float32Array(Math.ceil(total * SR));
  for (const e of evs) {
    const sm = sampled(e.midi), buf = sample(sm, e.layer), rate = Math.pow(2, (e.midi - sm) / 12), o = Math.round(e.t * SR), len = Math.round(e.dur * SR);
    for (let i = 0; i < len && o + i < out.length; i++) {
      const p = i * rate, j = p | 0; if (j + 1 >= buf.length) break;
      let env = 1; const relS = len - i; if (relS < SR * 0.12) env = relS / (SR * 0.12);
      out[o + i] += (buf[j] + (buf[j + 1] - buf[j]) * (p - j)) * env * opts.gain;
    }
  }
  if (opts.reverb) { // reflexii timpurii simple (cameră mică)
    const taps = [[0.011, 0.35], [0.019, 0.28], [0.031, 0.2], [0.047, 0.14], [0.071, 0.09]]; const dry = out.slice();
    for (const [d, g] of taps) { const k = Math.round(d * SR); for (let i = k; i < out.length; i++) out[i] += dry[i - k] * g; }
  }
  for (let i = 0; i < out.length; i++) out[i] += (rnd() + rnd() + rnd() - 1.5) * opts.noise;
  return out;
}
interface Res { exp: number; hit: number; fp: number; lat: number[] }
function run(evs: Ev[], total: number, useExpected: boolean, expectOverride?: number[]): { on: { t: number; midi: number; conf: number }[] } {
  const audio = render(evs, total); const det = new Detector(SR);
  if (useExpected) det.setExpected(expectOverride ?? [...new Set(evs.map(e => e.midi))]);
  const on: { t: number; midi: number; conf: number }[] = [];
  const pre = new Float32Array(128); for (let i = 0; i < 300; i++) { for (let j = 0; j < 128; j++) pre[j] = (rnd() + rnd() + rnd() - 1.5) * 0.0015; det.push(pre); }
  const tOff = det.samples / SR;
  for (let i = 0; i + 128 <= audio.length; i += 128) { const r = det.push(audio.subarray(i, i + 128)); if (r) for (const x of r) for (const o of x.onsets) on.push({ t: x.t - tOff, midi: o.midi, conf: o.conf }); }
  return { on };
}
function score(evs: Ev[], on: { t: number; midi: number; conf: number }[], r: Res, verbose = false) {
  const used = new Set<number>();
  for (const e of evs) {
    r.exp++; const i = on.findIndex((o, j) => !used.has(j) && o.midi === e.midi && o.t > e.t - 0.03 && o.t < e.t + 0.25);
    if (i >= 0) { used.add(i); r.hit++; r.lat.push((on[i].t - e.t) * 1000); } else if (verbose) console.log('   ratat', e.midi, 'la', e.t.toFixed(2), 'din', evs.filter(x => Math.abs(x.t - e.t) < 0.02).map(x => x.midi + 'v' + x.layer).join('+'));
  }
  on.forEach((o, j) => { if (!used.has(j)) { r.fp++; if (verbose) console.log('   fals', o.midi, 'la', o.t.toFixed(2), 'conf', o.conf.toFixed(2), 'cântate', [...new Set(evs.map(x => x.midi))].join(',')); } });
}
const layers = [5, 8, 11, 14]; const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
const mk = (): Res => ({ exp: 0, hit: 0, fp: 0, lat: [] });
const rep = (name: string, r: Res) => { const l = [...r.lat].sort((a, b) => a - b); const row = { test: name, note: r.exp, detectate: r.hit, rapel: +(100 * r.hit / r.exp).toFixed(1), false: r.fp, latMed: +(l[l.length >> 1] ?? 0).toFixed(0), latP90: +(l[Math.floor(l.length * 0.9)] ?? 0).toFixed(0) }; console.log(JSON.stringify(row)); return row; };
const V = !!process.env.V; const rows: any[] = [];
const ONLY = process.env.ONLY ? +process.env.ONLY : 0; let tn = 0; const T = () => { tn = (tn % 6) + 1; return !ONLY || ONLY === tn; };
for (const useExp of (process.env.EXP ? [true] : [false, true])) {
  console.log(useExp ? '== cu note așteptate (mod de învățare) ==' : '== recunoaștere oarbă (mod liber) ==');
  let r = mk();
  if (T()) { // 1. note individuale, toată claviatura utilă
  for (let m = 28; m <= 100; m++) for (const ly of [m % 2 ? 5 : 11]) { const evs = [{ t: 0.5, midi: m, layer: ly, dur: 0.9 }]; score(evs, run(evs, 1.6, useExp).on, r, V); }
  rows.push({ mod: useExp, ...rep('note individuale (Mi1–Mi7)', r) });
  }
  r = mk(); if (T()) { // 2. două note simultane
  for (let i = 0; i < 80; i++) { const a = 40 + Math.floor(rnd() * 44), iv = pick([3, 4, 5, 7, 8, 9, 12, 12, 15, 16, 19]); const evs = [{ t: 0.5, midi: a, layer: pick(layers), dur: 1 }, { t: 0.5, midi: a + iv, layer: pick(layers), dur: 1 }]; score(evs, run(evs, 1.7, useExp).on, r, V); }
  rows.push({ mod: useExp, ...rep('două note simultane', r) });
  }
  r = mk(); if (T()) { // 3. acorduri de trei note
  for (let i = 0; i < 70; i++) { const a = 45 + Math.floor(rnd() * 36), ch = pick([[0, 4, 7], [0, 3, 7], [0, 5, 9], [0, 3, 8], [0, 4, 9], [0, 7, 12]]); const evs = ch.map(c => ({ t: 0.5, midi: a + c, layer: pick(layers), dur: 1.1 })); score(evs, run(evs, 1.8, useExp).on, r, V); }
  rows.push({ mod: useExp, ...rep('acorduri de trei note', r) });
  }
  r = mk(); if (T()) { // 4. ambele mâini: bas + acord/melodie
  for (let i = 0; i < 60; i++) { const b = 33 + Math.floor(rnd() * 15), a = 60 + Math.floor(rnd() * 20); const evs = [{ t: 0.5, midi: b, layer: pick([5, 8]), dur: 1.2 }, { t: 0.5, midi: b + pick([7, 12]), layer: 5, dur: 1.2 }, { t: 0.5, midi: a, layer: pick([8, 11]), dur: 1.2 }, { t: 0.5, midi: a + pick([3, 4, 8, 9]), layer: 11, dur: 1.2 }]; score(evs, run(evs, 1.9, useExp).on, r, V); }
  rows.push({ mod: useExp, ...rep('ambele mâini (4 note)', r) });
  }
  r = mk(); if (T()) { // 5. note repetate rapid
  for (let i = 0; i < 40; i++) { const m = 48 + Math.floor(rnd() * 36); const evs = [0, 1, 2, 3, 4].map(j => ({ t: 0.4 + j * 0.22, midi: m, layer: pick(layers), dur: 0.2 })); score(evs, run(evs, 2, useExp).on, r, V); }
  rows.push({ mod: useExp, ...rep('note repetate (4,5/s)', r) });
  }
  r = mk(); if (T()) { // 6. melodie peste note ținute (pedală)
  for (let i = 0; i < 40; i++) { const b = 40 + Math.floor(rnd() * 10); const evs: Ev[] = [{ t: 0.3, midi: b, layer: 11, dur: 3 }, { t: 0.3, midi: b + 7, layer: 8, dur: 3 }, { t: 0.3, midi: b + 16, layer: 8, dur: 3 }]; let m = 67 + Math.floor(rnd() * 10); for (let j = 0; j < 6; j++) { evs.push({ t: 0.7 + j * 0.3, midi: m, layer: pick(layers), dur: 2.5 - j * 0.3 }); m += pick([-4, -3, -2, 2, 3, 4, 5]); } score(evs, run(evs, 3.2, useExp).on, r, V); }
  rows.push({ mod: useExp, ...rep('melodie cu pedală (rezonanță)', r) }); }
}
// 7. acceptare falsă: se așteaptă X, dar se cântă altă notă
{ let fa = 0, n = 0; const byIv: Record<string, number> = {}; for (let i = 0; i < 100; i++) { const x = 45 + Math.floor(rnd() * 40), y = x + pick([-12, -7, -5, -2, -1, 1, 2, 5, 7, 12]); const evs = [{ t: 0.5, midi: y, layer: pick(layers), dur: 1 }]; const on = run(evs, 1.6, true, [x]).on; n++; if (on.some(o => o.midi === x)) { fa++; byIv[y - x] = (byIv[y - x] || 0) + 1; } }
  console.log(JSON.stringify({ test: 'acceptare falsă a notei așteptate când se cântă altă notă', încercări: n, acceptateGreșit: fa, procent: +(100 * fa / n).toFixed(1), peInterval: byIv })); rows.push({ test: 'acceptare falsă', n, fa }); }
// 8. liniște/zgomot: nicio notă falsă
{ const on = run([], 6, false).on; console.log(JSON.stringify({ test: 'doar zgomot de fond 6 s', noteFalse: on.length })); }
if (!existsSync('tests/out')) mkdirSync('tests/out'); writeFileSync('tests/out/detector-bench.json', JSON.stringify({ sr: SR, date: new Date().toISOString(), rows }, null, 1));

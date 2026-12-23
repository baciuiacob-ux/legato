import { readFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
(0, eval)(readFileSync('public/pitch-worklet.js', 'utf8')); const D = (globalThis as any).LegatoDetector; const SR = 48000;
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', '/tmp/claude-0/s/801629400694/scratchpad/dl/piano/Salamander/' + (process.argv[2] || 'C4v8') + '.mp3', '-t', '2', '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
const f = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength >> 2); const det = new D(SR); const a = new Float32Array(SR * 3);
a.set(f.subarray(0, Math.min(f.length, a.length - 48000)).map(x => x * 0.25), 48000);
for (let i = 0; i < a.length; i++) a[i] += (Math.random() + Math.random() + Math.random() - 1.5) * 0.0015;
for (let i = 0; i + 128 <= a.length; i += 128) {
  const r = det.push(a.subarray(i, i + 128)); if (!r) continue;
  for (const x of r) {
    if (process.env.SEL && x.t > 1.0 && x.t < 1.25) console.log(x.t.toFixed(3), 'sel', det.lastSel.map((c: any) => `${c.k + 21}:${c.s.toFixed(3)}`).join(' '), 'pk', x.peaks, 'flux', x.flux.toFixed(1), det.fluxAvg.toFixed(1));
    if (x.onsets.length) console.log(x.t.toFixed(3), x.onsets.map((o: any) => `${o.midi}${o.re ? 'r' : ''}(${o.conf.toFixed(2)},a${o.amp.toExponential(1)})`).join(' '), 'act', x.active.join(','));
  }
}

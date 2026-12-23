/** Simulare aliniată în timp: pentru fiecare pas se știe momentul atacului din înregistrare; se măsoară dacă toate
 *  notele pasului sunt recunoscute înainte de pasul următor (prima lovitură) și câte note neașteptate apar. */
import { readFileSync } from 'node:fs';
(0, eval)(readFileSync('public/pitch-worklet.js', 'utf8')); const D = (globalThis as any).LegatoDetector;
const [wav, hands, nSeg] = [process.argv[2], process.argv[3] || 'R', +(process.argv[4] || 2)]; const buf = readFileSync(wav); const pcm = new Int16Array(buf.buffer, buf.byteOffset + 44, (buf.length - 44) >> 1); const a = Float32Array.from(pcm, v => v / 32768);
const song = JSON.parse(readFileSync('public/songs/fur-elise.json', 'utf8')); const t1 = song.segments[nSeg - 1].t1; const notes = song.notes.filter((n: any) => n.t < t1 && (hands === 'both' || (hands === 'R' ? n.hand === 1 : n.hand === 0)));
const steps: number[][] = []; let lt = -9; for (const n of notes) { if (n.t - lt < 0.035) steps[steps.length - 1].push(n.midi); else steps.push([n.midi]); lt = n.t; }
const LEAD = 6, GAP = +(process.env.GAP || 0.8); const det = new D(48000); let cur = -1; let pend = new Set<number>(); let ok = 0, wrong = 0; const miss: string[] = []; const lat: number[] = [];
for (let i = 0; i + 128 <= a.length; i += 128) {
  const t = i / 48000; const si = Math.floor((t - LEAD + 0.05) / GAP);
  if (si !== cur && si >= 0 && si <= steps.length) { if (cur >= 0 && cur < steps.length) { if (pend.size) miss.push(`${cur}:[${steps[cur]}] lipsă ${[...pend]}`); else ok++; } cur = si; if (si < steps.length) { pend = new Set(steps[si]); det.setExpected([...steps[si], ...(steps[si + 1] || [])]); } }
  const r = det.push(a.subarray(i, i + 128)); if (!r || cur < 0 || cur >= steps.length) continue;
  for (const x of r) for (const o of x.onsets) { if (pend.has(o.midi)) { pend.delete(o.midi); if (!pend.size) lat.push(x.t - (LEAD + cur * GAP)); } else if (!steps[cur].includes(o.midi) && o.conf >= 0.6) { wrong++; if (process.env.V) console.log(`  neașteptat ${o.midi} conf ${o.conf.toFixed(2)} la pasul ${cur} [${steps[cur]}]`); } }
}
lat.sort((x, y) => x - y);
console.log(`pași recunoscuți la prima lovitură: ${ok}/${steps.length}; note neașteptate (conf ≥ 0,6): ${wrong}; latență mediană ${(lat[lat.length >> 1] * 1000).toFixed(0)} ms`); if (miss.length) console.log('ratați: ' + miss.join(' | '));

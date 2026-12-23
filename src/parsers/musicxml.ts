import { unzipSync, strFromU8 } from 'fflate';
import type { RawNote, RawScore } from './midi.ts';

/** Despachetează .mxl (MusicXML comprimat) și întoarce documentul XML principal. */
export function unpackMxl(buf: ArrayBuffer): string {
  const files = unzipSync(new Uint8Array(buf));
  let root = '';
  const c = files['META-INF/container.xml'];
  if (c) { const m = /full-path="([^"]+)"/.exec(strFromU8(c)); if (m) root = m[1]; }
  if (!root) root = Object.keys(files).find(f => /\.(musicxml|xml)$/i.test(f) && !f.startsWith('META-INF')) ?? '';
  if (!files[root]) throw new Error('Arhiva MXL nu conține o partitură MusicXML.');
  return strFromU8(files[root]);
}

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Parser MusicXML (score-partwise): note, legături, acorduri, voci, portative, digitație, tempo. */
export function parseMusicXml(xml: string): RawScore {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Fișierul MusicXML nu poate fi citit.');
  if (!doc.querySelector('score-partwise')) throw new Error('Este acceptat doar formatul MusicXML „score-partwise”.');
  const txt = (el: Element | null, sel: string) => el?.querySelector(sel)?.textContent?.trim() ?? '';
  const title = txt(doc.documentElement, 'work-title') || txt(doc.documentElement, 'movement-title') || undefined;
  const composer = doc.querySelector('creator[type="composer"]')?.textContent?.trim();
  const notes: RawNote[] = []; const beats: number[] = []; let bpb = 4; let firstTempo = 0;
  const parts = [...doc.querySelectorAll('score-partwise > part')];
  // Tempo-ul se ia din prima parte; toate părțile împart aceeași axă a timpului.
  const tempoAt: { q: number; bpm: number }[] = [];
  parts.forEach((part, pi) => {
    let div = 1, q = 0; // q = poziția în pătrimi
    const ties = new Map<string, RawNote & { q0: number; qd: number }>();
    const local: (RawNote & { q0: number; qd: number })[] = [];
    let lastStart = 0;
    for (const meas of part.querySelectorAll(':scope > measure')) {
      const mStart = q; let mMax = q;
      for (const el of meas.children) {
        const tag = el.tagName;
        if (tag === 'attributes') {
          const dv = txt(el, 'divisions'); if (dv) div = +dv;
          const b = txt(el, 'time > beats'), bt = txt(el, 'time > beat-type');
          if (b && pi === 0 && !beats.length) bpb = +b * (bt === '8' && +b % 3 === 0 ? 1 : 1);
        } else if (tag === 'direction' || tag === 'sound') {
          const s = tag === 'sound' ? el : el.querySelector('sound');
          const tp = s?.getAttribute('tempo'); if (tp && pi === 0) tempoAt.push({ q, bpm: +tp });
        } else if (tag === 'backup') q -= +txt(el, 'duration') / div;
        else if (tag === 'forward') q += +txt(el, 'duration') / div;
        else if (tag === 'note') {
          const dur = +(txt(el, 'duration') || 0) / div; const chord = !!el.querySelector(':scope > chord');
          const grace = !!el.querySelector(':scope > grace');
          const start = chord ? lastStart : q;
          if (!el.querySelector(':scope > rest') && !grace) {
            const st = txt(el, 'pitch > step'), oc = +txt(el, 'pitch > octave'), al = +(txt(el, 'pitch > alter') || 0);
            const midi = (oc + 1) * 12 + STEP[st] + al; const staff = +(txt(el, 'staff') || 1);
            const key = `${staff}:${midi}`;
            const tieStop = !!el.querySelector(':scope > tie[type="stop"]'), tieStart = !!el.querySelector(':scope > tie[type="start"]');
            const fg = +txt(el, 'notations fingering') || undefined;
            if (tieStop && ties.has(key)) { const n = ties.get(key)!; n.qd = start + dur - n.q0; if (!tieStart) ties.delete(key); }
            else {
              const n = { midi, t: 0, d: 0, v: 0.62, track: pi, ch: 0, staff: parts.length > 1 ? pi + 1 : staff, finger: fg, q0: start, qd: dur };
              local.push(n); if (tieStart) ties.set(key, n);
            }
          }
          if (!chord) { lastStart = q; if (!grace) q += dur; }
          mMax = Math.max(mMax, q);
        }
      }
      q = Math.max(mMax, q); if (q === mStart) q = mStart; // măsuri goale
    }
    (notes as any[]).push(...local);
  });
  tempoAt.sort((a, b) => a.q - b.q); if (!tempoAt.length || tempoAt[0].q > 0) tempoAt.unshift({ q: 0, bpm: tempoAt[0]?.bpm ?? 100 });
  firstTempo = tempoAt[0].bpm;
  const qSec = (q: number) => { let s = 0, pq = 0, bpm = tempoAt[0].bpm; for (const t of tempoAt) { if (t.q >= q) break; s += (t.q - pq) * 60 / bpm; pq = t.q; bpm = t.bpm; } return s + (q - pq) * 60 / bpm; };
  let maxQ = 0;
  for (const n of notes as any[]) { n.t = qSec(n.q0); n.d = Math.max(0.05, qSec(n.q0 + n.qd) - n.t); maxQ = Math.max(maxQ, n.q0 + n.qd); delete n.q0; delete n.qd; }
  for (let b = 0; b <= maxQ + 1; b++) beats.push(qSec(b));
  return { title, composer, notes, beats, beatsPerBar: bpb, tempo: Math.round(firstTempo), trackNames: [], pedal: [] };
}

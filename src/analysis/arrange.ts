/** Analiză muzicală: separarea mâinilor, digitație, segmentare pe fraze, tonalitate, dificultate, variante. */
import type { Note, Segment, Song, Hand } from '../core/types.ts';
import type { RawScore, RawNote } from '../parsers/midi.ts';
import { isBlack, slug, clamp } from '../core/util.ts';

const EPS = 0.035; // note considerate simultane

export function groupByOnset<T extends { t: number }>(notes: T[], eps = EPS): T[][] {
  const out: T[][] = []; let cur: T[] = [];
  for (const n of notes) { if (cur.length && n.t - cur[0].t > eps) { out.push(cur); cur = []; } cur.push(n); }
  if (cur.length) out.push(cur); return out;
}

/** Atribuie fiecare notă unei mâini. Folosește portativele/pistele dacă există, altfel poziția pe claviatură. */
export function splitHands(raw: RawNote[]): Hand[] {
  const keyOf = (n: RawNote) => n.staff != null ? `s${n.staff}` : `t${n.track}:${n.ch}`;
  const groups = new Map<string, { sum: number; n: number }>();
  for (const n of raw) { const g = groups.get(keyOf(n)) ?? { sum: 0, n: 0 }; g.sum += n.midi; g.n++; groups.set(keyOf(n), g); }
  if (groups.size >= 2) {
    const arr = [...groups.entries()].map(([k, g]) => ({ k, mean: g.sum / g.n, n: g.n })).sort((a, b) => a.mean - b.mean);
    // două grupuri: cel grav = stânga; mai multe: tăietura la cel mai mare salt de registru
    let cut = 1, best = -1; for (let i = 1; i < arr.length; i++) { const gap = arr[i].mean - arr[i - 1].mean; if (gap > best) { best = gap; cut = i; } }
    const left = new Set(arr.slice(0, cut).map(a => a.k));
    if (best > 3) return raw.map(n => (left.has(keyOf(n)) ? 0 : 1));
  }
  // o singură pistă: urmărește centrul fiecărei mâini
  let cL = 48, cR = 67; const out: Hand[] = new Array(raw.length);
  const idx = raw.map((_, i) => i).sort((a, b) => raw[a].t - raw[b].t || raw[a].midi - raw[b].midi);
  const grp = groupByOnset(idx.map(i => ({ t: raw[i].t, i })));
  for (const g of grp) {
    const ps = g.map(x => raw[x.i].midi); const lo = Math.min(...ps), hi = Math.max(...ps);
    for (const x of g) {
      const m = raw[x.i].midi; let h: Hand = Math.abs(m - cL) < Math.abs(m - cR) ? 0 : 1;
      if (hi - lo > 14) h = m - lo < hi - m ? 0 : 1; // acord prea larg pentru o mână
      out[x.i] = h;
    }
    const l = g.filter(x => out[x.i] === 0).map(x => raw[x.i].midi), r = g.filter(x => out[x.i] === 1).map(x => raw[x.i].midi);
    if (l.length) cL = cL * 0.7 + (l.reduce((a, b) => a + b) / l.length) * 0.3;
    if (r.length) cR = cR * 0.7 + (r.reduce((a, b) => a + b) / r.length) * 0.3;
    if (cR - cL < 7) { cR += 2; cL -= 2; }
  }
  return out;
}

const CHORD_FING: Record<number, (span: number) => number[]> = {
  2: s => s <= 2 ? [2, 3] : s <= 4 ? [1, 3] : s <= 7 ? [1, 4] : [1, 5],
  3: s => s <= 7 ? [1, 3, 5] : [1, 2, 5],
  4: () => [1, 2, 3, 5],
  5: () => [1, 2, 3, 4, 5],
};

/** Digitație ergonomică prin programare dinamică (cost de întindere, treceri de police, clape negre). */
export function assignFingering(notes: Note[]) {
  for (const hand of [0, 1] as Hand[]) {
    const hn = notes.filter(n => n.hand === hand && !n.finger);
    if (!hn.length) continue;
    const all = notes.filter(n => n.hand === hand);
    const groups = groupByOnset(all);
    const sign = hand === 1 ? 1 : -1;
    // element DP: nota conducătoare + degete permise
    const lead = groups.map(g => { const s = [...g].sort((a, b) => a.midi - b.midi); return hand === 1 ? s[s.length - 1] : s[0]; });
    const allowed: number[][] = groups.map(g => {
      if (g.length === 1) return g[0].finger ? [g[0].finger] : [1, 2, 3, 4, 5];
      const s = [...g].sort((a, b) => (a.midi - b.midi) * sign);
      const span = Math.abs(s[s.length - 1].midi - s[0].midi);
      const f = (CHORD_FING[Math.min(5, s.length)] ?? CHORD_FING[5])(span);
      s.forEach((n, i) => { if (!n.finger) n.finger = f[Math.min(i, f.length - 1)]; });
      return [hand === 1 ? s[s.length - 1].finger! : s[0].finger!];
    });
    const cost = (f1: number, p1: number, f2: number, p2: number, gap: number) => {
      const iv = (p2 - p1) * sign; const df = f2 - f1; let c = 0;
      if (iv === 0) return df === 0 ? 0 : 1.2;
      if (df === 0) return 3 + Math.abs(iv) * 0.6;
      if (gap > 0.6) return Math.abs(iv - 2 * df) * 0.15; // după pauză mâna se poate repoziționa
      if (Math.sign(iv) !== Math.sign(df)) {
        const under = iv > 0 && f2 === 1 && f1 >= 2 && f1 <= 4, over = iv < 0 && f1 === 1 && f2 >= 2 && f2 <= 4;
        c += under || over ? 1.6 + Math.max(0, Math.abs(iv) - 2) : 9;
      } else {
        const ideal = Math.abs(df) * 2; const stretch = Math.abs(Math.abs(iv) - ideal);
        c += stretch * (Math.abs(iv) > Math.abs(df) * 4 ? 1.4 : 0.55);
      }
      return c;
    };
    const keyCost = (f: number, p: number) => (isBlack(p) && (f === 1 || f === 5) ? 1.1 : 0) + (f === 4 ? 0.15 : 0);
    const N = lead.length; const dp: number[][] = []; const bp: number[][] = [];
    for (let i = 0; i < N; i++) {
      dp.push([1e9, 1e9, 1e9, 1e9, 1e9, 1e9]); bp.push([0, 0, 0, 0, 0, 0]);
      for (const f of allowed[i]) {
        if (i === 0) { dp[i][f] = keyCost(f, lead[i].midi); continue; }
        const gap = lead[i].t - (lead[i - 1].t + lead[i - 1].d);
        for (const g of allowed[i - 1]) {
          const c = dp[i - 1][g] + cost(g, lead[i - 1].midi, f, lead[i].midi, gap) + keyCost(f, lead[i].midi);
          if (c < dp[i][f]) { dp[i][f] = c; bp[i][f] = g; }
        }
      }
    }
    let f = 1; for (let k = 1; k <= 5; k++) if (dp[N - 1][k] < dp[N - 1][f]) f = k;
    for (let i = N - 1; i >= 0; i--) { if (groups[i].length === 1 && !groups[i][0].finger) groups[i][0].finger = f; f = bp[i][f] || f; }
  }
}

/** Segmentare pe fraze muzicale de ~5–10 s: taie la respirații (pauze, note lungi), de preferință pe început de măsură. */
export function segmentSong(notes: Note[], beats: number[], bpb: number, duration: number): Segment[] {
  const mel = notes.filter(n => n.hand === 1); const src = mel.length > 8 ? mel : notes;
  const onsets = [...new Set(src.map(n => +n.t.toFixed(3)))].sort((a, b) => a - b);
  const iois = onsets.slice(1).map((t, i) => t - onsets[i]).sort((a, b) => a - b);
  const med = iois[Math.floor(iois.length / 2)] || 0.5;
  const first = notes.length ? notes[0].t : 0;
  const cands = beats.map((t, i) => {
    if (t <= first + 1 || t >= duration - 1.5) return null;
    let prev = -1, next = -1; // onset-uri de melodie în jurul timpului
    for (const o of onsets) { if (o < t - 0.02) prev = o; else { next = o; break; } }
    const gap = prev >= 0 && next >= 0 ? (next - prev) / med : 1;
    const onBeat = next >= 0 && Math.abs(next - t) < 0.04 ? 1 : 0;
    const allOn = notes.some(n => Math.abs(n.t - t) < 0.04) ? 0.5 : 0;
    return { t, score: (i % bpb === 0 ? 2 : 0) + Math.min(3, gap) + onBeat + allOn };
  }).filter(Boolean) as { t: number; score: number }[];
  const cuts: number[] = [0]; let last = 0;
  for (;;) {
    if (duration - last <= 11) break;
    const win = cands.filter(c => c.t - last >= 4.5 && c.t - last <= 10.5 && duration - c.t >= 3);
    let pick: number;
    if (win.length) { win.sort((a, b) => (b.score - Math.abs(b.t - last - 7.5) * 0.25) - (a.score - Math.abs(a.t - last - 7.5) * 0.25)); pick = win[0].t; }
    else { const nx = cands.find(c => c.t - last > 10.5); pick = nx ? nx.t : last + 8; if (pick >= duration - 2) break; }
    cuts.push(pick); last = pick;
  }
  cuts.push(duration + 0.01);
  const segs: Segment[] = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    if (!notes.some(n => n.t >= cuts[i] - 0.02 && n.t < cuts[i + 1] - 0.02)) continue;
    segs.push({ id: segs.length, t0: Math.max(0, cuts[i] - 0.02), t1: cuts[i + 1] - 0.02, name: `Fragmentul ${segs.length + 1}` });
  }
  if (!segs.length) segs.push({ id: 0, t0: 0, t1: duration, name: 'Fragmentul 1' });
  segs[0].t0 = 0; segs[segs.length - 1].t1 = duration + 0.01;
  for (let i = 1; i < segs.length; i++) segs[i].t0 = segs[i - 1].t1;
  return segs;
}

const KS_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KS_MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const KEY_NAMES = ['Do', 'Re♭', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
export function estimateKey(notes: { midi: number; d: number }[]): string {
  const pc = new Array(12).fill(0); for (const n of notes) pc[n.midi % 12] += Math.min(2, n.d);
  let best = -2, name = 'Do major';
  const corr = (prof: number[], r: number) => { let mx = 0, my = 0; for (let i = 0; i < 12; i++) { mx += prof[i]; my += pc[i]; } mx /= 12; my /= 12; let a = 0, b = 0, c = 0; for (let i = 0; i < 12; i++) { const x = prof[i] - mx, y = pc[(i + r) % 12] - my; a += x * y; b += x * x; c += y * y; } return a / Math.sqrt(b * c || 1); };
  for (let r = 0; r < 12; r++) { const M = corr(KS_MAJ, r), m = corr(KS_MIN, r); if (M > best) { best = M; name = `${KEY_NAMES[r]} major`; } if (m > best) { best = m; name = `${KEY_NAMES[r]} minor`; } }
  return name;
}

export function estimateDifficulty(notes: Note[], duration: number): number {
  if (!notes.length) return 1;
  const nps = notes.length / Math.max(1, duration);
  const both = notes.some(n => n.hand === 0) && notes.some(n => n.hand === 1) ? 0.6 : 0;
  const groups = groupByOnset(notes); const poly = notes.length / groups.length;
  let leaps = 0; for (const h of [0, 1]) { const hn = notes.filter(n => n.hand === h); for (let i = 1; i < hn.length; i++) if (Math.abs(hn[i].midi - hn[i - 1].midi) > 12 && hn[i].t - hn[i - 1].t < 0.5) leaps++; }
  const score = nps * 0.42 + both + (poly - 1) * 0.8 + (leaps / notes.length) * 6;
  return clamp(Math.round(score * 0.75 + 0.6), 1, 5);
}

/** Dă expresivitate când fișierul are intensități plate: melodia cântă, acompaniamentul rămâne discret, frazele respiră. */
export function shapeDynamics(notes: Note[], segs: Segment[]) {
  const vs = notes.map(n => n.v); const mean = vs.reduce((a, b) => a + b, 0) / vs.length;
  const sd = Math.sqrt(vs.reduce((a, b) => a + (b - mean) ** 2, 0) / vs.length);
  if (sd > 0.045) return;
  for (const g of groupByOnset(notes)) {
    const r = g.filter(n => n.hand === 1).sort((a, b) => b.midi - a.midi), l = g.filter(n => n.hand === 0).sort((a, b) => a.midi - b.midi);
    r.forEach((n, i) => (n.v = i === 0 ? 0.68 : 0.5)); l.forEach((n, i) => (n.v = i === 0 ? 0.5 : 0.42));
  }
  for (const s of segs) for (const n of notes) if (n.t >= s.t0 && n.t < s.t1) { const x = (n.t - s.t0) / (s.t1 - s.t0); n.v = clamp(n.v * (0.9 + 0.2 * Math.sin(Math.PI * clamp(x, 0, 1))), 0.15, 1); }
}

export interface BuildOpts { id?: string; title?: string; composer?: string; category?: string; tips?: string[]; hue?: number; license?: string; source?: string; custom?: boolean; trimStart?: boolean; swapHands?: boolean }

/** Transformă o partitură brută (MIDI/MusicXML) într-o melodie LEGATO completă. */
export function buildSong(raw: RawScore, o: BuildOpts = {}): Song {
  if (!raw.notes.length) throw new Error('Fișierul nu conține note.');
  const idx = raw.notes.map((_, i) => i).sort((a, b) => raw.notes[a].t - raw.notes[b].t || raw.notes[a].midi - raw.notes[b].midi);
  const sorted = idx.map(i => raw.notes[i]).filter(n => n.midi >= 21 && n.midi <= 108);
  let hands = splitHands(sorted); if (o.swapHands) hands = hands.map(h => (1 - h) as Hand);
  const t0 = sorted[0].t; const shift = t0 > 0.6 ? t0 - 0.5 : 0; // elimină tăcerea inițială lungă
  // elimină dublurile (aceeași notă, același moment)
  const seen = new Set<string>(); const notes: Note[] = [];
  sorted.forEach((n, i) => {
    const k = `${n.midi}:${n.t.toFixed(2)}`; if (seen.has(k)) return; seen.add(k);
    notes.push({ id: notes.length, midi: n.midi, t: +(n.t - shift).toFixed(4), d: +n.d.toFixed(4), v: +clamp(n.v, 0.1, 1).toFixed(3), hand: hands[i], finger: n.finger });
  });
  const duration = +Math.max(...notes.map(n => n.t + n.d)).toFixed(3);
  const beats = raw.beats.map(b => +(b - shift).toFixed(4)).filter(b => b >= -0.001 && b <= duration + 0.5);
  const segments = segmentSong(notes, beats, raw.beatsPerBar, duration);
  shapeDynamics(notes, segments); assignFingering(notes);
  const title = o.title ?? raw.title ?? 'Melodie importată';
  let hue = o.hue ?? 0; if (o.hue == null) for (const c of title) hue = (hue * 31 + c.charCodeAt(0)) % 360;
  return {
    format: 'legato-song/1', id: o.id ?? slug(title), title, composer: o.composer ?? raw.composer ?? 'Necunoscut',
    category: o.category ?? 'Importate', difficulty: estimateDifficulty(notes, duration), tempo: raw.tempo, key: estimateKey(notes),
    duration, beats, beatsPerBar: raw.beatsPerBar, notes, segments, tips: o.tips ?? [], hue, license: o.license, source: o.source, custom: o.custom,
  };
}

export type Level = 'incepator' | 'intermediar' | 'original';
export const LEVEL_LABEL: Record<Level, string> = { incepator: 'Începător', intermediar: 'Intermediar', original: 'Original' };

/** Variante de dificultate derivate automat din original — nu se adaugă nicio notă, doar se rărește textura. */
export function makeVariant(song: Song, level: Level): Song {
  if (level === 'original') return song;
  const keep = new Set<number>(); const beatLen = song.beats.length > 1 ? song.beats[1] - song.beats[0] : 0.5;
  const R = groupByOnset(song.notes.filter(n => n.hand === 1)), L = groupByOnset(song.notes.filter(n => n.hand === 0));
  if (level === 'incepator') {
    for (const g of R) keep.add(g.reduce((a, b) => (b.midi > a.midi ? b : a)).id); // doar linia melodică
    let lastT = -9;
    for (const g of L) { // un singur bas pe timp
      const low = g.reduce((a, b) => (b.midi < a.midi ? b : a));
      const onBeat = song.beats.some(b => Math.abs(b - low.t) < 0.05);
      if (onBeat && low.t - lastT >= beatLen * 1.9) { keep.add(low.id); lastT = low.t; }
    }
  } else {
    for (const g of R) [...g].sort((a, b) => b.midi - a.midi).slice(0, 2).forEach(n => keep.add(n.id));
    for (const g of L) { const s = [...g].sort((a, b) => a.midi - b.midi); keep.add(s[0].id); if (s.length > 1) keep.add(s[s.length - 1].id); }
  }
  const notes = song.notes.filter(n => keep.has(n.id)).map((n, i) => ({ ...n, id: i, finger: undefined as number | undefined }));
  if (level === 'incepator') { // basul ține până la următorul bas (max. 2 timpi)
    const l = notes.filter(n => n.hand === 0); l.forEach((n, i) => { const nx = l[i + 1]; n.d = Math.min(nx ? nx.t - n.t - 0.02 : n.d, Math.max(n.d, beatLen * 2)); if (n.d < 0.1) n.d = 0.1; });
  }
  assignFingering(notes);
  return { ...song, notes, difficulty: Math.max(1, song.difficulty - (level === 'incepator' ? 2 : 1)), variant: level };
}

/** Validează și normalizează un JSON în formatul propriu LEGATO (note minime: midi, t, d). */
export function songFromJson(obj: any): Song {
  if (!obj || !Array.isArray(obj.notes) || !obj.notes.length) throw new Error('JSON invalid: lipsește lista „notes”.');
  if (obj.format === 'legato-song/1' && obj.segments?.length && obj.beats?.length) {
    obj.notes.forEach((n: Note, i: number) => (n.id = i)); return obj as Song;
  }
  const tempo = +obj.tempo || 100; const hasHand = obj.notes.every((n: any) => n.hand === 0 || n.hand === 1 || n.hand === 'L' || n.hand === 'R');
  const rawNotes: RawNote[] = obj.notes.map((n: any) => {
    if (typeof n.midi !== 'number' || typeof n.t !== 'number') throw new Error('JSON invalid: fiecare notă are nevoie de „midi” și „t”.');
    const hand = n.hand === 'L' ? 0 : n.hand === 'R' ? 1 : n.hand;
    return { midi: n.midi, t: n.t, d: n.d ?? 0.4, v: n.v ?? 0.6, track: 0, ch: 0, staff: hasHand ? (hand === 1 ? 1 : 2) : undefined, finger: n.finger };
  });
  const dur = Math.max(...rawNotes.map(n => n.t + n.d)); const beats: number[] = []; for (let t = 0; t <= dur + 1; t += 60 / tempo) beats.push(t);
  return buildSong({ title: obj.title, composer: obj.composer, notes: rawNotes, beats, beatsPerBar: obj.beatsPerBar ?? 4, tempo, trackNames: [], pedal: [] },
    { category: obj.category, tips: obj.tips, custom: true });
}

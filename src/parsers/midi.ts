/** Parser Standard MIDI File (format 0/1) → note brute cu timp în secunde. */
export interface RawNote { midi: number; t: number; d: number; v: number; track: number; ch: number; staff?: number; finger?: number }
export interface RawScore {
  title?: string; composer?: string; notes: RawNote[]; beats: number[]; beatsPerBar: number; tempo: number;
  trackNames: string[]; pedal: { t: number; down: boolean }[];
}

export function parseMidi(buf: ArrayBuffer): RawScore {
  const d = new DataView(buf); let p = 0;
  const str = (n: number) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(p++)); return s; };
  const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
  const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
  const vlq = () => { let v = 0; for (;;) { const b = d.getUint8(p++); v = (v << 7) | (b & 0x7f); if (!(b & 0x80)) return v; } };
  if (str(4) !== 'MThd') throw new Error('Fișierul nu este un MIDI valid.');
  const hl = u32(); u16(); const ntr = u16(); const div = u16(); p = 8 + hl;
  if (div & 0x8000) throw new Error('MIDI cu diviziune SMPTE nu este acceptat.');
  interface Ev { tick: number; type: 'on' | 'off' | 'tempo' | 'ts' | 'ped'; a: number; b: number; ch: number; track: number }
  const evs: Ev[] = []; const trackNames: string[] = []; let title: string | undefined;
  for (let tr = 0; tr < ntr && p < d.byteLength - 8; tr++) {
    const id = str(4); const len = u32(); const end = p + len;
    if (id !== 'MTrk') { p = end; continue; }
    let tick = 0, run = 0; trackNames[tr] = '';
    while (p < end) {
      tick += vlq(); let st = d.getUint8(p);
      if (st & 0x80) { p++; if (st < 0xf0) run = st; } else st = run;
      const hi = st & 0xf0, ch = st & 0x0f;
      if (st === 0xff) {
        const mt = d.getUint8(p++); const ml = vlq();
        if (mt === 0x51 && ml === 3) evs.push({ tick, type: 'tempo', a: (d.getUint8(p) << 16) | (d.getUint8(p + 1) << 8) | d.getUint8(p + 2), b: 0, ch: 0, track: tr });
        else if (mt === 0x58 && ml >= 2) evs.push({ tick, type: 'ts', a: d.getUint8(p), b: 1 << d.getUint8(p + 1), ch: 0, track: tr });
        else if (mt === 0x03) { const s = new TextDecoder().decode(new Uint8Array(buf, p, ml)); trackNames[tr] = s; if (tr === 0 && !title) title = s; }
        p += ml;
      } else if (st === 0xf0 || st === 0xf7) { p += vlq(); }
      else if (hi === 0x90 || hi === 0x80) {
        const n = d.getUint8(p++), v = d.getUint8(p++);
        evs.push({ tick, type: hi === 0x90 && v > 0 ? 'on' : 'off', a: n, b: v, ch, track: tr });
      } else if (hi === 0xb0) { const c = d.getUint8(p++), v = d.getUint8(p++); if (c === 64) evs.push({ tick, type: 'ped', a: v, b: 0, ch, track: tr }); }
      else if (hi === 0xc0 || hi === 0xd0) p += 1; else p += 2;
    }
    p = end;
  }
  const order = { tempo: 0, ts: 0, off: 1, ped: 2, on: 3 };
  evs.sort((x, y) => x.tick - y.tick || order[x.type] - order[y.type]);
  // hartă tempo → secunde
  let us = 500000, lastTick = 0, sec = 0; const tmap: { tick: number; sec: number; us: number }[] = [{ tick: 0, sec: 0, us }];
  const toSec = (tick: number) => sec + ((tick - lastTick) * us) / div / 1e6;
  const notes: RawNote[] = []; const open = new Map<string, RawNote[]>(); const pedal: { t: number; down: boolean }[] = [];
  let bpb = 4, beatUnit = 4; let firstTempo = 0; let maxTick = 0;
  for (const e of evs) {
    const t = toSec(e.tick); maxTick = Math.max(maxTick, e.tick);
    if (e.type === 'tempo') { sec = t; lastTick = e.tick; us = e.a; tmap.push({ tick: e.tick, sec, us }); if (!firstTempo) firstTempo = 60e6 / e.a; }
    else if (e.type === 'ts') { if (e.tick === 0 || notes.length === 0) { bpb = e.a; beatUnit = e.b; } }
    else if (e.type === 'ped') pedal.push({ t, down: e.a >= 64 });
    else {
      const k = `${e.track}:${e.ch}:${e.a}`;
      if (e.type === 'on') { const n: RawNote = { midi: e.a, t, d: 0, v: e.b / 127, track: e.track, ch: e.ch }; notes.push(n); (open.get(k) ?? open.set(k, []).get(k)!).push(n); }
      else { const n = open.get(k)?.shift(); if (n) n.d = Math.max(0.03, t - n.t); }
    }
  }
  for (const n of notes) if (!n.d) n.d = 0.3;
  // grilă de timpi
  const tickSec = (tick: number) => { let m = tmap[0]; for (const x of tmap) { if (x.tick <= tick) m = x; else break; } return m.sec + ((tick - m.tick) * m.us) / div / 1e6; };
  const beatTicks = div * 4 / beatUnit; const beats: number[] = [];
  for (let tk = 0; tk <= maxTick + beatTicks; tk += beatTicks) beats.push(tickSec(tk));
  // compound meters: 6/8 → 2 bătăi a câte 3 optimi rămân ca optimi (mai util la viteză mică)
  return { title, notes: notes.filter(n => n.ch !== 9), beats, beatsPerBar: bpb, tempo: Math.round(firstTempo || 120), trackNames, pedal };
}

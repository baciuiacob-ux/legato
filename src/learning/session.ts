/** Motorul de învățare: transport sincronizat cu ceasul audio, logica tuturor modurilor și evaluarea interpretării. */
import type { Song, Note, NoteInput } from '../core/types.ts';
import { Emitter, clamp, dayKey, uid } from '../core/util.ts';
import type { AudioEngine } from '../audio/engine.ts';
import type { InputBus } from '../pitch/input.ts';
import { settings } from '../core/settings.ts';
import type { Mode, Hands, PassResult, NoteOutcome, SessionRec } from '../progress/progress.ts';

export interface SessionCfg { song: Song; mode: Mode; hands: Hands; accomp: boolean; rate: number; segIds: number[]; loop: boolean; queue?: number[][]; t0?: number; t1?: number }
export type Phase = 'idle' | 'countin' | 'playing' | 'holding' | 'paused' | 'gap' | 'done';
export type SEvent =
  | { type: 'phase'; phase: Phase } | { type: 'pass'; result: PassResult; next: string } | { type: 'done' }
  | { type: 'hit'; midi: number; res: 'ok' | 'early' | 'late' } | { type: 'wrong'; midi: number } | { type: 'coach'; text: string; kind?: 'up' | 'down' | 'info' }
  | { type: 'rate'; rate: number } | { type: 'range' } | { type: 'echo'; phase: 'listen' | 'repeat' };
export const ST = { NONE: 0, OK: 1, MISS: 2, EARLY: 3, LATE: 4 } as const;
const EPS = 0.035; const GHOST = [12, 19, 24, 28, 31, -12];

interface Step { t: number; idx: number[] }

export class Session {
  ev = new Emitter<SEvent>(); song: Song; notes: Note[]; cfg: SessionCfg;
  pos = 0; rate: number; phase: Phase = 'idle'; t0 = 0; t1 = 0; segIds: number[];
  status: Uint8Array; errs: Uint8Array; hitAt: Float32Array; flashes: { midi: number; at: number; kind: 'wrong' | 'ok' }[] = [];
  hint = 0; echoPhase: 'listen' | 'repeat' | null = null; streak = 0; attempts = 0; passes = 0; queueIdx = 0;
  steps: Step[] = []; stepIdx = 0; pending = new Set<number>(); stuckSince = 0; assist = false;
  private ctx0 = 0; private pos0 = 0; private nextIdx = 0; private lastClick = -1e9; private wrongNotes: { midi: number; pos: number; seg: number }[] = [];
  private passStart = 0; private recent: { midi: number; at: number }[] = []; private gapUntil = 0; private lastExp = 0; private lastInput = 0;
  private echoLen = 4; private echoT1 = 0; private echoWrong = 0; private maxDur = 1; private endHold = 0; private lastTick = 0;
  // agregate pentru sesiune
  private agg = { sec: 0, notes: 0, ok: 0, wrong: 0, miss: 0, early: 0, late: 0, rhythmSum: 0, rhythmN: 0, maxRate: 0, passes: 0, clean: 0, bestClean: 0, L: [0, 0], R: [0, 0], segs: new Set<number>() };
  disposed = false; private unsub: (() => void)[] = [];

  constructor(cfg: SessionCfg, private engine: AudioEngine, private input: InputBus) {
    this.cfg = cfg; this.song = cfg.song; this.notes = cfg.song.notes; this.rate = cfg.rate; this.segIds = cfg.segIds;
    this.status = new Uint8Array(this.notes.length); this.errs = new Uint8Array(this.notes.length); this.hitAt = new Float32Array(this.notes.length);
    for (const n of this.notes) if (n.d > this.maxDur) this.maxDur = n.d;
    if (cfg.queue?.length) this.segIds = cfg.queue[0];
    this.applyRange(cfg.t0, cfg.t1);
    this.unsub.push(input.note.on(n => this.onNote(n)));
    this.pos = this.leadStart(); this.beginPass(false);
  }
  get mode() { return this.cfg.mode; }
  get timed() { return this.mode === 'rhythm' || this.mode === 'progressive' || this.mode === 'concert' || this.mode === 'adaptive'; }
  get stepwise() { return this.mode === 'wait' || this.mode === 'memory' || (this.mode === 'echo' && this.echoPhase === 'repeat'); }
  userHand(n: Note) { const h = this.cfg.hands; return h === 'both' || (h === 'R' ? n.hand === 1 : n.hand === 0); }
  /** Notele pe care le cântă aplicația. */
  appPlays(n: Note) {
    if (this.mode === 'demo') return this.userHand(n);
    if (this.mode === 'echo' && this.echoPhase === 'listen') return this.userHand(n) || this.cfg.accomp;
    return !this.userHand(n) && this.cfg.accomp;
  }
  visible(n: Note) { return this.userHand(n) || (this.mode !== 'demo' && this.cfg.accomp); }
  segAt(t: number) { const s = this.song.segments; for (let i = s.length - 1; i >= 0; i--) if (t >= s[i].t0 - 0.001) return s[i].id; return 0; }

  private applyRange(t0?: number, t1?: number) {
    const segs = this.song.segments.filter(s => this.segIds.includes(s.id));
    this.t0 = t0 ?? (segs.length ? Math.min(...segs.map(s => s.t0)) : 0); this.t1 = t1 ?? (segs.length ? Math.max(...segs.map(s => s.t1)) : this.song.duration);
    if (this.t1 - this.t0 < 0.5) this.t1 = Math.min(this.song.duration, this.t0 + 0.5);
  }
  setSegments(ids: number[]) { this.segIds = ids; this.applyRange(); this.restart(); this.ev.emit({ type: 'range' }); }
  setRangeAB(a: number, b: number) { this.t0 = Math.max(0, Math.min(a, b)); this.t1 = Math.min(this.song.duration, Math.max(a, b)); this.segIds = this.song.segments.filter(s => s.t1 > this.t0 + 0.05 && s.t0 < this.t1 - 0.05).map(s => s.id); this.restart(); this.ev.emit({ type: 'range' }); }
  private beatLen(t: number) { const b = this.song.beats; if (b.length < 2) return 0.5; let i = 0; while (i < b.length - 2 && b[i + 1] <= t) i++; return b[i + 1] - b[i]; }
  private leadStart() { // puțin spațiu înaintea primei note: o măsură la modurile ritmice, altfel scurt
    if (this.timed && settings.countIn) return this.t0 - this.beatLen(this.t0) * Math.min(4, this.song.beatsPerBar);
    return this.t0 - (this.stepwise ? 0.15 : 0.9 * this.rate);
  }
  private lower(t: number) { let lo = 0, hi = this.notes.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.notes[m].t < t) lo = m + 1; else hi = m; } return lo; }

  /** Pregătește o nouă trecere prin fragmentul curent. */
  private beginPass(keepPhase = true) {
    const a = this.lower(this.t0 - 0.001), b = this.lower(this.t1 - 0.001);
    for (let i = a; i < b; i++) { this.status[i] = 0; this.errs[i] = 0; this.hitAt[i] = 0; }
    this.wrongNotes = []; this.passStart = performance.now(); this.assist = false; this.echoWrong = 0;
    if (this.mode === 'echo') { this.buildSteps(this.t1); this.echoLen = clamp(this.echoLen, 2, Math.max(2, this.steps.length)); this.setEchoPhase('listen'); }
    else this.buildSteps(this.t1);
    this.stepIdx = 0; this.loadStep(); this.nextIdx = this.lower(this.pos - 0.001); this.lastClick = -1e9;
    if (!keepPhase) this.phase = 'idle';
  }
  private buildSteps(t1: number) {
    this.steps = []; const a = this.lower(this.t0 - 0.001), b = this.lower(t1 - 0.001);
    for (let i = a; i < b; i++) { const n = this.notes[i]; if (!this.userHand(n)) continue; const last = this.steps[this.steps.length - 1]; if (last && n.t - last.t <= EPS) last.idx.push(i); else this.steps.push({ t: n.t, idx: [i] }); }
  }
  private setEchoPhase(p: 'listen' | 'repeat') {
    this.echoPhase = p; const lastStep = this.steps[Math.min(this.echoLen, this.steps.length) - 1];
    this.echoT1 = lastStep ? Math.max(...lastStep.idx.map(i => this.notes[i].t + this.notes[i].d)) : this.t1;
    for (const s of this.steps.slice(0, this.echoLen)) for (const i of s.idx) { this.status[i] = 0; }
    this.stepIdx = 0; this.echoWrong = 0; this.loadStep(); this.ev.emit({ type: 'echo', phase: p });
  }
  private loadStep() {
    this.pending.clear(); const s = this.steps[this.stepIdx]; this.stuckSince = performance.now(); this.assist = false;
    if (s && (this.mode !== 'echo' || this.stepIdx < this.echoLen)) for (const i of s.idx) this.pending.add(this.notes[i].midi);
    this.pushExpected();
  }
  get curStep(): Step | undefined { if (this.mode === 'echo' && this.stepIdx >= this.echoLen) return undefined; return this.steps[this.stepIdx]; }
  private pushExpected() {
    this.lastExp = performance.now(); let list: number[] = [];
    if (this.stepwise) { list = [...this.pending]; const nx = this.steps[this.stepIdx + 1]; if (nx) for (const i of nx.idx) list.push(this.notes[i].midi); }
    else if (this.timed) { const a = this.lower(this.pos - 0.4 * this.rate); for (let i = a; i < this.notes.length && this.notes[i].t < this.pos + 0.9 * this.rate; i++) if (this.userHand(this.notes[i]) && !this.status[i]) list.push(this.notes[i].midi); }
    this.input.setExpected(list);
  }

  // ——— transport ———
  private anchor() { this.ctx0 = this.engine.now; this.pos0 = this.pos; }
  private setPhase(p: Phase) { if (this.phase !== p) { this.phase = p; this.ev.emit({ type: 'phase', phase: p }); } }
  get running() { return this.phase === 'playing' || this.phase === 'holding' || this.phase === 'countin' || this.phase === 'gap'; }
  play() {
    if (this.phase === 'done') { this.pos = this.leadStart(); this.beginPass(); }
    this.engine.ensure(); this.anchor(); this.nextIdx = this.lower(this.pos - 0.001); this.lastTick = performance.now(); this.lastInput = performance.now();
    this.setPhase(this.pos < this.t0 - 0.05 && this.timed ? 'countin' : 'playing');
  }
  pause() { if (!this.running) return; this.engine.stopAll(); this.setPhase('paused'); }
  toggle() { this.running ? this.pause() : this.play(); }
  seek(t: number, keepPlaying = true) {
    const was = this.running; this.engine.stopAll(); this.pos = clamp(t, Math.min(this.t0, this.leadStart()), this.song.duration);
    const a = this.lower(this.pos - 0.001); for (let i = a; i < this.notes.length; i++) { this.status[i] = 0; this.errs[i] = 0; }
    if (this.stepwise || this.mode === 'echo') { this.stepIdx = this.steps.findIndex(s => s.t >= this.pos - 0.001); if (this.stepIdx < 0) this.stepIdx = this.steps.length; this.loadStep(); }
    this.nextIdx = a; this.anchor(); this.lastClick = -1e9;
    if (was && keepPlaying) this.setPhase('playing'); else if (this.phase !== 'idle') this.setPhase('paused');
  }
  /** Reia ultimele `sec` secunde (timp real). */
  rewind(sec: number) { this.seek(Math.max(this.t0, this.pos - sec * this.rate)); }
  restart() { const was = this.running; this.engine.stopAll(); this.pos = this.leadStart(); this.beginPass(); this.anchor(); if (was) this.setPhase(this.timed && this.pos < this.t0 - 0.05 ? 'countin' : 'playing'); else this.setPhase('paused'); }
  setRate(r: number) { r = clamp(Math.round(r * 20) / 20, 0.1, 1.5); if (r === this.rate) return; if (this.running) { this.engine.stopAll(0.03); } this.rate = r; this.anchor(); this.nextIdx = this.lower(this.pos - 0.001); this.ev.emit({ type: 'rate', rate: r }); }

  /** Apelat la fiecare cadru de animație. */
  tick() {
    const nowP = performance.now(); const dt = Math.min(0.25, (nowP - this.lastTick) / 1000); this.lastTick = nowP;
    if (this.phase === 'gap') { if (nowP >= this.gapUntil) { this.setPhase(this.timed && this.pos < this.t0 - 0.05 ? 'countin' : 'playing'); this.anchor(); } return; }
    if (!this.running) return;
    if (nowP - this.lastInput < 20000 || this.mode === 'demo') this.agg.sec += dt;
    const now = this.engine.now;
    if (this.phase !== 'holding') this.pos = this.pos0 + (now - this.ctx0) * this.rate;
    if (this.phase === 'countin' && this.pos >= this.t0 - 0.02) this.setPhase('playing');
    const step = this.stepwise ? this.curStep : undefined;
    if (step) {
      if (this.pos >= step.t) { this.pos = step.t; if (this.phase !== 'holding') { this.setPhase('holding'); this.stuckSince = nowP; } }
      if (this.phase === 'holding' && !this.assist && nowP - this.stuckSince > (this.hint >= 3 ? 5000 : 1e12)) { this.assist = true; for (const i of step.idx) if (!this.status[i]) this.errs[i] = Math.max(1, this.errs[i]); }
    }
    // programarea notelor aplicației cu avans mic (sincron cu ceasul audio)
    const horizon = Math.min(this.pos + 0.14 * this.rate, step ? step.t - 1e-4 : 1e9, this.mode === 'echo' && this.echoPhase === 'listen' ? this.echoT1 : 1e9);
    while (this.nextIdx < this.notes.length && this.notes[this.nextIdx].t < horizon) {
      const n = this.notes[this.nextIdx++]; if (n.t < this.pos - 0.05 || n.t >= this.t1 + 2 || !this.appPlays(n)) continue;
      this.playApp(n, this.ctx0 + (n.t - this.pos0) / this.rate);
    }
    // metronom (și numărătoarea inversă)
    if ((settings.metronome || this.phase === 'countin') && this.phase !== 'holding') this.scheduleClicks(now);
    if (this.timed) {
      const W = 0.38 * this.rate; const a = this.lower(this.pos - W - this.maxDur * 0 - 1.2 * this.rate);
      for (let i = a; i < this.notes.length; i++) { const n = this.notes[i]; if (n.t > this.pos - W) break; if (!this.status[i] && this.userHand(n) && n.t >= this.t0 - 0.001 && n.t < this.t1) this.status[i] = ST.MISS; }
      if (nowP - this.lastExp > 90) this.pushExpected();
    }
    while (this.flashes.length && nowP - this.flashes[0].at > 700) this.flashes.shift();
    // sfârșitul trecerii
    if (this.mode === 'echo' && this.echoPhase === 'listen') { if (this.pos >= this.echoT1 + 0.25 * this.rate) { this.engine.stopAll(0.2); this.pos = this.t0 - 0.15; this.setEchoPhase('repeat'); this.anchor(); this.nextIdx = this.lower(this.pos); } return; }
    if (this.stepwise) { if (!this.curStep) { if (!this.endHold) this.endHold = nowP + 650; if (nowP >= this.endHold) { this.endHold = 0; this.mode === 'echo' ? this.echoChunkDone() : this.finishPass(); } } }
    else if (this.pos >= this.t1 + (this.timed ? 0.4 * this.rate : 0.2)) this.finishPass();
  }
  private playApp(n: Note, when: number) {
    const jitter = this.mode === 'demo' ? (Math.random() - 0.5) * 0.006 : 0; const v = clamp(n.v * (1 + (Math.random() - 0.5) * 0.06), 0.05, 1);
    this.engine.noteOn(n.midi, v, when + jitter, n.hand, n.d / this.rate);
    this.input.markSelf(n.midi, performance.now() + (when - this.engine.now) * 1000);
  }
  private scheduleClicks(now: number) {
    const b = this.song.beats; if (b.length < 2) return; const first = b[1] - b[0]; const horizon = this.pos + 0.14 * this.rate;
    const from = Math.max(this.lastClick + 1e-4, this.pos - 0.02);
    const emit = (t: number, k: number) => { if (t > from && t <= horizon) { this.engine.click(this.ctx0 + (t - this.pos0) / this.rate, ((k % this.song.beatsPerBar) + this.song.beatsPerBar) % this.song.beatsPerBar === 0); this.lastClick = t; } };
    if (from < b[0]) for (let k = -1; b[0] + k * first > from - first; k--) emit(b[0] + k * first, k);
    let i = 0; while (i < b.length && b[i] <= from) i++; for (; i < b.length && b[i] <= horizon; i++) emit(b[i], i);
  }

  // ——— intrarea utilizatorului ———
  private isGhost(inp: NoteInput, nowP: number): boolean {
    if (inp.source !== 'mic') return false;
    if (inp.conf < settings.wrongConf) return true;
    for (const r of this.recent) { if (nowP - r.at > 600) continue; const d = inp.midi - r.midi; if (d === 0 || GHOST.includes(d)) return true; }
    // armonice ale notelor care sună în acest moment
    const a = this.lower(this.pos - this.maxDur - 0.5); for (let i = a; i < this.notes.length && this.notes[i].t <= this.pos + 0.05; i++) { const n = this.notes[i]; if (n.t + n.d < this.pos - 0.3) continue; if ((this.status[i] === ST.OK || this.status[i] === ST.EARLY || this.status[i] === ST.LATE || this.appPlays(n)) && GHOST.includes(inp.midi - n.midi)) return true; }
    return false;
  }
  private onNote(inp: NoteInput) {
    if (this.disposed || this.mode === 'demo' || !this.running || this.phase === 'gap' || this.phase === 'countin') return;
    if (this.mode === 'echo' && this.echoPhase === 'listen') return;
    const nowP = performance.now(); this.lastInput = nowP;
    if (this.stepwise) this.onStepNote(inp, nowP); else this.onTimedNote(inp, nowP);
  }
  private mark(i: number, st: number, dt: number, nowP: number) { this.status[i] = st; this.hitAt[i] = dt; this.recent.push({ midi: this.notes[i].midi, at: nowP }); if (this.recent.length > 24) this.recent.shift(); this.flashes.push({ midi: this.notes[i].midi, at: nowP, kind: 'ok' }); }
  private wrong(inp: NoteInput, nowP: number) {
    this.wrongNotes.push({ midi: inp.midi, pos: this.pos, seg: this.segAt(Math.max(this.t0, this.pos)) }); this.flashes.push({ midi: inp.midi, at: nowP, kind: 'wrong' });
    this.recent.push({ midi: inp.midi, at: nowP - 300 }); this.ev.emit({ type: 'wrong', midi: inp.midi });
  }
  private onStepNote(inp: NoteInput, nowP: number) {
    const step = this.curStep; if (!step) return;
    if (this.pending.has(inp.midi)) {
      const i = step.idx.find(k => this.notes[k].midi === inp.midi && !this.status[k])!; this.mark(i, ST.OK, 0, nowP); this.pending.delete(inp.midi);
      this.ev.emit({ type: 'hit', midi: inp.midi, res: 'ok' });
      if (!this.pending.size) this.completeStep(step); else this.pushExpected();
      return;
    }
    if (step.idx.some(k => this.notes[k].midi === inp.midi)) return; // aceeași notă, deja acceptată
    if (this.isGhost(inp, nowP)) return;
    for (const k of step.idx) if (!this.status[k] && this.errs[k] < 250) this.errs[k]++;
    this.wrong(inp, nowP);
    if (this.mode === 'echo' && ++this.echoWrong >= 3) { this.ev.emit({ type: 'coach', text: 'Ascultă din nou fragmentul.', kind: 'info' }); this.engine.stopAll(); this.pos = this.t0 - 0.6 * this.rate; this.setEchoPhase('listen'); this.anchor(); this.nextIdx = this.lower(this.pos); this.setPhase('playing'); }
  }
  private completeStep(step: Step) {
    // avansează imediat la momentul pasului și redă acompaniamentul care cade odată cu el
    this.pos = step.t; this.anchor(); let i = this.lower(step.t - EPS);
    for (; i < this.notes.length && this.notes[i].t <= step.t + EPS; i++) { const n = this.notes[i]; if (this.appPlays(n)) this.playApp(n, this.engine.now + 0.005); }
    this.nextIdx = i; this.stepIdx++; this.loadStep(); this.setPhase('playing');
  }
  private onTimedNote(inp: NoteInput, nowP: number) {
    const lat = inp.source === 'mic' ? settings.latencyMs / 1000 : inp.source === 'touch' ? 0.01 : 0;
    const posAt = this.pos - ((nowP - inp.time) / 1000 + lat) * this.rate; const W = 0.38 * this.rate;
    let best = -1, bd = 1e9; const a = this.lower(posAt - W);
    for (let i = a; i < this.notes.length && this.notes[i].t <= posAt + W; i++) { const n = this.notes[i]; if (n.midi !== inp.midi || this.status[i] || !this.userHand(n) || n.t < this.t0 - 0.001 || n.t >= this.t1) continue; const d = Math.abs(n.t - posAt); if (d < bd) { bd = d; best = i; } }
    if (best >= 0) {
      const dt = (posAt - this.notes[best].t) / this.rate; const tol = settings.tolMs / 1000; const res = Math.abs(dt) <= tol ? 'ok' : dt < 0 ? 'early' : 'late';
      this.mark(best, res === 'ok' ? ST.OK : res === 'early' ? ST.EARLY : ST.LATE, dt, nowP); this.ev.emit({ type: 'hit', midi: inp.midi, res }); return;
    }
    if (this.pos < this.t0 - 0.3 * this.rate || this.isGhost(inp, nowP)) return;
    this.wrong(inp, nowP);
  }

  // ——— evaluare ———
  private buildResult(): PassResult {
    const a = this.lower(this.t0 - 0.001), b = this.lower(this.t1 - 0.001); const out: NoteOutcome[] = []; let ok = 0, early = 0, late = 0, miss = 0, absDt = 0, nDt = 0;
    for (let i = a; i < b; i++) {
      const n = this.notes[i]; if (!this.userHand(n)) continue; const st = this.status[i];
      const res = st === ST.OK ? 'ok' : st === ST.EARLY ? 'early' : st === ST.LATE ? 'late' : 'miss';
      if (res === 'ok') ok++; else if (res === 'early') early++; else if (res === 'late') late++; else miss++;
      if (res !== 'miss' && this.timed) { absDt += Math.min(0.3, Math.abs(this.hitAt[i])); nDt++; }
      out.push({ id: i, hand: n.hand, seg: this.segAt(n.t), res, dt: this.hitAt[i], errs: this.errs[i] });
    }
    const total = out.length || 1; const played = ok + early + late; const clean = out.filter(o => o.res !== 'miss' && o.errs === 0).length;
    const wrong = this.wrongNotes.length; const acc = clamp(clean / total - (this.timed ? wrong / (total * 2) : 0), 0, 1);
    const rhythm = this.timed ? (played ? clamp(ok / played, 0, 1) * clamp(1 - (absDt / Math.max(1, nDt)) / 0.3, 0, 1) ** 0.5 : 0) : 1;
    return { songId: this.song.id, mode: this.mode, hands: this.cfg.hands, rate: this.rate, segIds: [...this.segIds], t: Date.now(), durSec: (performance.now() - this.passStart) / 1000,
      total: out.length, ok, early, late, miss, wrong, acc, rhythm, timed: this.timed, hint: this.hint, outcomes: out, wrongNotes: [...this.wrongNotes] };
  }
  private echoChunkDone() {
    if (this.echoLen >= this.steps.length) { this.finishPass(); return; }
    this.echoLen = Math.min(this.steps.length, this.echoLen + (this.echoWrong === 0 ? 3 : 1));
    this.ev.emit({ type: 'coach', text: this.echoWrong === 0 ? 'Corect! Adaug câteva note.' : 'Bine. Încă o dată, puțin mai lung.', kind: 'up' });
    this.pos = this.t0 - 0.6 * this.rate; this.setEchoPhase('listen'); this.anchor(); this.nextIdx = this.lower(this.pos); this.setPhase('playing');
  }
  private finishPass() {
    this.engine.stopAll(0.25);
    if (this.mode === 'demo') { if (this.cfg.loop) { this.pos = this.leadStart(); this.beginPass(); this.anchor(); } else { this.setPhase('done'); this.ev.emit({ type: 'done' }); } return; }
    const r = this.buildResult(); this.passes++; this.attempts++;
    const g = this.agg; g.passes++; g.notes += r.total; g.ok += r.ok + r.early + r.late; g.wrong += r.wrong; g.miss += r.miss; g.early += r.early; g.late += r.late; g.maxRate = Math.max(g.maxRate, r.rate);
    if (r.timed) { g.rhythmSum += r.rhythm; g.rhythmN++; } r.segIds.forEach(s => g.segs.add(s));
    for (const o of r.outcomes) { const h = o.hand === 0 ? g.L : g.R; h[1]++; if (o.res !== 'miss' && o.errs === 0) h[0]++; }
    const clean = r.acc >= 0.95; if (clean) { g.clean++; g.bestClean = Math.max(g.bestClean, g.clean); } else g.clean = 0;
    let next = 'repeat'; const target = settings.target;
    if (this.mode === 'progressive' || this.mode === 'adaptive') {
      if (r.acc >= target) { this.streak++; if (this.streak >= (this.mode === 'adaptive' ? 2 : 3) && this.rate < 1) { this.streak = 0; const nr = Math.min(1, this.rate + 0.1); this.ev.emit({ type: 'coach', text: `Ai interpretat corect fragmentul de ${this.mode === 'adaptive' ? 'două' : 'trei'} ori consecutiv. Creștem viteza la ${Math.round(nr * 100)}%.`, kind: 'up' }); this.setRate(nr); } }
      else { this.streak = 0; if (r.acc < 0.6 && this.rate > 0.3) { const nr = Math.max(0.3, this.rate - 0.1); this.ev.emit({ type: 'coach', text: `Reducem viteza la ${Math.round(nr * 100)}% ca să fixăm notele.`, kind: 'down' }); this.setRate(nr); } }
    }
    if (this.mode === 'memory') {
      if (r.acc >= target && this.hint < 4) { this.hint++; this.ev.emit({ type: 'coach', text: ['', 'Foarte bine. Acum fără denumirile notelor.', 'Excelent. Notele apar mai târziu — anticipează-le.', 'Acum fără notele descendente: doar claviatura.', 'Ultimul pas: integral din memorie.'][this.hint], kind: 'up' }); }
      else if (r.acc < 0.6 && this.hint > 0) { this.hint--; this.ev.emit({ type: 'coach', text: 'Revenim cu un pas: îți arăt din nou mai multe indicații.', kind: 'down' }); }
      else if (r.acc >= target && this.hint === 4) this.ev.emit({ type: 'coach', text: 'Ai cântat fragmentul integral din memorie!', kind: 'up' });
    }
    // trecerea automată la fragmentul următor
    const q = this.cfg.queue; const done = this.mode === 'progressive' ? r.acc >= target && this.rate >= 1 && this.streak >= 1
      : this.mode === 'memory' ? r.acc >= target && this.hint === 4 && r.hint === 4 : this.mode === 'adaptive' ? (r.acc >= target && this.rate >= 0.8) || this.attempts >= 6 : r.acc >= target;
    if (this.mode === 'concert' || !this.cfg.loop) next = 'done';
    else if (q && done) { if (this.queueIdx + 1 < q.length) { this.queueIdx++; this.segIds = q[this.queueIdx]; this.applyRange(); this.attempts = 0; this.streak = 0; if (this.mode === 'memory') this.hint = 0; if (this.mode === 'adaptive' || this.mode === 'progressive') this.setRate(this.cfg.rate); next = 'advance'; this.ev.emit({ type: 'range' }); } else next = 'done'; }
    this.ev.emit({ type: 'pass', result: r, next });
    if (next === 'done') { this.setPhase('done'); this.ev.emit({ type: 'done' }); return; }
    this.pos = this.leadStart(); this.beginPass(); this.gapUntil = performance.now() + 1100; this.setPhase('gap');
  }
  /** Rezumatul sesiunii (doar date măsurate). */
  summary(): SessionRec | null {
    const g = this.agg; if (g.sec < 5 && !g.passes) return null;
    return { id: uid(), day: dayKey(), t: Date.now(), songId: this.song.id, title: this.song.title, mode: this.mode, hands: this.cfg.hands, sec: Math.round(g.sec), notes: g.notes, ok: g.ok, wrong: g.wrong, miss: g.miss, early: g.early, late: g.late,
      rhythm: g.rhythmN ? g.rhythmSum / g.rhythmN : -1, maxRate: g.maxRate, passes: g.passes, cleanStreak: g.bestClean, accL: g.L[1] ? g.L[0] / g.L[1] : -1, accR: g.R[1] ? g.R[0] / g.R[1] : -1, segs: [...g.segs] };
  }
  dispose() { this.disposed = true; this.engine.stopAll(); this.unsub.forEach(f => f()); this.input.setExpected([]); }
}

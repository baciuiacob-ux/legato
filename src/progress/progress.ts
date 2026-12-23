/** Evidența progresului: rezultate pe treceri, sesiuni, stăpânirea fragmentelor, repetiție spațiată. */
import type { Song } from '../core/types.ts';
import { kvGet, kvSet } from './store.ts';
import { dayKey, clamp } from '../core/util.ts';

export type Mode = 'demo' | 'wait' | 'rhythm' | 'progressive' | 'memory' | 'concert' | 'adaptive' | 'echo';
export const MODE_LABEL: Record<Mode, string> = { demo: 'Demonstrație', wait: 'Pas cu pas', rhythm: 'Exersare ritmică', progressive: 'Învățare progresivă', memory: 'Memorare', concert: 'Concert', adaptive: 'Antrenament adaptiv', echo: 'Ascultă și reprodu' };
export type Hands = 'R' | 'L' | 'both';

export interface NoteOutcome { id: number; hand: number; seg: number; res: 'ok' | 'early' | 'late' | 'miss'; dt: number; errs: number }
export interface PassResult {
  songId: string; mode: Mode; hands: Hands; rate: number; segIds: number[]; t: number; durSec: number;
  total: number; ok: number; early: number; late: number; miss: number; wrong: number;
  acc: number; rhythm: number; timed: boolean; hint: number; outcomes: NoteOutcome[]; wrongNotes: { midi: number; pos: number; seg: number }[];
}
export interface SegProgress { mastery: number; attempts: number; clean: number; streak: number; bestRate: number; memory: number; last: number; due: string; interval: number; errs: number; accL: number; accR: number; nL: number; nR: number; biasL: number; biasR: number }
export interface SongProgress { songId: string; segs: Record<number, SegProgress>; started: number; last: number; favorite: boolean; bookmarks: number[]; practiceSec: number; cleanFull: number; variant?: string; planDay: number; planStart?: string }
export interface SessionRec { id: string; day: string; t: number; songId: string; title: string; mode: Mode; hands: Hands; sec: number; notes: number; ok: number; wrong: number; miss: number; early: number; late: number; rhythm: number; maxRate: number; passes: number; cleanStreak: number; accL: number; accR: number; segs: number[] }

const emptySeg = (): SegProgress => ({ mastery: 0, attempts: 0, clean: 0, streak: 0, bestRate: 0, memory: 0, last: 0, due: '', interval: 0, errs: 0, accL: -1, accR: -1, nL: 0, nR: 0, biasL: 0, biasR: 0 });
const cache = new Map<string, SongProgress>();

export async function getProgress(songId: string): Promise<SongProgress> {
  let p = cache.get(songId); if (p) return p;
  p = await kvGet<SongProgress>('prog:' + songId, { songId, segs: {}, started: 0, last: 0, favorite: false, bookmarks: [], practiceSec: 0, cleanFull: 0, planDay: 0 });
  cache.set(songId, p); return p;
}
export const saveProgress = (p: SongProgress) => kvSet('prog:' + p.songId, p);
export const segOf = (p: SongProgress, id: number) => p.segs[id] ?? (p.segs[id] = emptySeg());
export const addDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return dayKey(d); };

/** Actualizează stăpânirea fragmentelor după o trecere. */
export async function recordPass(r: PassResult): Promise<SongProgress> {
  const p = await getProgress(r.songId); if (!p.started) p.started = Date.now(); p.last = Date.now();
  const modeF = r.mode === 'wait' ? 0.62 : r.mode === 'echo' ? 0.7 : 1; const handF = r.hands === 'both' ? 1 : 0.72;
  const rateF = r.timed ? clamp(0.35 + 0.65 * r.rate, 0, 1) : 1;
  for (const sid of r.segIds) {
    const o = r.outcomes.filter(x => x.seg === sid); if (!o.length) continue;
    const s = segOf(p, sid); const hit = o.filter(x => x.res !== 'miss' && x.errs === 0).length; const acc = hit / o.length;
    const wrong = r.wrongNotes.filter(w => w.seg === sid).length; const accAdj = clamp(acc - wrong / (o.length * 2), 0, 1);
    const q = accAdj * modeF * handF * rateF;
    s.attempts++; s.errs += wrong + o.length - hit; s.last = Date.now();
    s.mastery = clamp(q > s.mastery ? s.mastery + (q - s.mastery) * 0.4 : s.mastery + (q - s.mastery) * 0.15, 0, 1);
    const clean = accAdj >= 0.95; if (clean) { s.clean++; s.streak++; if (r.timed) s.bestRate = Math.max(s.bestRate, r.rate); } else s.streak = 0;
    if (r.mode === 'memory' && accAdj >= 0.9) s.memory = Math.max(s.memory, r.hint);
    // repetiție spațiată: intervalul se dublează la reușită, revine la 1 zi la eșec
    if (accAdj >= 0.9) s.interval = clamp(s.interval ? s.interval * 2 : 1, 1, 30); else s.interval = accAdj < 0.7 ? 0 : 1;
    s.due = addDays(s.interval);
    for (const h of [0, 1]) {
      const oh = o.filter(x => x.hand === h); if (!oh.length) continue; const a = oh.filter(x => x.res !== 'miss' && x.errs === 0).length / oh.length;
      const timedDt = oh.filter(x => x.res !== 'miss' && r.timed).map(x => x.dt); const bias = timedDt.length ? timedDt.reduce((x, y) => x + y, 0) / timedDt.length : 0;
      if (h === 0) { s.accL = s.accL < 0 ? a : s.accL * 0.6 + a * 0.4; s.nL += oh.length; if (timedDt.length) s.biasL = s.biasL * 0.5 + bias * 0.5; }
      else { s.accR = s.accR < 0 ? a : s.accR * 0.6 + a * 0.4; s.nR += oh.length; if (timedDt.length) s.biasR = s.biasR * 0.5 + bias * 0.5; }
    }
  }
  await saveProgress(p); return p;
}

export async function getSessions(): Promise<SessionRec[]> { return kvGet<SessionRec[]>('sessions', []); }
export async function addSession(s: SessionRec) { const all = await getSessions(); all.push(s); if (all.length > 3000) all.splice(0, all.length - 3000); await kvSet('sessions', all); }

export const overallMastery = (song: Song, p: SongProgress) => song.segments.reduce((a, s) => a + (p.segs[s.id]?.mastery ?? 0) * (s.t1 - s.t0), 0) / Math.max(0.001, song.duration);
export const memoryPct = (song: Song, p: SongProgress) => song.segments.reduce((a, s) => a + (p.segs[s.id]?.memory ?? 0) / 4, 0) / song.segments.length;
export const isLearned = (song: Song, p: SongProgress) => overallMastery(song, p) >= 0.85;
export function masteryColor(m: number, attempts: number): string {
  if (!attempts) return '#2a3140'; if (m < 0.3) return '#c8553d'; if (m < 0.55) return '#e08a3c'; if (m < 0.8) return '#d9b45a'; return '#4fbf8b';
}
export const masteryLabel = (m: number, attempts: number) => !attempts ? 'neînceput' : m < 0.3 ? 'la început' : m < 0.55 ? 'în lucru' : m < 0.8 ? 'aproape' : 'stăpânit';

/** Estimare: câte zile mai sunt necesare, pe baza ritmului real de progres. */
export function estimateDays(song: Song, p: SongProgress, sessions: SessionRec[], dailyMin: number): { days: number; basis: string } | null {
  const mine = sessions.filter(s => s.songId === song.id); const sec = mine.reduce((a, s) => a + s.sec, 0); const m = overallMastery(song, p);
  if (sec < 300 || m < 0.03) return null;
  const perMin = m / (sec / 60); const remain = Math.max(0, 0.85 - m); if (remain === 0) return { days: 0, basis: 'obiectiv atins' };
  return { days: Math.ceil(remain / perMin / dailyMin), basis: `${Math.round(sec / 60)} min de studiu măsurat` };
}

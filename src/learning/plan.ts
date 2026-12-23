/** Program zilnic de studiu: exersare deliberată, repetiție spațiată, memorare progresivă. Se adaptează la progresul real. */
import type { Song } from '../core/types.ts';
import type { SongProgress, Mode, Hands } from '../progress/progress.ts';
import { dayKey, clamp } from '../core/util.ts';

export interface PlanBlock { id: string; title: string; detail: string; minutes: number; mode: Mode; hands: Hands; accomp: boolean; segIds: number[]; rate: number; queue?: number[][] }
export interface DayPlan { day: number; totalDays: number; newSegs: number[]; review: number[]; blocks: PlanBlock[]; note: string; gate: boolean }
const names = (ids: number[]) => ids.length ? (ids.length === 1 ? `fragmentul ${ids[0] + 1}` : ids.length <= 4 ? `fragmentele ${ids.map(i => i + 1).join(', ')}` : `fragmentele ${ids[0] + 1}–${ids[ids.length - 1] + 1}`) : '';

export function generateDay(song: Song, p: SongProgress, minutes: number): DayPlan {
  const S = song.segments.length; const today = dayKey(); const g = (i: number) => p.segs[i];
  const learned = song.segments.filter(s => (g(s.id)?.mastery ?? 0) >= 0.5).map(s => s.id);
  const inWork = song.segments.filter(s => g(s.id)?.attempts && (g(s.id)!.mastery < 0.5)).map(s => s.id);
  const unseen = song.segments.filter(s => !g(s.id)?.attempts).map(s => s.id);
  // ~20 de zile de material nou + ~10 de consolidare, în funcție de lungimea piesei
  const perDay = clamp(Math.ceil(S / 20), 1, 3); const gate = inWork.length >= perDay + 1; // nu avansa prematur
  const fresh = gate ? [] : unseen.slice(0, perDay); const focus = [...inWork.slice(0, gate ? 3 : 2), ...fresh].sort((a, b) => a - b);
  const due = learned.filter(i => (g(i)?.due ?? '') <= today).sort((a, b) => (g(a)!.mastery - g(b)!.mastery)); const review = (due.length ? due : learned.slice(-3)).slice(0, 5).sort((a, b) => a - b);
  const k = minutes / 40; const m = (x: number) => Math.max(2, Math.round(x * k)); const blocks: PlanBlock[] = [];
  const focusRate = focus.length ? clamp(Math.max(...focus.map(i => g(i)?.bestRate || 0)) || 0.5, 0.4, 0.9) : 0.6;
  const first = focus.length ? focus : review.length ? review : [0];
  blocks.push({ id: 'warm', title: 'Încălzire', detail: `Ascultă și urmărește ${names(first)} — degete relaxate, apoi cântă rar, pas cu pas.`, minutes: m(3), mode: 'wait', hands: 'both', accomp: false, segIds: [first[0]], rate: 0.6 });
  if (review.length) blocks.push({ id: 'review', title: 'Recapitulare', detail: `Repetiție spațiată: ${names(review)}.`, minutes: m(5), mode: 'rhythm', hands: 'both', accomp: false, segIds: [review[0]], rate: clamp(Math.max(...review.map(i => g(i)?.bestRate || 0.7)), 0.5, 1), queue: review.map(i => [i]) });
  if (focus.length) {
    blocks.push({ id: 'right', title: 'Mâna dreaptă', detail: `${names(focus)} — pas cu pas, apoi în ritm.`, minutes: m(7), mode: 'wait', hands: 'R', accomp: false, segIds: [focus[0]], rate: 0.7, queue: focus.map(i => [i]) });
    blocks.push({ id: 'left', title: 'Mâna stângă', detail: `${names(focus)} — aceeași metodă, fără grabă.`, minutes: m(7), mode: 'wait', hands: 'L', accomp: false, segIds: [focus[0]], rate: 0.7, queue: focus.map(i => [i]) });
    blocks.push({ id: 'both', title: 'Sincronizarea mâinilor', detail: `${names(focus)} cu ambele mâini; viteza crește automat după trei treceri curate.`, minutes: m(10), mode: 'progressive', hands: 'both', accomp: false, segIds: [focus[0]], rate: clamp(focusRate - 0.1, 0.4, 0.8), queue: focus.map(i => [i]) });
  } else if (learned.length) {
    const mem = learned.filter(i => (g(i)?.memory ?? 0) < 4).slice(0, 4);
    if (mem.length) blocks.push({ id: 'memory', title: 'Memorare', detail: `${names(mem)} — indicațiile dispar treptat.`, minutes: m(12), mode: 'memory', hands: 'both', accomp: false, segIds: [mem[0]], rate: 1, queue: mem.map(i => [i]) });
    const weak = [...learned].sort((a, b) => g(a)!.mastery - g(b)!.mastery).slice(0, 3).sort((a, b) => a - b);
    blocks.push({ id: 'adapt', title: 'Antrenament adaptiv', detail: `Pasajele cele mai fragile: ${names(weak)}.`, minutes: m(10), mode: 'adaptive', hands: 'both', accomp: false, segIds: [weak[0]], rate: 0.7, queue: weak.map(i => [i]) });
  }
  const run = [...new Set([...learned, ...focus])].sort((a, b) => a - b);
  // cel mai lung lanț de fragmente consecutive deja lucrate
  let chain: number[] = []; let cur: number[] = []; for (const i of run) { if (cur.length && i === cur[cur.length - 1] + 1) cur.push(i); else cur = [i]; if (cur.length >= chain.length) chain = [...cur]; }
  if (chain.length) blocks.push({ id: 'run', title: unseen.length ? 'Interpretarea fragmentelor învățate' : 'Interpretare integrală', detail: `${names(chain)} legat, fără oprire${unseen.length ? '' : ' — modul Concert'}.`, minutes: m(8), mode: unseen.length ? 'rhythm' : 'concert', hands: 'both', accomp: false, segIds: chain, rate: unseen.length ? clamp(focusRate, 0.5, 1) : 1 });
  const done = S - unseen.length; const estDays = Math.max(1, Math.ceil(unseen.length / perDay) + (unseen.length ? 8 : learned.length < S ? 5 : 2));
  const note = gate ? `Azi nu adăugăm material nou: ${names(inWork.slice(0, 3))} ${inWork.length === 1 ? 'are' : 'au'} nevoie de consolidare.` : fresh.length ? `Material nou: ${names(fresh)}.` : unseen.length ? '' : 'Toate fragmentele au fost parcurse — urmează consolidarea și memorarea.';
  return { day: Math.max(1, p.planDay || 1), totalDays: Math.max(30, (p.planDay || 1) + estDays - 1), newSegs: fresh, review, blocks, note: `${done} din ${S} fragmente începute. ${note}`.trim(), gate };
}

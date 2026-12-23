/** Profesorul virtual: recomandări în limba română, generate exclusiv din date măsurate. */
import type { Song } from '../core/types.ts';
import type { PassResult, SongProgress, SessionRec } from '../progress/progress.ts';
import { masteryLabel } from '../progress/progress.ts';
import { settings } from '../core/settings.ts';
import { noteName, dayKey } from '../core/util.ts';

const pc = (x: number) => Math.round(x * 100);
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const list = (ids: number[]) => { const n = ids.map(i => i + 1); return n.length <= 1 ? String(n[0]) : n.slice(0, -1).join(', ') + ' și ' + n[n.length - 1]; };

/** Feedback după o trecere. Întoarce cel mult trei observații, cea mai importantă prima. */
export function passFeedback(song: Song, r: PassResult): string[] {
  const out: string[] = []; const played = r.outcomes.filter(o => o.res !== 'miss');
  if (r.timed && played.length >= 4) {
    for (const h of [0, 1]) {
      const d = played.filter(o => o.hand === h).map(o => o.dt); if (d.length < 4) continue; const m = mean(d) * 1000;
      if (m < -70) out.push(`Mâna ${h ? 'dreaptă' : 'stângă'} intră prea devreme (în medie cu ${Math.round(-m)} ms).`);
      else if (m > 90) out.push(`Mâna ${h ? 'dreaptă' : 'stângă'} întârzie (în medie cu ${Math.round(m)} ms).`);
    }
    for (const sid of r.segIds) { // tendința pe ultimele patru note ale fragmentului
      const o = r.outcomes.filter(x => x.seg === sid); const last = o.slice(-4).filter(x => x.res !== 'miss'); const rest = o.slice(0, -4).filter(x => x.res !== 'miss');
      if (last.length >= 3 && rest.length >= 4) { const dl = mean(last.map(x => x.dt)) * 1000, dr = mean(rest.map(x => x.dt)) * 1000; if (dl - dr < -70) { out.push(`Ai tendința să grăbești ultimele patru note${r.segIds.length > 1 ? ` din fragmentul ${sid + 1}` : ''}.`); break; } if (dl - dr > 90) { out.push(`Încetinești pe ultimele note${r.segIds.length > 1 ? ` din fragmentul ${sid + 1}` : ''} — păstrează pulsul până la capăt.`); break; } }
    }
  }
  if (r.segIds.length > 1) { // dificultăți la trecerea dintre fragmente
    for (let k = 1; k < r.segIds.length; k++) {
      const a = r.segIds[k - 1], b = r.segIds[k]; const first = r.outcomes.filter(o => o.seg === b).slice(0, 3); const bad = first.filter(o => o.res === 'miss' || o.errs > 0).length;
      const segAcc = r.outcomes.filter(o => o.seg === b && o.res !== 'miss' && o.errs === 0).length / Math.max(1, r.outcomes.filter(o => o.seg === b).length);
      if (first.length >= 2 && bad >= 2 && segAcc > 0.6) { out.push(`Ai dificultăți la trecerea dintre fragmentele ${a + 1} și ${b + 1}. Exersează-le legat.`); break; }
    }
  }
  const hands = [0, 1].map(h => { const o = r.outcomes.filter(x => x.hand === h); return o.length >= 4 ? o.filter(x => x.res !== 'miss' && x.errs === 0).length / o.length : -1; });
  if (hands[0] >= 0 && hands[1] >= 0 && Math.abs(hands[0] - hands[1]) > 0.2) out.push(`Mâna ${hands[0] < hands[1] ? 'stângă' : 'dreaptă'} este mai nesigură (${pc(Math.min(hands[0], hands[1]))}% față de ${pc(Math.max(hands[0], hands[1]))}%). Exerseaz-o separat.`);
  if (r.wrongNotes.length >= 3) { const cnt = new Map<number, number>(); r.wrongNotes.forEach(w => cnt.set(w.midi % 12, (cnt.get(w.midi % 12) || 0) + 1)); const top = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]; if (top[1] >= 3) out.push(`Ai atins de ${top[1]} ori ${noteName(top[0])} în loc de nota corectă — verifică poziția mâinii.`); }
  if (r.miss > r.total * 0.3 && r.timed) out.push(`Ai omis ${r.miss} din ${r.total} note. Repetă acest pasaj la ${Math.max(30, Math.round(r.rate * 100) - 20)}% din viteză.`);
  else if (r.acc < 0.6 && r.timed && r.rate > 0.4) out.push(`Repetă acest pasaj la ${Math.max(30, Math.round(r.rate * 100 / 5) * 5 - 20)}% din viteză.`);
  if (!out.length) {
    if (r.acc >= 0.97) out.push(r.timed && r.rate < 1 ? `Curat! ${pc(r.acc)}% la ${pc(r.rate)}% din viteză.` : r.mode === 'wait' ? 'Toate notele corecte. Încearcă acum exersarea ritmică.' : `Excelent: ${pc(r.acc)}% precizie.`);
    else if (r.acc >= settings.target) out.push(`Bine: ${pc(r.acc)}% precizie${r.wrong ? `, ${r.wrong} ${r.wrong === 1 ? 'notă greșită' : 'note greșite'}` : ''}.`);
    else out.push(`Precizie ${pc(r.acc)}%${r.wrong ? `, ${r.wrong} note greșite` : ''}. Mai repetă o dată, fără grabă.`);
  }
  return out.slice(0, 3);
}

/** Recomandarea zilei, din starea reală a fragmentelor. */
export function dailyAdvice(song: Song, p: SongProgress, sessions: SessionRec[]): string[] {
  const out: string[] = []; const today = dayKey(); const segs = song.segments.map(s => ({ s, g: p.segs[s.id] }));
  const started = segs.filter(x => x.g?.attempts); if (!started.length) return ['Începe cu demonstrația: ascultă melodia o dată, apoi primul fragment în modul „Pas cu pas”, cu mâna dreaptă.'];
  const due = started.filter(x => x.g.due && x.g.due <= today && x.g.mastery < 0.95).sort((a, b) => a.g.mastery - b.g.mastery).slice(0, 3).map(x => x.s.id).sort((a, b) => a - b);
  if (due.length) out.push(`Astăzi îți recomand să consolidezi ${due.length === 1 ? 'fragmentul' : 'fragmentele'} ${list(due)}.`);
  const weak = started.filter(x => x.g.attempts >= 3 && x.g.mastery < 0.45).sort((a, b) => a.g.mastery - b.g.mastery)[0];
  if (weak) out.push(`${weak.s.name} rămâne dificil (${masteryLabel(weak.g.mastery, weak.g.attempts)}, ${weak.g.errs} greșeli în ${weak.g.attempts} treceri). Folosește antrenamentul adaptiv.`);
  const lr = started.filter(x => x.g.accL >= 0 && x.g.accR >= 0); if (lr.length >= 2) { const L = mean(lr.map(x => x.g.accL)), R = mean(lr.map(x => x.g.accR)); if (Math.abs(L - R) > 0.15) out.push(`Mâna ${L < R ? 'stângă' : 'dreaptă'} este în urmă (${pc(Math.min(L, R))}% față de ${pc(Math.max(L, R))}%). Acordă-i câteva minute în plus.`); }
  const bias = started.filter(x => Math.abs(x.g.biasL) > 0.001); if (bias.length >= 2) { const b = mean(bias.map(x => x.g.biasL)) * 1000; if (b < -60) out.push(`Mâna stângă intră prea devreme (în medie cu ${Math.round(-b)} ms). Exersează cu metronomul.`); }
  const ready = started.filter(x => x.g.mastery >= 0.8 && x.g.memory < 4).map(x => x.s.id); if (ready.length) out.push(`${ready.length === 1 ? 'Fragmentul' : 'Fragmentele'} ${list(ready.slice(0, 4))}: încearcă acum fără indicațiile vizuale (modul „Memorare”).`);
  const next = segs.find(x => !x.g?.attempts); const prevOk = started.every(x => x.g.mastery >= 0.5);
  if (next && prevOk) out.push(`Ești pregătit pentru ${next.s.name.toLowerCase()}.`); else if (next && !prevOk && !weak) out.push('Mai consolidează fragmentele începute înainte de a adăuga unul nou.');
  if (!out.length) out.push('Toate fragmentele începute sunt în grafic. Cântă melodia integral în modul „Concert”.');
  return out.slice(0, 4);
}

let voices: SpeechSynthesisVoice[] = [];
if (typeof speechSynthesis !== 'undefined') { const load = () => { voices = speechSynthesis.getVoices(); }; load(); speechSynthesis.addEventListener?.('voiceschanged', load); }
export const hasRomanianVoice = () => voices.some(v => v.lang.toLowerCase().startsWith('ro'));
/** Instrucțiuni vocale (sinteza de voce a dispozitivului). */
export function speak(text: string, force = false) {
  if ((!settings.voice && !force) || typeof speechSynthesis === 'undefined') return;
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text.replace(/[„”]/g, '')); u.lang = 'ro-RO'; const v = voices.find(x => x.lang.toLowerCase().startsWith('ro')); if (v) u.voice = v; u.rate = 1.02; u.volume = 1; speechSynthesis.speak(u); } catch { /* */ }
}

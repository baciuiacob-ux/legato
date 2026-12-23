import type { View } from '../app.ts';
import { nav, engine } from '../app.ts';
import { listSongs, getSong } from '../library/library.ts';
import { getProgress, saveProgress, getSessions, overallMastery, MODE_LABEL } from '../progress/progress.ts';
import { generateDay } from '../learning/plan.ts';
import { dailyAdvice } from '../learning/coach.ts';
import { settings, setSetting } from '../core/settings.ts';
import { kvGet, kvSet } from '../progress/store.ts';
import { el, on, $, IC, ringSvg } from './dom.ts';
import { esc, dayKey } from '../core/util.ts';

export async function todayView(): Promise<View> {
  const root = el(`<div class="view"></div>`); const songs = listSongs(); const sessions = await getSessions(); const today = dayKey();
  let songId = await kvGet<string>('planSong', ''); if (!songs.some(s => s.id === songId)) { const last = [...sessions].reverse().find(s => songs.some(x => x.id === s.songId)); songId = last?.songId ?? songs[0]?.id ?? ''; }
  const render = async () => {
    if (!songId) { root.innerHTML = `<div class="view-head"><h1>Studiul de azi</h1></div><p class="muted">Adaugă o melodie în bibliotecă pentru a primi un program.</p>`; return; }
    const song = await getSong(songId); const p = await getProgress(songId);
    if (p.planStart !== today && sessions.some(s => s.songId === songId && s.day === today) === false && p.planStart) { /* ziua crește doar când se studiază */ }
    const days = new Set(sessions.filter(s => s.songId === songId).map(s => s.day)); p.planDay = days.size + (days.has(today) ? 0 : 1); if (!p.planStart) p.planStart = today;
    const plan = generateDay(song, p, settings.dailyMinutes); const done = await kvGet<string[]>(`plan:${today}:${songId}`, []);
    const todaySec = sessions.filter(s => s.day === today).reduce((a, s) => a + s.sec, 0); const advice = dailyAdvice(song, p, sessions);
    root.innerHTML = `<div class="view-head"><div><h1>Studiul de azi</h1><div class="sub">Ziua ${plan.day} din ~${plan.totalDays} · ${esc(song.title)}</div></div>
      <div class="row wrap"><select class="field" data-song>${songs.map(s => `<option value="${esc(s.id)}" ${s.id === songId ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}</select>
      <div class="stepper"><button data-min="-5">−</button><b>${settings.dailyMinutes} min</b><button data-min="5">+</button></div></div></div>
    <div class="dash"><div class="card c8"><h3>Program · ${plan.blocks.reduce((a, b) => a + b.minutes, 0)} minute</h3><p class="muted small" style="margin:-4px 0 8px">${esc(plan.note)}</p>
      ${plan.blocks.map(b => `<div class="plan-block ${done.includes(b.id) ? 'done' : ''}"><div class="mins">${done.includes(b.id) ? IC.check.replace('<svg', '<svg width="22" height="22"') : `<div>${b.minutes}<small>min</small></div>`}</div><div class="grow"><b>${esc(b.title)}</b><div class="muted small">${esc(b.detail)}</div><div class="faint tiny">${MODE_LABEL[b.mode]} · ${b.hands === 'both' ? 'ambele mâini' : b.hands === 'R' ? 'mâna dreaptă' : 'mâna stângă'}${b.mode === 'wait' || b.mode === 'memory' ? '' : ` · ${Math.round(b.rate * 100)}%`}</div></div><button class="btn ${done.includes(b.id) ? 'ghost' : 'gold'} sm" data-block="${b.id}">${IC.play}${done.includes(b.id) ? 'Repetă' : 'Începe'}</button></div>`).join('')}</div>
    <div class="card c4"><h3>Obiectivul zilei</h3><div class="row">${ringSvg(todaySec / 60 / settings.dailyMinutes, String(Math.round(todaySec / 60)), `din ${settings.dailyMinutes} min`, todaySec / 60 >= settings.dailyMinutes ? '#3ddc97' : '#e6c26e')}<div><div class="kpi"><b>${Math.round(overallMastery(song, p) * 100)}%</b><span>stăpânirea melodiei</span></div><div class="faint small" style="margin-top:8px">${done.length} din ${plan.blocks.length} blocuri încheiate</div></div></div>
      <div class="coach" style="margin-top:16px">${IC.coach}<div>${advice.map(a => `<p>${esc(a)}</p>`).join('')}</div></div>
      <p class="faint tiny" style="margin:12px 0 0">Programul se recalculează zilnic din rezultatele tale: fragmente noi apar doar când cele în lucru sunt suficient de sigure, iar cele învățate revin la intervale tot mai mari.</p></div></div>`;
    await saveProgress(p);
    (root as any)._plan = plan;
  };
  on(root, '[data-song]', 'change', async (_e, t) => { songId = (t as HTMLSelectElement).value; await kvSet('planSong', songId); render(); });
  on(root, '[data-min]', 'click', (_e, t) => { setSetting('dailyMinutes', Math.max(15, Math.min(90, settings.dailyMinutes + +t.dataset.min!))); render(); });
  on(root, '[data-block]', 'click', async (_e, t) => { engine.ensure(); const plan = (root as any)._plan; const b = plan.blocks.find((x: any) => x.id === t.dataset.block); const p = await getProgress(songId);
    nav.pending = { songId, variant: p.variant || 'original', planBlock: b.id, minutes: b.minutes, back: '#/today', cfg: { mode: b.mode, hands: b.hands, accomp: b.accomp, rate: b.rate, segIds: b.segIds, loop: b.mode !== 'concert', queue: b.queue } }; nav.go('#/play'); });
  await render(); return { el: root };
}

import type { View } from '../app.ts';
import { nav } from '../app.ts';
import { listSongs, getSong } from '../library/library.ts';
import { getProgress, getSessions, overallMastery, memoryPct, masteryColor, estimateDays, MODE_LABEL, type SessionRec } from '../progress/progress.ts';
import { settings } from '../core/settings.ts';
import { el, on, IC, ringSvg } from './dom.ts';
import { esc, dayKey, fmtMin } from '../core/util.ts';

const INK = '#eef0f4', DIM = '#6b7484', GRID = 'rgba(255,255,255,0.07)', SERIES = '#6aa9ff';
const accOf = (s: SessionRec) => (s.notes ? Math.max(0, (s.ok - s.wrong * 0.5) / s.notes) : 0);

/** Linie: precizia pe sesiuni (o singură serie — fără legendă; valorile exacte apar la atingere și în tabel). */
function lineChart(vals: { y: number; label: string }[]): string {
  if (vals.length < 2) return `<p class="faint small">Graficul apare după cel puțin două sesiuni evaluate.</p>`;
  const W = 600, H = 190, L = 34, R = 12, T = 12, B = 22; const x = (i: number) => L + (i / (vals.length - 1)) * (W - L - R), y = (v: number) => T + (1 - v) * (H - T - B);
  const d = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v.y).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Precizia pe sesiuni">${[0, 0.5, 1].map(g => `<line x1="${L}" x2="${W - R}" y1="${y(g)}" y2="${y(g)}" stroke="${GRID}"/><text x="${L - 6}" y="${y(g) + 4}" text-anchor="end" font-size="11" fill="${DIM}">${g * 100}%</text>`).join('')}
  <path d="${d}" fill="none" stroke="${SERIES}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${vals.map((v, i) => `<g><circle cx="${x(i)}" cy="${y(v.y)}" r="${i === vals.length - 1 ? 4.5 : 3}" fill="${SERIES}" stroke="#121722" stroke-width="2"/><circle cx="${x(i)}" cy="${y(v.y)}" r="14" fill="transparent"><title>${esc(v.label)}: ${Math.round(v.y * 100)}%</title></circle></g>`).join('')}
  <text x="${x(vals.length - 1) - 8}" y="${Math.max(14, y(vals[vals.length - 1].y) - 10)}" text-anchor="end" font-size="12" font-weight="700" fill="${INK}">${Math.round(vals[vals.length - 1].y * 100)}%</text></svg>`;
}
/** Bare: minute pe zi, cu linia obiectivului. */
function barChart(days: { key: string; min: number }[], goal: number): string {
  const W = 600, H = 190, L = 34, R = 12, T = 14, B = 24; const max = Math.max(goal * 1.15, ...days.map(d => d.min), 10); const bw = (W - L - R) / days.length; const y = (v: number) => T + (1 - v / max) * (H - T - B);
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Minute de studiu pe zi"><line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="${GRID}"/><line x1="${L}" x2="${W - R}" y1="${y(goal)}" y2="${y(goal)}" stroke="#e6c26e" stroke-dasharray="4 4" opacity="0.7"/><text x="${L - 6}" y="${y(goal) + 4}" text-anchor="end" font-size="11" fill="${DIM}">${goal}</text><text x="${L - 6}" y="${y(0) + 4}" text-anchor="end" font-size="11" fill="${DIM}">0</text>
  ${days.map((d, i) => { const h = Math.max(0, y(0) - y(d.min)); const bx = L + i * bw + 2; return `<g>${d.min > 0 ? `<path d="M${bx} ${y(0)} v${-Math.max(0, h - 4)} q0 -4 4 -4 h${Math.max(0, bw - 12)} q4 0 4 4 v${Math.max(0, h - 4)} z" fill="${SERIES}"/>` : ''}<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent"><title>${d.key}: ${Math.round(d.min)} min</title></rect>${i % 2 === (days.length - 1) % 2 ? `<text x="${L + i * bw + bw / 2}" y="${H - 7}" text-anchor="middle" font-size="10.5" fill="${DIM}">${+d.key.slice(8)}</text>` : ''}</g>`; }).join('')}</svg>`;
}

export async function dashboardView(): Promise<View> {
  const root = el(`<div class="view"></div>`); const sessions = await getSessions(); const today = dayKey(); const songs = listSongs();
  const byDay = new Map<string, number>(); sessions.forEach(s => byDay.set(s.day, (byDay.get(s.day) || 0) + s.sec));
  const dayAt = (off: number) => { const d = new Date(); d.setDate(d.getDate() - off); return dayKey(d); };
  let streak = 0; for (let i = byDay.has(today) ? 0 : 1; byDay.has(dayAt(i)); i++) streak++;
  const todayMin = (byDay.get(today) || 0) / 60; const total = sessions.reduce((a, s) => a + s.sec, 0);
  const evald = sessions.filter(s => s.notes > 0); const week = evald.filter(s => Date.now() - s.t < 7 * 864e5); const prev = evald.filter(s => Date.now() - s.t >= 7 * 864e5 && Date.now() - s.t < 14 * 864e5);
  const mean = (a: SessionRec[]) => (a.length ? a.reduce((x, s) => x + accOf(s), 0) / a.length : -1); const wAcc = mean(week), pAcc = mean(prev);
  const last14 = Array.from({ length: 14 }, (_, i) => { const k = dayAt(13 - i); return { key: k, min: (byDay.get(k) || 0) / 60 }; });
  const cal = Array.from({ length: 7 * 16 }, (_, i) => { const k = dayAt(7 * 16 - 1 - i); const m = (byDay.get(k) || 0) / 60; const lv = m <= 0 ? 0 : m < settings.dailyMinutes * 0.33 ? 1 : m < settings.dailyMinutes * 0.75 ? 2 : m < settings.dailyMinutes ? 3 : 4; return `<i title="${k}: ${Math.round(m)} min" style="background:${['#1a2030', '#23406b', '#2f62a8', '#4a88df', '#8bbcff'][lv]}"></i>`; }).join('');
  const songRows = (await Promise.all(songs.map(async m => { const p = await getProgress(m.id); if (!p.started) return ''; const s = await getSong(m.id); const est = estimateDays(s, p, sessions, settings.dailyMinutes); const mine = sessions.filter(x => x.songId === m.id && x.notes);
    const L = mine.filter(x => x.accL >= 0), R = mine.filter(x => x.accR >= 0); const avg = (a: number[]) => (a.length ? Math.round(100 * a.reduce((x, y) => x + y, 0) / a.length) + '%' : '—');
    return `<div style="padding:14px 0;border-top:1px solid var(--line)"><div class="row"><button class="grow" data-open="${esc(m.id)}" style="text-align:left"><b>${esc(m.title)}</b><div class="faint small">${esc(m.composer)}</div></button><div class="kpi" style="text-align:right"><b>${Math.round(overallMastery(s, p) * 100)}%</b><span>stăpânire</span></div></div>
      <div class="map" style="height:22px;margin-top:10px">${s.segments.map(sg => { const g = p.segs[sg.id]; return `<button style="flex:${(sg.t1 - sg.t0).toFixed(2)};background:${masteryColor(g?.mastery ?? 0, g?.attempts ?? 0)};min-width:4px" title="${esc(sg.name)}"></button>`; }).join('')}</div>
      <div class="row wrap faint small" style="margin-top:8px;gap:16px"><span>Memorare ${Math.round(memoryPct(s, p) * 100)}%</span><span>Studiu ${fmtMin(p.practiceSec)}</span><span>Stânga ${avg(L.map(x => x.accL))}</span><span>Dreapta ${avg(R.map(x => x.accR))}</span><span>Viteză maximă ${mine.length ? Math.round(Math.max(...mine.map(x => x.maxRate)) * 100) + '%' : '—'}</span><span>Serie fără greșeală ${mine.length ? Math.max(...mine.map(x => x.cleanStreak)) : 0}</span><span>${est ? (est.days ? `~${est.days} zile până la final (din ${est.basis})` : 'obiectiv atins') : 'estimare după 5 min de studiu'}</span></div></div>`; }))).join('');
  const recent = [...sessions].reverse().slice(0, 12);
  root.innerHTML = `<div class="view-head"><div><h1>Progres</h1><div class="sub">Toate cifrele provin din sesiunile tale reale, salvate pe acest dispozitiv.</div></div></div>
  ${sessions.length ? '' : `<div class="banner">${IC.chart.replace('<svg', '<svg width="20" height="20"')}Încă nu există sesiuni. Statisticile apar după prima exersare.</div>`}
  <div class="dash">
    <div class="card c3"><h3>Azi</h3><div class="row">${ringSvg(todayMin / settings.dailyMinutes, String(Math.round(todayMin)), `din ${settings.dailyMinutes} min`, todayMin >= settings.dailyMinutes ? '#3ddc97' : '#e6c26e')}</div></div>
    <div class="card c3"><h3>Serie</h3><div class="kpi"><b>${streak} ${streak === 1 ? 'zi' : 'zile'}</b><span>consecutive de studiu</span></div><div class="kpi" style="margin-top:12px"><b>${fmtMin(total)}</b><span>timp total de studiu</span></div></div>
    <div class="card c3"><h3>Precizie · 7 zile</h3><div class="kpi"><b>${wAcc < 0 ? '—' : Math.round(wAcc * 100) + '%'}</b><span>${wAcc >= 0 && pAcc >= 0 ? `${wAcc >= pAcc ? '+' : '−'}${Math.abs(Math.round((wAcc - pAcc) * 100))} puncte față de săptămâna anterioară` : 'comparația apare după două săptămâni'}</span></div></div>
    <div class="card c3"><h3>Sesiuni</h3><div class="kpi"><b>${sessions.length}</b><span>înregistrate</span></div><div class="kpi" style="margin-top:12px"><b>${evald.reduce((a, s) => a + s.wrong, 0)}</b><span>note greșite în total</span></div></div>
    <div class="card c6"><h3>Precizia pe sesiuni (ultimele ${Math.min(30, evald.length)})</h3>${lineChart(evald.slice(-30).map(s => ({ y: accOf(s), label: `${s.day} · ${s.title} · ${MODE_LABEL[s.mode]}` })))}</div>
    <div class="card c6"><h3>Minute pe zi (14 zile) · linia aurie = obiectiv</h3>${barChart(last14, settings.dailyMinutes)}</div>
    <div class="card c4"><h3>Calendar de activitate (16 săptămâni)</h3><div class="cal">${cal}</div><div class="legend"><span><i style="background:#1a2030"></i>fără studiu</span><span><i style="background:#23406b"></i><i style="background:#2f62a8"></i><i style="background:#4a88df"></i><i style="background:#8bbcff"></i>până la obiectiv</span></div></div>
    <div class="card c8"><h3>Melodii în lucru</h3>${songRows || '<p class="faint small">Nicio melodie începută.</p>'}</div>
    <div class="card"><h3>Istoricul sesiunilor</h3>${recent.length ? `<div style="overflow-x:auto"><table class="t"><tr><th>Data</th><th>Melodie</th><th>Mod</th><th>Durată</th><th>Corecte</th><th>Greșite</th><th>Omise</th><th>Ritm</th><th>Viteză max.</th><th>S / D</th></tr>${recent.map(s => `<tr><td>${s.day.slice(8)}.${s.day.slice(5, 7)}</td><td>${esc(s.title)}</td><td>${MODE_LABEL[s.mode]}</td><td class="n">${fmtMin(s.sec)}</td><td class="n">${s.notes ? Math.round(100 * s.ok / s.notes) + '%' : '—'}</td><td class="n">${s.wrong}</td><td class="n">${s.miss}</td><td class="n">${s.rhythm >= 0 ? Math.round(s.rhythm * 100) + '%' : '—'}</td><td class="n">${s.maxRate ? Math.round(s.maxRate * 100) + '%' : '—'}</td><td class="n">${s.accL >= 0 ? Math.round(s.accL * 100) : '—'} / ${s.accR >= 0 ? Math.round(s.accR * 100) : '—'}</td></tr>`).join('')}</table></div>` : '<p class="faint small">Nicio sesiune încă.</p>'}</div>
  </div>`;
  on(root, '[data-open]', 'click', (_e, t) => nav.go('#/song/' + t.dataset.open));
  return { el: root };
}

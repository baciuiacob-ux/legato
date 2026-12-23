import type { View } from '../app.ts';
import { nav, engine } from '../app.ts';
import { getSong, deleteSong, updateSong } from '../library/library.ts';
import { makeVariant, LEVEL_LABEL, type Level } from '../analysis/arrange.ts';
import { getProgress, saveProgress, overallMastery, memoryPct, masteryColor, masteryLabel, getSessions, estimateDays, MODE_LABEL, type Mode, type Hands } from '../progress/progress.ts';
import { dailyAdvice } from '../learning/coach.ts';
import { settings } from '../core/settings.ts';
import { el, on, $, IC, coverSvg, confirmDlg, gtoast } from './dom.ts';
import { esc, fmtTime, fmtMin, dayKey } from '../core/util.ts';

const MODES: { id: Mode; icon: string; desc: string }[] = [
  { id: 'demo', icon: IC.eye, desc: 'Ascultă și urmărește notele, integral sau pe fragmente.' },
  { id: 'wait', icon: IC.step, desc: 'Aplicația te așteaptă la fiecare notă. Timp nelimitat.' },
  { id: 'rhythm', icon: IC.rhythm, desc: 'Note și ritm: corecte, greșite, omise, anticipate, întârziate.' },
  { id: 'progressive', icon: IC.up, desc: 'Pornești rar; viteza crește singură după treceri curate.' },
  { id: 'memory', icon: IC.brain, desc: 'Indicațiile dispar treptat până cânți din memorie.' },
  { id: 'echo', icon: IC.ear, desc: 'Aplicația cântă un fragment scurt, tu îl reproduci.' },
  { id: 'adaptive', icon: IC.target, desc: 'Sesiune generată din pasajele tale problematice.' },
  { id: 'concert', icon: IC.concert, desc: 'Toată melodia, fără opriri, cu evaluare detaliată.' },
];
const state: Record<string, { mode: Mode; hands: Hands; accomp: boolean; rate: number; sel: number[]; level: Level; touched?: boolean }> = {};

export async function songView(id: string): Promise<View> {
  const base = await getSong(id); const p = await getProgress(id); const sessions = await getSessions();
  const st = state[id] ?? (state[id] = { mode: p.started ? 'wait' : 'demo', hands: 'R', accomp: false, rate: 1, sel: [], level: (p.variant as Level) || 'original' });
  const root = el(`<div class="view"></div>`);
  // modurile cu viteză adaptivă pornesc rar, dacă utilizatorul nu a ales altceva
  const effRate = () => (st.touched ? st.rate : st.mode === 'progressive' ? 0.5 : st.mode === 'adaptive' ? 0.7 : st.mode === 'rhythm' ? 0.8 : 1);
  const render = () => {
    const song = makeVariant(base, st.level); const mastery = overallMastery(base, p), mem = memoryPct(base, p); const est = estimateDays(base, p, sessions, settings.dailyMinutes);
    const advice = dailyAdvice(base, p, sessions); const today = dayKey();
    const needSeg = st.mode !== 'concert' && st.mode !== 'adaptive'; const selTxt = st.sel.length ? (st.sel.length === 1 ? `Fragmentul ${st.sel[0] + 1}` : `Fragmentele ${st.sel[0] + 1}–${st.sel[st.sel.length - 1] + 1}`) : 'Toată melodia';
    root.innerHTML = `<div class="row" style="margin-bottom:16px"><button class="btn ghost sm" data-back>${IC.back}Bibliotecă</button><div class="grow"></div>${base.custom ? `<button class="btn ghost sm" data-swap>${IC.hand}Inversează mâinile</button><button class="btn ghost sm danger" data-del>${IC.trash}Șterge</button>` : ''}<button class="btn ghost sm" data-favs>${p.favorite ? IC.starF : IC.star}${p.favorite ? 'Favorită' : 'Adaugă la favorite'}</button></div>
    <div class="song-top"><div>${coverSvg(base.hue, base.title)}</div><div>
      <div class="song-title">${esc(base.title)}</div><div class="muted" style="font-size:17px;margin-top:4px">${esc(base.composer)}</div>
      <div class="tags"><span class="tag">Nivel ${base.difficulty}/5</span><span class="tag">${fmtTime(base.duration)}</span><span class="tag">♩ ${base.tempo}</span><span class="tag">${esc(base.key)}</span><span class="tag">${base.notes.length} note</span><span class="tag">${base.segments.length} fragmente</span>${base.license ? `<span class="tag">${esc(base.license)}</span>` : ''}</div>
      <div class="row wrap" style="gap:26px;margin:6px 0 14px"><div class="kpi"><b>${Math.round(mastery * 100)}%</b><span>stăpânire</span></div><div class="kpi"><b>${Math.round(mem * 100)}%</b><span>memorare</span></div><div class="kpi"><b>${fmtMin(p.practiceSec)}</b><span>timp de studiu</span></div><div class="kpi"><b>${est ? (est.days ? `~${est.days} zile` : 'gata') : '—'}</b><span>${est ? 'estimare până la final' : 'estimare (după 5 min de studiu)'}</span></div></div>
      <div class="coach">${IC.coach}<div>${advice.map(a => `<p>${esc(a)}</p>`).join('')}</div></div>
    </div></div>
    <div class="card" style="margin-top:20px"><div class="row" style="margin-bottom:12px"><h3 style="margin:0" class="grow">Harta melodiei · ${esc(selTxt)}</h3>${st.sel.length ? '<button class="btn ghost sm" data-clear>Toată melodia</button>' : ''}</div>
      <div class="map">${base.segments.map(s => { const g = p.segs[s.id]; return `<button data-seg="${s.id}" class="${st.sel.includes(s.id) ? 'sel' : ''} ${g?.due && g.due <= today && g.attempts ? 'due' : ''}" style="flex:${(s.t1 - s.t0).toFixed(2)};background:${masteryColor(g?.mastery ?? 0, g?.attempts ?? 0)}" title="${esc(s.name)} · ${masteryLabel(g?.mastery ?? 0, g?.attempts ?? 0)}">${s.id + 1}</button>`; }).join('')}</div>
      <div class="legend"><span><i style="background:#2a3140"></i>neînceput</span><span><i style="background:#c8553d"></i>la început</span><span><i style="background:#e08a3c"></i>în lucru</span><span><i style="background:#d9b45a"></i>aproape</span><span><i style="background:#4fbf8b"></i>stăpânit</span><span>● de recapitulat azi</span><span class="grow" style="text-align:right">Atinge un fragment; atinge un al doilea pentru a le lega.</span></div></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr));margin-top:16px">
      <div class="card"><h3>Mod de învățare</h3><div class="modes">${MODES.map(m => `<button class="mode ${st.mode === m.id ? 'on' : ''}" data-mode="${m.id}">${m.icon}<div><b>${MODE_LABEL[m.id]}</b><span>${m.desc}</span></div></button>`).join('')}</div></div>
      <div class="card"><h3>Cum exersezi</h3>
        <div class="set-row"><div class="lbl">Mâini<small>${st.mode === 'demo' ? 'Ce mâini auzi și vezi' : 'Ce mână cânți tu'}</small></div><div class="seg">${(['L', 'R', 'both'] as Hands[]).map(h => `<button data-hands="${h}" class="${st.hands === h ? 'on h-' + h : ''}">${h === 'L' ? 'Stânga' : h === 'R' ? 'Dreapta' : 'Ambele'}</button>`).join('')}</div></div>
        ${st.mode !== 'demo' && st.hands !== 'both' ? `<div class="set-row"><div class="lbl">Aplicația cântă mâna ${st.hands === 'R' ? 'stângă' : 'dreaptă'}<small>${settings.headphones ? 'Căști: acompaniamentul nu ajunge în microfon' : 'Fără căști, notele acompaniamentului sunt ignorate de detector'}</small></div><button class="switch ${st.accomp ? 'on' : ''}" data-accomp></button></div>` : ''}
        ${st.mode !== 'wait' && st.mode !== 'memory' ? `<div class="set-row"><div class="lbl">Viteză${st.mode === 'progressive' || st.mode === 'adaptive' ? ' de pornire' : ''}<small>10%–150%, în trepte de 5%, fără schimbarea tonalității</small></div><div class="stepper"><button data-rate="-1">−</button><b>${Math.round(effRate() * 100)}%</b><button data-rate="1">+</button></div></div>` : ''}
        <div class="set-row"><div class="lbl">Variantă<small>Derivată automat din original, fără note adăugate</small></div><div class="seg">${(['incepator', 'intermediar', 'original'] as Level[]).map(l => `<button data-level="${l}" class="${st.level === l ? 'on' : ''}">${LEVEL_LABEL[l]}</button>`).join('')}</div></div>
        <div class="faint small" style="margin-top:8px">${song.notes.length} note în această variantă · S ${song.notes.filter(n => n.hand === 0).length} / D ${song.notes.filter(n => n.hand === 1).length}</div>
      </div></div>
    ${base.tips.length ? `<div class="card" style="margin-top:16px"><h3>Recomandări de interpretare</h3>${base.tips.map(t => `<p class="muted" style="margin:0 0 6px">• ${esc(t)}</p>`).join('')}${base.source ? `<p class="faint tiny" style="margin:10px 0 0">${esc(base.source)}</p>` : ''}</div>` : ''}
    <div class="startbar"><span class="muted small">${MODE_LABEL[st.mode]} · ${needSeg ? esc(selTxt) : st.mode === 'concert' ? 'Toată melodia' : 'Pasajele slabe'} · ${st.hands === 'both' ? 'ambele mâini' : st.hands === 'R' ? 'mâna dreaptă' : 'mâna stângă'}</span><button class="btn gold lg" data-start>${IC.play}Începe</button></div>`;
  };
  on(root, '[data-back]', 'click', () => nav.go('#/'));
  on(root, '[data-favs]', 'click', async () => { p.favorite = !p.favorite; await saveProgress(p); render(); });
  on(root, '[data-del]', 'click', async () => { if (await confirmDlg('Ștergi melodia?', `„${base.title}” și progresul ei vor fi eliminate de pe acest dispozitiv.`, 'Șterge')) { await deleteSong(id); nav.go('#/'); } });
  on(root, '[data-swap]', 'click', async () => { base.notes.forEach(n => { n.hand = (1 - n.hand) as 0 | 1; n.finger = undefined; }); const { assignFingering } = await import('../analysis/arrange.ts'); assignFingering(base.notes); await updateSong(base); gtoast('Mâinile au fost inversate.'); render(); });
  on(root, '[data-clear]', 'click', () => { st.sel = []; render(); });
  on(root, '[data-seg]', 'click', (_e, t) => { const i = +t.dataset.seg!; if (!st.sel.length || st.sel.length > 1) st.sel = [i]; else if (st.sel[0] === i) st.sel = []; else { const a = Math.min(st.sel[0], i), b = Math.max(st.sel[0], i); st.sel = []; for (let k = a; k <= b; k++) st.sel.push(k); } render(); });
  on(root, '[data-mode]', 'click', (_e, t) => { st.mode = t.dataset.mode as Mode; render(); });
  on(root, '[data-hands]', 'click', (_e, t) => { st.hands = t.dataset.hands as Hands; render(); });
  on(root, '[data-accomp]', 'click', () => { st.accomp = !st.accomp; render(); });
  on(root, '[data-rate]', 'click', (_e, t) => { st.rate = Math.max(0.1, Math.min(1.5, Math.round((effRate() + 0.05 * +t.dataset.rate!) * 20) / 20)); st.touched = true; render(); });
  on(root, '[data-level]', 'click', async (_e, t) => { st.level = t.dataset.level as Level; p.variant = st.level; await saveProgress(p); render(); });
  on(root, '[data-start]', 'click', () => {
    engine.ensure(); // gest al utilizatorului: deblochează sunetul pe iOS
    const all = base.segments.map(s => s.id); let segIds = st.sel.length ? [...st.sel] : all; let queue: number[][] | undefined; let loop = st.mode !== 'concert';
    if (st.mode === 'concert') segIds = all;
    if (st.mode === 'adaptive') { // pasajele problematice, din date reale; fără date → primele fragmente
      const ranked = base.segments.map(s => ({ id: s.id, g: p.segs[s.id] })).filter(x => x.g?.attempts).sort((a, b) => (a.g!.mastery - b.g!.mastery) || (b.g!.errs - a.g!.errs)).slice(0, 4).map(x => x.id);
      const pick = ranked.length ? ranked : all.slice(0, 2); queue = pick.map(i => [i]); segIds = queue[0];
      if (!ranked.length) gtoast('Încă nu există date despre pasajele dificile — pornesc cu primele fragmente.');
    } else if (settings.autoAdvance && st.sel.length === 1 && st.mode !== 'demo') { queue = all.filter(i => i >= st.sel[0]).map(i => [i]); }
    else if (settings.autoAdvance && !st.sel.length && (st.mode === 'wait' || st.mode === 'progressive' || st.mode === 'memory' || st.mode === 'echo')) { queue = all.map(i => [i]); segIds = queue[0]; }
    if (st.mode === 'demo') loop = st.sel.length > 0;
    nav.pending = { songId: id, variant: st.level, back: '#/song/' + id, cfg: { mode: st.mode, hands: st.hands, accomp: st.mode === 'demo' ? false : st.hands === 'both' ? false : st.accomp, rate: st.mode === 'wait' || st.mode === 'memory' ? 1 : st.mode === 'concert' ? Math.max(effRate(), 0.5) : effRate(), segIds, loop, queue } };
    nav.go('#/play');
  });
  render(); return { el: root };
}

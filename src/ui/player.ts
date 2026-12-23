import type { View, PlayRequest } from '../app.ts';
import { nav, engine, input, applyAudioSettings } from '../app.ts';
import { getSong } from '../library/library.ts';
import { makeVariant, type Level } from '../analysis/arrange.ts';
import { Session, type SEvent } from '../learning/session.ts';
import { Stage } from '../render/stage.ts';
import { settings, setSetting, type Settings } from '../core/settings.ts';
import { recordPass, addSession, getProgress, saveProgress, masteryColor, MODE_LABEL, type PassResult, type SongProgress } from '../progress/progress.ts';
import { passFeedback, speak } from '../learning/coach.ts';
import { kvGet, kvSet } from '../progress/store.ts';
import { el, on, $, IC, ringSvg } from './dom.ts';
import { esc, fmtTime, clamp, dayKey } from '../core/util.ts';

export async function playerView(req: PlayRequest): Promise<View> {
  const base = await getSong(req.songId); const song = makeVariant(base, (req.variant as Level) || 'original'); let prog: SongProgress = await getProgress(req.songId);
  const root = el(`<div class="player"><canvas></canvas>
    <div class="hud"><div class="hud-row">
      <button class="ib" data-a="back" aria-label="Înapoi">${IC.back}</button>
      <div class="hud-title"><b>${esc(song.title)}</b><span data-sub></span></div>
      <button class="ib hide-sm" data-a="rw10" aria-label="Înapoi 10 secunde"><span class="t">−10</span></button><button class="ib" data-a="rw5" aria-label="Înapoi 5 secunde"><span class="t">−5</span></button>
      <button class="ib big" data-a="play" aria-label="Redă sau oprește">${IC.play}</button>
      <button class="ib" data-a="restart" aria-label="De la început">${IC.restart}</button>
      <div class="stepper" data-speed><button data-a="slower" aria-label="Mai încet">−</button><b data-rate>100%</b><button data-a="faster" aria-label="Mai repede">+</button></div>
      <button class="ib" data-a="metro" aria-label="Metronom">${IC.metro}</button><button class="ib" data-a="loop" aria-label="Repetare">${IC.loop}</button>
      <button class="ib hide-sm" data-a="A"><span class="t">A</span></button><button class="ib hide-sm" data-a="B"><span class="t">B</span></button><button class="ib hide-sm" data-a="bm" aria-label="Punct favorit">${IC.bookmark}</button>
      <button class="pill" data-a="mic">${IC.micOff}<span data-mictxt>Microfon</span><span class="lvl"><i data-lvl></i></span></button>
      <button class="ib" data-a="pop" aria-label="Opțiuni">${IC.sliders}</button><button class="ib hide-sm" data-a="full" aria-label="Ecran complet">${IC.full}</button>
    </div><div class="prog" data-prog><div class="track" data-track></div><div data-marks></div><div class="head" data-head></div></div><div class="times"><span data-t0>0:00</span><span data-seglbl></span><span data-t1></span></div></div>
    <div class="mini" data-mini><span class="pill" data-minirate></span><span class="pill"><span class="lvl"><i data-lvl2></i></span></span></div>
    <div class="center-msg" data-center hidden><div class="n" data-cn></div><div class="s" data-cs></div></div>
    <div class="loading" data-loading><div><div class="wordmark" style="font-size:22px">LEGATO</div><div class="muted small" style="margin-top:10px">Se încarcă pianul cu coadă…</div><div class="loadbar"><i data-lb></i></div></div></div></div>`);
  const canvas = $<HTMLCanvasElement>('canvas', root); const stage = new Stage(canvas, engine, input); let session: Session; let destroyed = false;
  const hud = $('.hud', root), mini = $('[data-mini]', root); let hudTimer = 0; let popEl: HTMLElement | null = null; let toastEl: HTMLElement | null = null; let toastT = 0; let wake: any = null;
  let A: number | null = null, B: number | null = null; let lastResult: PassResult | null = null; const blockEnd = req.minutes ? Date.now() + req.minutes * 60000 : 0; let blockAnnounced = false;
  const unsub: (() => void)[] = [];

  const toast = (text: string, sub = '', kind = '', ms = 3600) => { toastEl?.remove(); toastEl = el(`<div class="toast ${kind}">${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</div>`); root.appendChild(toastEl); clearTimeout(toastT); toastT = window.setTimeout(() => toastEl?.remove(), ms); };
  const showHud = (stay = false) => { hud.classList.remove('hide'); mini.style.opacity = '0'; clearTimeout(hudTimer); if (!stay && settings.autoHide && session?.running && !popEl) hudTimer = window.setTimeout(() => { if (session.running && !popEl) { hud.classList.add('hide'); mini.style.opacity = '1'; } }, 3200); };
  const setWake = async (onW: boolean) => { try { if (onW && !wake && (navigator as any).wakeLock) wake = await (navigator as any).wakeLock.request('screen'); else if (!onW && wake) { await wake.release(); wake = null; } } catch { /* */ } };

  const buildTrack = () => {
    $('[data-track]', root).innerHTML = song.segments.map(s => { const g = prog.segs[s.id]; return `<i class="${session.segIds.includes(s.id) ? 'in' : ''}" style="flex:${(s.t1 - s.t0).toFixed(2)};background:${masteryColor(g?.mastery ?? 0, g?.attempts ?? 0)}"></i>`; }).join('');
    const px = (t: number) => `${clamp(t / song.duration, 0, 1) * 100}%`;
    $('[data-marks]', root).innerHTML = (A != null ? `<span class="mk" style="left:${px(A)}">A</span>` : '') + (B != null ? `<span class="mk" style="left:${px(B)}">B</span>` : '') + prog.bookmarks.map(b => `<span class="bm" style="left:${px(b)}"></span>`).join('');
    $('[data-t1]', root).textContent = fmtTime(song.duration);
    $('[data-seglbl]', root).textContent = session.segIds.length === song.segments.length ? 'Toată melodia' : session.segIds.length === 1 ? song.segments[session.segIds[0]]?.name ?? '' : `Fragmentele ${session.segIds[0] + 1}–${session.segIds[session.segIds.length - 1] + 1}`;
  };
  const sub = () => { const h = req.cfg.hands === 'both' ? 'ambele mâini' : req.cfg.hands === 'R' ? 'mâna dreaptă' : 'mâna stângă'; const extra = session.mode === 'memory' ? ` · nivel ${session.hint}/4` : ''; $('[data-sub]', root).textContent = `${MODE_LABEL[session.mode]} · ${h}${extra}`; };
  const syncButtons = () => {
    $('[data-a="play"]', root).innerHTML = session.running ? IC.pause : IC.play; $('[data-rate]', root).textContent = `${Math.round(session.rate * 100)}%`; $('[data-minirate]', root).textContent = `${Math.round(session.rate * 100)}%`;
    $('[data-a="metro"]', root).classList.toggle('on', settings.metronome); $('[data-a="loop"]', root).classList.toggle('on', session.cfg.loop);
    $<HTMLElement>('[data-speed]', root).style.display = session.stepwise && session.mode !== 'echo' ? 'none' : '';
  };
  const micUi = () => {
    const b = $('[data-a="mic"]', root); const s = input.micState; b.classList.toggle('on', s === 'on'); b.classList.toggle('warn', s === 'denied' || s === 'lost' || s === 'unsupported');
    b.firstElementChild!.outerHTML = s === 'on' ? IC.mic : IC.micOff; $('[data-mictxt]', root).textContent = s === 'on' ? 'Ascult' : s === 'starting' ? 'Pornesc…' : s === 'denied' ? 'Fără acces' : s === 'lost' ? 'Întrerupt' : s === 'unsupported' ? 'Indisponibil' : 'Microfon';
  };
  const startMic = async () => {
    const s = await input.startMic(); if (destroyed) return; micUi();
    if (s === 'denied') toast('Microfonul nu este disponibil', 'Permite accesul din setările browserului. Până atunci poți cânta pe claviatura de pe ecran sau prin MIDI.', 'down', 6500);
    else if (s === 'unsupported') toast('Acest browser nu oferă acces la microfon', 'Poți cânta pe claviatura de pe ecran sau prin MIDI.', 'down', 6000);
    else if (s === 'on' && !input.profile) toast('Microfon pornit', 'Pentru precizie maximă, fă calibrarea din meniul principal.', '', 4200);
  };

  const onEvent = async (e: SEvent) => {
    if (destroyed) return;
    if (e.type === 'phase') { syncButtons(); setWake(session.running); if (session.running) showHud(); else showHud(true); }
    else if (e.type === 'rate') syncButtons();
    else if (e.type === 'range') { buildTrack(); if (!stage.manualZoom && settings.autoZoom) stage.fitSession(); const sg = song.segments[session.segIds[0]]; if (sg) { toast(sg.name, 'Fragmentul următor', 'up', 2200); speak(sg.name); } }
    else if (e.type === 'wrong') { if (settings.haptics && navigator.vibrate) { try { navigator.vibrate(28); } catch { /* */ } } }
    else if (e.type === 'coach') { toast(e.text, '', e.kind || '', 4200); speak(e.text); sub(); }
    else if (e.type === 'echo') { toast(e.phase === 'listen' ? 'Ascultă' : 'Acum tu', e.phase === 'listen' ? 'Urmărește fragmentul' : 'Reprodu fragmentul din memorie', '', 2000); speak(e.phase === 'listen' ? 'Ascultă' : 'Acum tu'); }
    else if (e.type === 'pass') {
      lastResult = e.result; prog = await recordPass(e.result); buildTrack(); const fb = passFeedback(song, e.result);
      if (e.next !== 'done') { toast(`${Math.round(e.result.acc * 100)}% precizie${e.result.timed ? ` · ritm ${Math.round(e.result.rhythm * 100)}%` : ''}`, fb[0], e.result.acc >= settings.target ? 'up' : '', 4200); speak(fb[0]); }
      if (blockEnd && Date.now() > blockEnd && !blockAnnounced) { blockAnnounced = true; window.setTimeout(() => { toast('Timpul acestui bloc s-a încheiat', 'Poți continua sau reveni la program.', 'up', 5000); speak('Timpul acestui bloc s-a încheiat.'); }, 4300); }
    }
    else if (e.type === 'done') { if (session.mode === 'demo') { syncButtons(); showHud(true); return; } showResults(); }
  };
  const showResults = () => {
    const r = lastResult; if (!r) return; const fb = passFeedback(song, r); speak(`${Math.round(r.acc * 100)} la sută precizie. ${fb[0]}`);
    const hands = [0, 1].map(h => { const o = r.outcomes.filter(x => x.hand === h); return o.length ? Math.round(100 * o.filter(x => x.res !== 'miss' && x.errs === 0).length / o.length) + '%' : '—'; });
    const segAcc = r.segIds.map(id => { const o = r.outcomes.filter(x => x.seg === id); return { id, acc: o.length ? o.filter(x => x.res !== 'miss' && x.errs === 0).length / o.length : 1, n: o.length }; }).filter(x => x.n).sort((a, b) => a.acc - b.acc);
    const weak = segAcc.filter(x => x.acc < 0.85).slice(0, 4);
    const ov = el(`<div class="overlay"><div class="sheet"><h2>${session.mode === 'concert' ? 'Evaluarea concertului' : 'Rezultat'}</h2><div class="muted small">${esc(song.title)} · ${MODE_LABEL[r.mode]} · ${Math.round(r.rate * 100)}% viteză</div>
      <div class="score">${ringSvg(r.acc, Math.round(r.acc * 100) + '%', 'precizie', r.acc >= settings.target ? '#3ddc97' : '#e6c26e')}<div class="stat-grid">
        <div class="stat"><b>${r.ok}</b><span>corecte</span></div><div class="stat"><b>${r.wrong}</b><span>greșite</span></div><div class="stat"><b>${r.miss}</b><span>omise</span></div>
        ${r.timed ? `<div class="stat"><b>${r.early}</b><span>anticipate</span></div><div class="stat"><b>${r.late}</b><span>întârziate</span></div><div class="stat"><b>${Math.round(r.rhythm * 100)}%</b><span>precizie ritmică</span></div>` : ''}
        <div class="stat"><b>${hands[0]}</b><span>mâna stângă</span></div><div class="stat"><b>${hands[1]}</b><span>mâna dreaptă</span></div></div></div>
      <div class="coach">${IC.coach}<div>${fb.map(f => `<p>${esc(f)}</p>`).join('')}${weak.length ? `<p class="muted small">Pasaje de reluat: ${weak.map(w => `fragmentul ${w.id + 1} (${Math.round(w.acc * 100)}%)`).join(', ')}.</p>` : ''}</div></div>
      <div class="row wrap" style="justify-content:flex-end;margin-top:20px"><button class="btn ghost" data-r="back">Înapoi la melodie</button>${weak.length ? '<button class="btn" data-r="weak">Exersează pasajele slabe</button>' : ''}<button class="btn gold" data-r="again">${IC.restart}Încă o dată</button></div></div></div>`);
    root.appendChild(ov);
    on(ov, '[data-r]', 'click', (_e, t) => { ov.remove(); const k = t.dataset.r; if (k === 'back') exit(); else if (k === 'again') { session.restart(); session.play(); } else if (k === 'weak') { session.cfg.mode = 'adaptive'; session.cfg.loop = true; session.cfg.queue = weak.map(w => [w.id]); session.queueIdx = 0; session.setRate(Math.min(session.rate, 0.7)); session.setSegments(session.cfg.queue[0]); sub(); syncButtons(); session.play(); } });
  };

  const popover = () => {
    if (popEl) { popEl.remove(); popEl = null; return; }
    const sw = (k: keyof Settings, label: string, small = '') => `<div class="set-row"><div class="lbl">${label}${small ? `<small>${small}</small>` : ''}</div><button class="switch ${settings[k] ? 'on' : ''}" data-sw="${k}"></button></div>`;
    const rg = (k: keyof Settings, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => `<div class="set-row"><div class="lbl">${label}</div><div class="ctl"><input type="range" data-rg="${k}" min="${min}" max="${max}" step="${step}" value="${settings[k]}"><span class="val">${fmt(settings[k] as number)}</span></div></div>`;
    popEl = el(`<div class="pop">${sw('labels', 'Denumirile notelor')}${sw('fingers', 'Digitație (1–5)')}${sw('keyLabels', 'Note pe claviatură')}${sw('octaves', 'Numărul octavei')}${sw('handsOverlay', 'Mâini-ghid', 'Poziție schematică a degetelor')}
      ${rg('noteScale', 'Mărimea textului', 0.7, 1.6, 0.05, v => Math.round(v * 100) + '%')}${rg('lookahead', 'Anticipare', 3, 8, 0.5, v => v + ' s')}
      <div class="set-row"><div class="lbl">Zoom claviatură</div><div class="ctl"><button class="btn sm" data-z="out">${IC.zoomOut}</button><button class="btn sm" data-z="auto">Auto</button><button class="btn sm" data-z="in">${IC.zoomIn}</button></div></div>
      ${rg('volL', 'Volum mâna stângă', 0, 1.3, 0.05, v => Math.round(v * 100) + '%')}${rg('volR', 'Volum mâna dreaptă', 0, 1.3, 0.05, v => Math.round(v * 100) + '%')}${rg('reverb', 'Reverberație', 0, 1, 0.05, v => Math.round(v * 100) + '%')}
      ${sw('countIn', 'Numărătoare inversă')}${sw('headphones', 'Folosesc căști', 'Acompaniamentul nu mai este filtrat din microfon')}${sw('voice', 'Instrucțiuni vocale')}${sw('autoAdvance', 'Treci automat la fragmentul următor')}${sw('autoHide', 'Ascunde comenzile în timpul interpretării')}
      ${rg('tolMs', 'Toleranță ritmică', 60, 250, 10, v => v + ' ms')}</div>`);
    root.appendChild(popEl); showHud(true);
    on(popEl, '[data-sw]', 'click', (_e, t) => { const k = t.dataset.sw as keyof Settings; setSetting(k, !settings[k] as never); t.classList.toggle('on'); if (k === 'voice' && settings.voice) speak('Instrucțiunile vocale sunt active.'); });
    on(popEl, '[data-rg]', 'input', (_e, t) => { const k = t.dataset.rg as keyof Settings; const v = +(t as HTMLInputElement).value; setSetting(k, v as never); const fm: Record<string, (v: number) => string> = { noteScale: x => Math.round(x * 100) + '%', lookahead: x => x + ' s', tolMs: x => x + ' ms' }; t.nextElementSibling!.textContent = (fm[k] ?? ((x: number) => Math.round(x * 100) + '%'))(v); applyAudioSettings(); });
    on(popEl, '[data-z]', 'click', (_e, t) => { const z = t.dataset.z; if (z === 'auto') { stage.manualZoom = false; stage.fitSession(); } else stage.zoom(z === 'in' ? 0.82 : 1.22); });
  };

  const exit = () => nav.go(req.back);
  const act: Record<string, () => void> = {
    back: exit, play: () => { session.toggle(); if (session.running && session.mode !== 'demo' && input.micState === 'off') startMic(); }, restart: () => { session.restart(); session.play(); },
    rw5: () => session.rewind(5), rw10: () => session.rewind(10), slower: () => session.setRate(session.rate - 0.05), faster: () => session.setRate(session.rate + 0.05),
    metro: () => { setSetting('metronome', !settings.metronome); syncButtons(); }, loop: () => { session.cfg.loop = !session.cfg.loop; syncButtons(); toast(session.cfg.loop ? 'Repetare automată pornită' : 'Repetare oprită', session.cfg.loop ? '' : 'Interpretarea continuă până la sfârșitul selecției.', '', 1800); },
    A: () => { A = Math.max(0, session.pos); if (B != null && B > A + 0.5) session.setRangeAB(A, B); buildTrack(); toast('Punctul A fixat', B == null ? 'Mergi la sfârșitul pasajului și apasă B.' : '', '', 2200); },
    B: () => { B = Math.max(0, session.pos); if (A == null) A = session.t0; if (B > A + 0.5) { session.setRangeAB(A, B); toast('Interval A–B activ', `${fmtTime(A)} – ${fmtTime(B)}`, 'up', 2200); } else { B = null; toast('B trebuie să fie după A', '', 'down', 2000); } buildTrack(); },
    bm: async () => { const t = Math.max(0, +session.pos.toFixed(1)); const near = prog.bookmarks.findIndex(b => Math.abs(b - t) < 1.5); if (near >= 0) { prog.bookmarks.splice(near, 1); toast('Punct favorit șters', '', '', 1500); } else { prog.bookmarks.push(t); prog.bookmarks.sort((a, b) => a - b); toast('Punct favorit salvat', fmtTime(t), 'up', 1800); } await saveProgress(prog); buildTrack(); },
    mic: () => { if (input.micState === 'on') { input.stopMic(); micUi(); } else startMic(); }, pop: popover,
    full: () => { const d = document as any, e = document.documentElement as any; if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen)?.call(d); else (e.requestFullscreen || e.webkitRequestFullscreen)?.call(e)?.catch?.(() => toast('Ecranul complet nu este disponibil aici', 'Pe iPhone, adaugă aplicația pe ecranul principal.', '', 3500)); },
  };
  on(root, '[data-a]', 'click', (_e, t) => { act[t.dataset.a!]?.(); showHud(); });
  root.addEventListener('pointerdown', e => { if (popEl && !(e.target as HTMLElement).closest('.pop') && !(e.target as HTMLElement).closest('[data-a="pop"]')) { popEl.remove(); popEl = null; } }, true);
  // bara de progres: atingere/glisare, salt la puncte favorite
  const progEl = $('[data-prog]', root); let dragging = false;
  const seekAt = (e: PointerEvent) => { const r = progEl.getBoundingClientRect(); let t = clamp((e.clientX - r.left) / r.width, 0, 1) * song.duration; const bm = prog.bookmarks.find(b => Math.abs(b - t) / song.duration * r.width < 12); if (bm != null) t = bm; if (t < session.t0 || t > session.t1) { session.segIds = song.segments.map(s => s.id); session.t0 = 0; session.t1 = song.duration + 0.01; A = B = null; buildTrack(); } session.seek(t); };
  progEl.addEventListener('pointerdown', e => { dragging = true; progEl.setPointerCapture(e.pointerId); seekAt(e); showHud(true); }); progEl.addEventListener('pointermove', e => { if (dragging) seekAt(e); }); progEl.addEventListener('pointerup', () => { dragging = false; showHud(); });
  const onKey = (e: KeyboardEvent) => { if (e.code === 'Space') { e.preventDefault(); act.play(); } else if (e.key === 'ArrowLeft') act.rw5(); else if (e.key === '-' ) act.slower(); else if (e.key === '+' || e.key === '=') act.faster(); else if (e.key === 'Escape') exit(); else return; showHud(); };
  window.addEventListener('keydown', onKey);
  unsub.push(input.state.on(s => { micUi(); if (s === 'lost') { toast('Microfonul s-a întrerupt', 'Atinge „Microfon” pentru a-l reporni. Progresul este păstrat.', 'down', 6000); if (session.timed && session.running) session.pause(); } }));
  const onVis = () => { if (document.visibilityState === 'hidden' && session?.running) session.pause(); else if (document.visibilityState === 'visible' && session?.running) setWake(true); };
  document.addEventListener('visibilitychange', onVis);

  // încărcare
  (async () => {
    applyAudioSettings(); engine.ensure(); applyAudioSettings();
    let lo = 127, hi = 0; for (const n of song.notes) { if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; }
    const lb = $('[data-lb]', root);
    try { await engine.loadRange(lo, hi, f => { lb.style.width = `${Math.round(f * 100)}%`; }); } catch { /* sunetul poate lipsi offline; aplicația rămâne utilizabilă */ }
    if (destroyed) return;
    session = new Session({ ...req.cfg, song }, engine, input); stage.session = session; (window as any).__legato.session = session; (window as any).__legato.stage = stage; stage.fitSession(true); stage.onTap = () => { if (hud.classList.contains('hide')) showHud(); else if (session.running) { hud.classList.add('hide'); mini.style.opacity = '1'; } }; stage.onScrub = () => showHud(true);
    unsub.push(session.ev.on(onEvent)); stage.start(); buildTrack(); sub(); syncButtons(); micUi(); $('[data-loading]', root).remove();
    const head = $<HTMLElement>('[data-head]', root), t0 = $('[data-t0]', root), lvl = $<HTMLElement>('[data-lvl]', root), lvl2 = $<HTMLElement>('[data-lvl2]', root), center = $<HTMLElement>('[data-center]', root), cn = $('[data-cn]', root), cs = $('[data-cs]', root);
    const ui = () => { if (destroyed) return; requestAnimationFrame(ui);
      head.style.left = `${clamp(session.pos / song.duration, 0, 1) * 100}%`; t0.textContent = fmtTime(Math.max(0, session.pos));
      const l = `${clamp(Math.sqrt(input.level) * 260, 0, 100)}%`; lvl.style.width = l; lvl2.style.width = l;
      if (session.phase === 'countin') { const bl = song.beats.length > 1 ? song.beats[1] - song.beats[0] : 0.5; center.hidden = false; cn.textContent = String(Math.max(1, Math.ceil((session.t0 - session.pos) / bl))); cs.textContent = 'pregătește-te'; }
      else if (session.phase === 'paused' && session.pos <= session.t0 && !session.passes) { center.hidden = false; cn.textContent = ''; cs.textContent = 'Apasă ▶ pentru a începe'; }
      else center.hidden = true;
    }; ui();
    if (req.cfg.mode !== 'demo') await startMic();
    if (destroyed) return;
    session.play(); showHud();
    const intro: Record<string, string> = { wait: 'Cântă nota aurie. Te aștept.', rhythm: 'Urmează ritmul: lovește nota când atinge linia aurie.', progressive: 'Pornim rar. Viteza crește după trei treceri curate.', memory: 'Începem cu toate indicațiile. Vor dispărea treptat.', echo: '', concert: 'Concert: fără opriri. Succes!', adaptive: 'Lucrăm pasajele tale cele mai fragile.', demo: '' };
    if (intro[req.cfg.mode]) { toast(intro[req.cfg.mode], '', '', 3200); speak(intro[req.cfg.mode]); }
  })();

  return { el: root, destroy: async () => {
    destroyed = true; window.removeEventListener('keydown', onKey); document.removeEventListener('visibilitychange', onVis); clearTimeout(hudTimer); clearTimeout(toastT); setWake(false); unsub.forEach(f => f());
    stage.destroy(); if (session) { const s = session.summary(); session.dispose(); if (s && session.mode !== 'demo') { await addSession(s); const p = await getProgress(req.songId); p.practiceSec += s.sec; await saveProgress(p); if (req.planBlock) { const key = `plan:${dayKey()}:${req.songId}`; const d = await kvGet<string[]>(key, []); if (!d.includes(req.planBlock) && s.sec >= 45) { d.push(req.planBlock); await kvSet(key, d); } } } else if (s) { const p = await getProgress(req.songId); p.practiceSec += 0; await saveProgress(p); } }
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
  } };
}

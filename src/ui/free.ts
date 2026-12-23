import type { View } from '../app.ts';
import { engine, input, applyAudioSettings } from '../app.ts';
import { Stage } from '../render/stage.ts';
import { el, on, $, IC } from './dom.ts';
import { noteName, octaveOf, midiFreq, clamp } from '../core/util.ts';
import { settings } from '../core/settings.ts';

/** Mod liber / test: nota detectată, octava, frecvența, abaterea în cenți și încrederea, în timp real. */
export async function freeView(): Promise<View> {
  const root = el(`<div class="free"><canvas></canvas><div class="readout"><div><div class="bignote" data-note>—</div><div class="cents"><i data-cents></i></div>
    <div class="ro-grid"><span>Frecvență</span><b data-freq>—</b><span>Abatere</span><b data-dev>—</b><span>Încredere</span><b data-conf>—</b><span>Sursă</span><b data-src>—</b><span>Note active</span><b data-act>—</b></div></div></div>
    <div style="position:absolute;right:18px;top:calc(16px + var(--sat));display:flex;gap:8px;align-items:center;z-index:2;flex-wrap:wrap;justify-content:flex-end">
    <span class="pill"><span class="lvl" style="width:70px"><i data-lvl></i></span></span><button class="pill" data-mic>${IC.micOff}<span data-mictxt>Pornește microfonul</span></button><button class="pill" data-midi>MIDI</button><button class="pill" data-z="out">${IC.zoomOut}</button><button class="pill" data-z="in">${IC.zoomIn}</button></div>
    <div data-msg class="muted small" style="position:absolute;left:18px;bottom:calc(32% + 14px);z-index:2;max-width:520px"></div></div>`);
  const stage = new Stage($<HTMLCanvasElement>('canvas', root), engine, input); stage.fitRange(36, 96, true); stage.start(); let dead = false; const held = new Map<number, number>();
  const ui = { note: $('[data-note]', root), freq: $('[data-freq]', root), dev: $('[data-dev]', root), conf: $('[data-conf]', root), src: $('[data-src]', root), act: $('[data-act]', root), cents: $<HTMLElement>('[data-cents]', root), lvl: $<HTMLElement>('[data-lvl]', root), msg: $('[data-msg]', root) };
  const micUi = () => { const s = input.micState; const b = $('[data-mic]', root); b.classList.toggle('on', s === 'on'); b.classList.toggle('warn', s === 'denied' || s === 'lost' || s === 'unsupported'); $('[data-mictxt]', root).textContent = s === 'on' ? 'Ascult pianul' : s === 'denied' ? 'Acces refuzat' : s === 'lost' ? 'Întrerupt — repornește' : s === 'unsupported' ? 'Microfon indisponibil' : 'Pornește microfonul';
    ui.msg.textContent = s === 'on' ? (input.profile ? '' : 'Sfat: calibrarea îmbunătățește precizia pentru pianul și camera ta.') : s === 'denied' ? 'Accesul la microfon a fost refuzat. Permite-l din setările browserului, apoi reîncearcă. Claviatura de pe ecran funcționează oricum.' : 'Apasă orice clapă a pianului tău sau cântă direct pe ecran. Sunetul este analizat local, pe dispozitiv.'; };
  const offs = [
    input.note.on(n => { const now = performance.now(); stage.trails.push({ midi: n.midi, t0: now, t1: n.source === 'mic' ? 0 : 0, conf: n.conf }); held.set(n.midi, now);
      ui.note.innerHTML = `${noteName(n.midi, settings.flats)}<sub>${octaveOf(n.midi)}</sub>`; const f = n.freq ?? midiFreq(n.midi, settings.a4); ui.freq.textContent = `${f.toFixed(1)} Hz`;
      const c = n.cents ?? 0; ui.dev.textContent = n.source === 'mic' ? `${c >= 0 ? '+' : ''}${c.toFixed(0)} cenți` : '—'; ui.cents.style.left = `${50 + clamp(c, -50, 50)}%`; ui.cents.style.background = Math.abs(c) < 12 ? 'var(--green)' : 'var(--orange)';
      ui.conf.textContent = `${Math.round(n.conf * 100)}%`; ui.src.textContent = n.source === 'mic' ? 'microfon' : n.source === 'midi' ? 'MIDI' : 'ecran'; }),
    input.off.on(o => { const tr = [...stage.trails].reverse().find(t => t.midi === o.midi && !t.t1); if (tr) tr.t1 = performance.now(); held.delete(o.midi); }),
    input.state.on(micUi),
  ];
  const loop = () => { if (dead) return; requestAnimationFrame(loop); const now = performance.now(); ui.lvl.style.width = `${clamp(Math.sqrt(input.level) * 260, 0, 100)}%`;
    if (input.micState === 'on') { const act = new Set(input.active); for (const t of stage.trails) if (!t.t1 && !act.has(t.midi) && now - t.t0 > 140 && ![...stage.touches.values()].includes(t.midi)) t.t1 = now; ui.act.textContent = input.active.length ? input.active.map(m => noteName(m) + octaveOf(m)).join(' ') : '—'; } };
  loop();
  on(root, '[data-mic]', 'click', async () => { engine.ensure(); if (input.micState === 'on') input.stopMic(); else await input.startMic(); micUi(); });
  on(root, '[data-midi]', 'click', async (_e, t) => { const s = await input.startMidi(); t.classList.toggle('on', s === 'on'); t.textContent = s === 'on' ? `MIDI: ${input.midiName || 'niciun dispozitiv'}` : s === 'unsupported' ? 'MIDI indisponibil în acest browser' : 'MIDI refuzat'; });
  on(root, '[data-z]', 'click', (_e, t) => stage.zoom(t.dataset.z === 'in' ? 0.8 : 1.25));
  root.addEventListener('pointerdown', () => { engine.ensure(); applyAudioSettings(); if (!engine.hasRange(36, 96)) engine.loadRange(36, 96); }, { once: true });
  micUi(); return { el: root, destroy: () => { dead = true; offs.forEach(f => f()); stage.destroy(); } };
}

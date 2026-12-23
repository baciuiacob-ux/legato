import type { View } from '../app.ts';
import { engine, input, nav } from '../app.ts';
import type { CalProfile, DetFrame } from '../pitch/input.ts';
import { el, on, $, IC, ringSvg } from './dom.ts';
import { noteName, octaveOf, esc, isBlack } from '../core/util.ts';
import { setSetting } from '../core/settings.ts';

interface Task { label: string; notes: number[]; kind: 'single' | 'chord' | 'repeat' | 'pedal' | 'dyn'; hint: string; dyn?: 'soft' | 'normal' | 'loud' }
const nm = (m: number) => `${noteName(m)}${octaveOf(m)}`;
const STEP2: Task[] = [[36, 'registrul grav'], [45, 'registrul grav'], [57, 'registrul mediu'], [60, 'Do central'], [66, 'clapă neagră'], [76, 'registrul acut'], [82, 'clapă neagră, acut'], [84, 'registrul acut']].map(([m, h]) => ({ label: nm(m as number), notes: [m as number], kind: 'single' as const, hint: h as string }));
const STEP3: Task[] = [['soft', 'încet (pianissimo)'], ['normal', 'normal'], ['loud', 'puternic (forte)']].map(([d, h]) => ({ label: 'Do4', notes: [60], kind: 'dyn' as const, dyn: d as any, hint: `Cântă Do central ${h}` }));
const STEP4: Task[] = [
  { label: 'Do4 + Mi4', notes: [60, 64], kind: 'chord', hint: 'Două note simultan' }, { label: 'Re4 + La4', notes: [62, 69], kind: 'chord', hint: 'Două note simultan' },
  { label: 'Do4 + Mi4 + Sol4', notes: [60, 64, 67], kind: 'chord', hint: 'Acord de trei note' }, { label: 'La3 + Do4 + Mi4', notes: [57, 60, 64], kind: 'chord', hint: 'Acord de trei note' },
  { label: 'Do3 + Mi4 + Sol4', notes: [48, 64, 67], kind: 'chord', hint: 'Ambele mâini: stânga Do3, dreapta Mi4 + Sol4' },
  { label: 'Sol4 × 4', notes: [67], kind: 'repeat', hint: 'Aceeași notă de patru ori, repede' }, { label: 'Do4 cu pedală', notes: [60], kind: 'pedal', hint: 'Ține pedala apăsată, cântă Do4 o singură dată și lasă să sune 3 secunde' },
];

/** Calibrare asistată în 5 etape. Toate valorile din raport sunt măsurate, nu presupuse. */
export async function calibrateView(): Promise<View> {
  const root = el(`<div class="view"><div class="wiz"><div class="view-head"><div><h1>Calibrare</h1><div class="sub">Potrivește recunoașterea cu pianul și camera ta. Durează aproximativ două minute.</div></div><button class="btn ghost sm" data-exit>${IC.x}Închide</button></div><div class="wiz-steps">${[0, 1, 2, 3, 4].map(i => `<i data-ws="${i}"></i>`).join('')}</div><div class="card" data-body></div></div></div>`);
  const body = $('[data-body]', root); let dead = false; let off: (() => void)[] = []; const clear = () => { off.forEach(f => f()); off = []; };
  const res = { noiseRms: 0, noise: [] as number[], cents: [] as number[], singles: 0, singlesOk: 0, lat: [] as number[], amp: { soft: 0, normal: 0, loud: 0 }, polyOk: 0, polyTotal: 0, repOk: 0, repTotal: 0, pedalFalse: -1, skipped: 0 };
  const step = (i: number) => root.querySelectorAll('[data-ws]').forEach((e, k) => e.classList.toggle('on', k <= i));
  const meter = `<div class="meter"><i data-meter></i></div>`;
  const runMeter = () => off.push(input.frame.on(f => { const m = $<HTMLElement>('[data-meter]', root); if (m) m.style.width = `${Math.min(100, Math.sqrt(f.rms) * 260)}%`; }));

  const intro = () => { step(-1); body.innerHTML = `<div class="prompt"><div class="big">Pregătire</div><p class="hint">Așază telefonul sau tableta pe suportul de partituri, cu microfonul spre corzi. Fă liniște în cameră și nu folosi căști cu microfon.</p><p class="faint small">Sunetul este analizat exclusiv pe acest dispozitiv; nu se înregistrează și nu se trimite nimic.</p><div data-err class="small" style="color:#ff8d90;min-height:20px;margin-top:8px"></div><button class="btn gold lg" data-go>${IC.mic}Pornește microfonul</button></div>`; };
  on(root, '[data-go]', 'click', async () => { engine.ensure(); const s = await input.startMic(); if (s !== 'on') { $('[data-err]', root).textContent = s === 'denied' ? 'Accesul la microfon a fost refuzat. Permite-l din setările browserului și încearcă din nou.' : 'Acest browser nu oferă acces la microfon (este nevoie de HTTPS și de un browser modern).'; return; } stage1(); });
  on(root, '[data-exit]', 'click', () => nav.go('#/'));

  const stage1 = () => { // mediul ambiental
    step(0); clear(); input.post({ noise: [], sens: 1 }); input.wantSpectrum(true);
    body.innerHTML = `<h3>Etapa 1 din 5 · Mediul ambiental</h3><div class="prompt"><div class="big">Liniște, te rog</div><p class="hint">Măsor zgomotul de fond timp de 3 secunde. Nu cânta încă.</p></div>${meter}<div class="row" style="margin-top:14px"><span class="muted small grow" data-st>Măsurare…</span></div>`;
    runMeter(); const rms: number[] = []; let maxSpec: Float32Array | null = null; const t0 = performance.now(); let n = 0;
    off.push(input.frame.on(f => { if (++n < 45) return; rms.push(f.rms); if (f.spectrum) { if (!maxSpec) maxSpec = new Float32Array(f.spectrum.length); for (let i = 0; i < maxSpec.length; i++) if (f.spectrum[i] > maxSpec[i]) maxSpec[i] = f.spectrum[i]; }
      if (performance.now() - t0 > 3600) { clear(); input.wantSpectrum(false); rms.sort((a, b) => a - b); res.noiseRms = rms[Math.floor(rms.length * 0.6)] || 0; res.noise = maxSpec ? Array.from(maxSpec, v => v * 1.15) : [];
        const db = 20 * Math.log10(res.noiseRms + 1e-7); const loud = db > -38, mid = db > -50; input.post({ noise: res.noise });
        body.innerHTML = `<h3>Etapa 1 din 5 · Mediul ambiental</h3><div class="prompt"><div class="big" style="color:${loud ? 'var(--red)' : mid ? 'var(--orange)' : 'var(--green)'}">${db.toFixed(0)} dBFS</div><p class="hint">${loud ? 'Prea mult zgomot de fond. Oprește sursele de zgomot (televizor, ventilator, fereastră) și măsoară din nou.' : mid ? 'Zgomot moderat. Recunoașterea funcționează, dar notele foarte încete pot fi ratate.' : 'Mediu liniștit — ideal pentru recunoaștere.'}</p></div>${meter}<div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn ghost" data-again1>Măsoară din nou</button><button class="btn gold" data-next2>Continuă</button></div>`; runMeter(); }
    }));
  };
  on(root, '[data-again1]', 'click', stage1); on(root, '[data-next2]', 'click', () => runTasks(1, 'Etapa 2 din 5 · Identificarea pianului', STEP2, () => runTasks(2, 'Etapa 3 din 5 · Intensitatea', STEP3, () => runTasks(3, 'Etapa 4 din 5 · Polifonia', STEP4, report))));

  const runTasks = (si: number, title: string, tasks: Task[], next: () => void) => {
    step(si); const marks: ('ok' | 'bad' | '')[] = tasks.map(() => ''); let i = 0;
    const draw = (msg = '') => { const t = tasks[i]; body.innerHTML = `<h3>${title}</h3><div class="prompt"><div class="big">${esc(t.label)}</div><p class="hint">${esc(t.hint)}${t.kind === 'single' ? (isBlack(t.notes[0]) ? '' : '') : ''}</p><p class="small" data-fb style="min-height:22px;color:var(--dim)">${esc(msg)}</p></div>${meter}<div class="checks">${tasks.map((x, k) => `<span class="${marks[k]} ${k === i ? 'cur' : ''}">${esc(x.label)}</span>`).join('')}</div><div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn ghost sm" data-skip>Sari peste</button></div>`; runMeter(); };
    const advance = (ok: boolean, msg: string) => { marks[i] = ok ? 'ok' : 'bad'; clear(); i++; if (i >= tasks.length) { setTimeout(() => !dead && next(), 500); return; } draw(msg); setTimeout(() => !dead && listen(), 650); };
    const listen = () => {
      clear(); runMeter(); const t = tasks[i]; input.setExpected(t.kind === 'single' ? [] : t.notes); let got: { midi: number; cents: number; amp: number; at: number; conf: number }[] = []; let firstAt = 0; let riseAt = 0; let timer = 0; const thr = Math.max(res.noiseRms * 4, 0.004);
      const finish = () => { clear(); clearTimeout(timer); const set = new Set(got.map(g => g.midi)); const want = t.notes;
        if (t.kind === 'single') { res.singles++; const g = got[0]; const ok = g && g.midi === want[0]; if (ok) { res.singlesOk++; if (want[0] >= 48 && want[0] <= 84) res.cents.push(g.cents); if (riseAt) res.lat.push(Math.max(0, g.at - riseAt)); } advance(!!ok, ok ? `${nm(want[0])} recunoscut (${g.cents >= 0 ? '+' : ''}${g.cents.toFixed(0)} cenți, încredere ${Math.round(g.conf * 100)}%).` : `Am auzit ${g ? nm(g.midi) : 'nimic'} în loc de ${nm(want[0])}.`); }
        else if (t.kind === 'dyn') { const g = got.find(x => x.midi === 60); if (g) (res.amp as any)[t.dyn!] = g.amp; advance(!!g, g ? 'Înregistrat.' : 'Nu am recunoscut Do4.'); }
        else if (t.kind === 'chord') { res.polyTotal += want.length; const hit = want.filter(m => set.has(m)).length; res.polyOk += hit; advance(hit === want.length, `${hit} din ${want.length} note recunoscute${hit < want.length ? ` (lipsă: ${want.filter(m => !set.has(m)).map(nm).join(', ')})` : ''}.`); }
        else if (t.kind === 'repeat') { const c = got.filter(g => g.midi === want[0]).length; res.repTotal += 4; res.repOk += Math.min(4, c); advance(c >= 4, `${Math.min(c, 9)} atacuri detectate din 4.`); }
        else { const extra = got.filter((g, k) => k > 0).length; res.pedalFalse = extra; advance(extra === 0, extra ? `${extra} atacuri false în timpul rezonanței.` : 'Nicio notă falsă în timpul rezonanței.'); }
      };
      off.push(input.frame.on((f: DetFrame) => { if (!riseAt && f.rms > thr) riseAt = performance.now(); if (riseAt && !firstAt && f.rms < thr * 0.5 && performance.now() - riseAt > 400) riseAt = 0; }));
      off.push(input.note.on(n => { if (n.source !== 'mic') return; const now = performance.now(); if (!firstAt) { firstAt = now; timer = window.setTimeout(finish, t.kind === 'single' || t.kind === 'dyn' ? 380 : t.kind === 'chord' ? 900 : t.kind === 'repeat' ? 2600 : 3200); const fb = $('[data-fb]', root); if (fb) fb.textContent = 'Ascult…'; }
        if (t.kind === 'chord' || t.kind === 'single' || t.kind === 'dyn') { if (!got.some(g => g.midi === n.midi)) got.push({ midi: n.midi, cents: n.cents ?? 0, amp: n.vel, at: now, conf: n.conf }); } else got.push({ midi: n.midi, cents: n.cents ?? 0, amp: n.vel, at: now, conf: n.conf }); }));
      // amplitudinea brută pentru etapa de intensitate
      if (t.kind === 'dyn') off.push(input.frame.on(f => { for (const o of f.onsets) if (o.midi === 60) { const g = got.find(x => x.midi === 60); if (g) g.amp = o.amp; else got.push({ midi: 60, cents: o.cents, amp: o.amp, at: performance.now(), conf: o.conf }); } }));
    };
    const skipH = () => { res.skipped++; advance(false, 'Sărit.'); };
    body.onclick = e => { if ((e.target as HTMLElement).closest('[data-skip]')) skipH(); };
    draw(); listen();
  };

  const report = async () => {
    step(4); clear(); body.onclick = null; input.setExpected([]);
    const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
    const cents = med(res.cents); const a4 = +(440 * Math.pow(2, cents / 1200)).toFixed(1); const lat = res.lat.length ? med(res.lat) : -1;
    const sens = res.amp.soft > 0 ? Math.max(0.6, Math.min(4, 0.012 / res.amp.soft)) : 1; const db = 20 * Math.log10(res.noiseRms + 1e-7);
    const sAcc = res.singles ? res.singlesOk / res.singles : 0, pAcc = res.polyTotal ? res.polyOk / res.polyTotal : 0, rAcc = res.repTotal ? res.repOk / res.repTotal : 0;
    const quality = Math.round(100 * (0.4 * sAcc + 0.3 * pAcc + 0.15 * rAcc + 0.15 * (db < -50 ? 1 : db < -38 ? 0.6 : 0.2)));
    const notes: string[] = [];
    if (db > -38) notes.push('Zgomotul de fond este ridicat: apropie dispozitivul de pian sau redu zgomotul din cameră.');
    if (sAcc < 0.9) notes.push('Unele note individuale nu au fost recunoscute: verifică poziția microfonului (spre corzi, fără obstacole) și repetă calibrarea.');
    if (pAcc < 0.85 && res.polyTotal) notes.push('La acorduri, cântă notele ferm și simultan; în modul „Pas cu pas” poți ridica toleranța din Setări.');
    if (Math.abs(cents) > 12) notes.push(`Pianul este acordat cu ${cents > 0 ? '+' : ''}${cents.toFixed(0)} cenți față de La = 440 Hz; detectorul a fost ajustat la ${a4} Hz.`);
    if (res.pedalFalse > 0) notes.push('Cu pedala apăsată apar atacuri false; folosește pedala cu moderație în modurile cu evaluare ritmică.');
    if (res.amp.soft && res.amp.loud && res.amp.loud / res.amp.soft < 1.8) notes.push('Diferența dintre încet și puternic este mică — posibil control automat al volumului în dispozitiv.');
    if (res.skipped) notes.push(`${res.skipped} probe au fost sărite; rezultatele lor nu sunt incluse.`);
    if (!notes.length) notes.push('Semnal foarte bun. Nu sunt necesare ajustări.');
    const p: CalProfile = { date: Date.now(), noiseRms: res.noiseRms, noiseDb: db, noise: res.noise, a4, sens, ampSoft: res.amp.soft, ampNormal: res.amp.normal, ampLoud: res.amp.loud, singles: res.singles, singlesOk: res.singlesOk, polyOk: res.polyOk, polyTotal: res.polyTotal, repeatOk: res.repOk, repeatTotal: res.repTotal, pedalFalse: res.pedalFalse, latencyMs: lat, baseLatencyMs: Math.round((engine.ctx?.baseLatency || 0) * 1000), quality, notes };
    await input.saveProfile(p); setSetting('a4', a4); if (lat > 0) setSetting('latencyMs', Math.round(Math.min(160, Math.max(40, lat + 20))));
    body.innerHTML = `<h3>Etapa 5 din 5 · Raport</h3>${reportHtml(p)}<div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn ghost" data-redo>Recalibrează</button><button class="btn gold" data-done>Gata</button></div>`;
  };
  on(root, '[data-redo]', 'click', stage1); on(root, '[data-done]', 'click', () => nav.go('#/'));
  if (input.profile) { step(4); body.innerHTML = `<h3>Profil salvat · ${new Date(input.profile.date).toLocaleDateString('ro-RO')}</h3>${reportHtml(input.profile)}<div class="row" style="justify-content:flex-end;margin-top:18px"><button class="btn gold" data-recal>Recalibrează</button></div>`; on(root, '[data-recal]', 'click', intro); } else intro();
  return { el: root, destroy: () => { dead = true; clear(); input.wantSpectrum(false); input.setExpected([]); input.applyProfile(); } };
}

export function reportHtml(p: CalProfile): string {
  const pc = (a: number, b: number) => (b ? `${Math.round(100 * a / b)}% (${a}/${b})` : 'netestat');
  return `<div class="score">${ringSvg(p.quality / 100, String(p.quality), 'calitate', p.quality >= 80 ? '#3ddc97' : '#e6c26e')}<div class="stat-grid">
    <div class="stat"><b>${p.noiseDb.toFixed(0)} dB</b><span>zgomot de fond</span></div><div class="stat"><b>${pc(p.singlesOk, p.singles)}</b><span>note individuale</span></div><div class="stat"><b>${pc(p.polyOk, p.polyTotal)}</b><span>note în acorduri</span></div>
    <div class="stat"><b>${pc(p.repeatOk, p.repeatTotal)}</b><span>note repetate</span></div><div class="stat"><b>${p.pedalFalse < 0 ? 'netestat' : p.pedalFalse}</b><span>atacuri false cu pedală</span></div><div class="stat"><b>${p.latencyMs > 0 ? Math.round(p.latencyMs) + ' ms' : 'nemăsurat'}</b><span>latență de detecție</span></div>
    <div class="stat"><b>${p.a4} Hz</b><span>acordaj (La4)</span></div><div class="stat"><b>×${p.sens.toFixed(1)}</b><span>sensibilitate</span></div></div></div>
    <div class="coach">${IC.coach}<div>${p.notes.map(n => `<p>${esc(n)}</p>`).join('')}<p class="faint tiny">Latența este măsurată între creșterea nivelului sonor și identificarea notei; nu include întârzierea de intrare a dispozitivului (${p.baseLatencyMs} ms raportați de sistem pentru ieșire).</p></div></div>`;
}

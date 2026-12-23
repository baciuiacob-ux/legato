/** Scena: note descendente (piano roll) + claviatură realistă, desenate pe Canvas la 60 FPS. */
import type { Note } from '../core/types.ts';
import { isBlack, noteName, octaveOf, clamp, lerp } from '../core/util.ts';
import { settings } from '../core/settings.ts';
import { Session, ST } from '../learning/session.ts';
import type { AudioEngine } from '../audio/engine.ts';
import type { InputBus } from '../pitch/input.ts';

const WMAP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]; const BCENTER: Record<number, number> = { 1: 0.94, 3: 2.06, 6: 3.93, 8: 5.0, 10: 6.07 };
export const COL = { L: '#4f9bff', L2: '#2a66d8', R: '#ffa24a', R2: '#e2701f', ok: '#3ddc97', ok2: '#1f9d68', bad: '#ff5a5f', gold: '#e6c26e', gold2: '#b98a2e' };
const whitePos = (m: number) => Math.floor(m / 12) * 7 + WMAP[m % 12];
const keyCenter = (m: number) => isBlack(m) ? Math.floor(m / 12) * 7 + BCENTER[m % 12] : whitePos(m) + 0.5;

interface KeyVis { color: string; press: number; gold: boolean; finger?: number; hand?: number }
export interface Trail { midi: number; t0: number; t1: number; conf: number }

export class Stage {
  ctx: CanvasRenderingContext2D; W = 0; H = 0; dpr = 1; kbH = 140; hitY = 0;
  viewLo = whitePos(36); viewHi = whitePos(96) + 1; tLo = this.viewLo; tHi = this.viewHi; manualZoom = false;
  session: Session | null = null; trails: Trail[] = []; freeActive = new Map<number, number>(); // mod liber
  touches = new Map<number, number>(); onTap: (() => void) | null = null; onScrub: ((active: boolean) => void) | null = null;
  private press = new Float32Array(128); private raf = 0; private ro: ResizeObserver; private ptr = new Map<number, { x: number; y: number; x0: number; y0: number; kb: boolean; moved: boolean; pos0: number }>();
  private pinch0 = 0; private span0 = 0; private glow: HTMLCanvasElement; private hands = [{ x: [0, 0, 0, 0, 0], init: false, a: 0 }, { x: [0, 0, 0, 0, 0], init: false, a: 0 }];
  fps = 60; private lastT = 0; private frames = 0; private fpsT = 0; running = false;

  constructor(public canvas: HTMLCanvasElement, private engine: AudioEngine, private input: InputBus) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.glow = document.createElement('canvas'); this.glow.width = this.glow.height = 96; const g = this.glow.getContext('2d')!;
    const gr = g.createRadialGradient(48, 48, 2, 48, 48, 48); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.28)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(canvas); this.resize();
    canvas.addEventListener('pointerdown', e => this.pDown(e)); canvas.addEventListener('pointermove', e => this.pMove(e));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave'] as const) canvas.addEventListener(t, e => this.pUp(e));
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  }
  start() { if (this.running) return; this.running = true; const loop = (t: number) => { if (!this.running) return; this.raf = requestAnimationFrame(loop); this.frame(t); }; this.raf = requestAnimationFrame(loop); }
  stop() { this.running = false; cancelAnimationFrame(this.raf); }
  destroy() { this.stop(); this.ro.disconnect(); for (const m of this.touches.values()) this.engine.noteOff(m); }
  resize() {
    const r = this.canvas.getBoundingClientRect(); this.dpr = Math.min(window.devicePixelRatio || 1, 2.5); this.W = Math.max(50, r.width); this.H = Math.max(50, r.height);
    this.canvas.width = Math.round(this.W * this.dpr); this.canvas.height = Math.round(this.H * this.dpr);
    this.kbH = clamp(this.H * 0.3, 92, 230); this.hitY = this.H - this.kbH;
  }
  /** Adaptează claviatura la registrul folosit. */
  fitRange(lo: number, hi: number, instant = false) {
    let a = whitePos(lo) - 2, b = whitePos(hi) + 3; const minSpan = this.W < 700 ? 15 : 22;
    if (b - a < minSpan) { const c = (a + b) / 2; a = Math.floor(c - minSpan / 2); b = a + minSpan; }
    a = Math.max(whitePos(21), a); b = Math.min(whitePos(108) + 1, b); this.tLo = a; this.tHi = b; if (instant) { this.viewLo = a; this.viewHi = b; }
  }
  fitSession(instant = false) { const s = this.session; if (!s) return; let lo = 127, hi = 0; for (const n of s.notes) { if (n.t < s.t0 - 0.01 || n.t >= s.t1 || !s.visible(n)) continue; if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; } if (lo > hi) { lo = 48; hi = 84; } this.fitRange(lo, hi, instant); }
  zoom(f: number, centerX?: number) {
    this.manualZoom = true; const span = clamp((this.tHi - this.tLo) * f, 10, 52); const c = centerX != null ? this.tLo + (centerX / this.W) * (this.tHi - this.tLo) : (this.tLo + this.tHi) / 2;
    let a = c - span * ((c - this.tLo) / (this.tHi - this.tLo)), b = a + span; const mn = whitePos(21), mx = whitePos(108) + 1; if (a < mn) { b += mn - a; a = mn; } if (b > mx) { a -= b - mx; b = mx; } this.tLo = Math.max(mn, a); this.tHi = b;
  }
  pan(dWhite: number) { const mn = whitePos(21), mx = whitePos(108) + 1, span = this.tHi - this.tLo; this.tLo = clamp(this.tLo + dWhite, mn, mx - span); this.tHi = this.tLo + span; this.manualZoom = true; }
  get kw() { return this.W / (this.viewHi - this.viewLo); }
  keyX(m: number): [number, number] { const kw = this.kw; if (isBlack(m)) { const w = kw * 0.58; return [(keyCenter(m) - this.viewLo) * kw - w / 2, w]; } return [(whitePos(m) - this.viewLo) * kw, kw]; }
  keyAt(x: number, y: number): number {
    const kw = this.kw, wi = Math.floor(x / kw + this.viewLo); const ky = y - this.hitY;
    if (ky < this.kbH * 0.62) for (let m = 21; m <= 108; m++) { if (!isBlack(m)) continue; const [bx, bw] = this.keyX(m); if (x >= bx - 2 && x <= bx + bw + 2) return m; }
    for (let m = 21; m <= 108; m++) if (!isBlack(m) && whitePos(m) === wi) return m; return -1;
  }
  get pps() { return Math.max(this.hitY, 300) / settings.lookahead / (this.session ? clamp(this.session.rate, 0.35, 1.5) ** 0.35 : 1); }

  // ——— interacțiune ———
  private pDown(e: PointerEvent) {
    this.canvas.setPointerCapture?.(e.pointerId); const r = this.canvas.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top; const kb = y >= this.hitY;
    this.ptr.set(e.pointerId, { x, y, x0: x, y0: y, kb, moved: false, pos0: this.session?.pos ?? 0 });
    if (kb) { const m = this.keyAt(x, y); if (m > 0) this.touchOn(e.pointerId, m, clamp(0.45 + ((y - this.hitY) / this.kbH) * 0.5, 0.3, 0.95)); }
    else { const rp = [...this.ptr.values()].filter(p => !p.kb); if (rp.length === 2) { this.pinch0 = Math.abs(rp[0].x - rp[1].x) + 1; this.span0 = this.tHi - this.tLo; } }
    e.preventDefault();
  }
  private touchOn(id: number, m: number, vel: number) {
    this.touches.set(id, m); this.engine.ensure(); this.engine.noteOn(m, vel, 0, m >= 60 ? 1 : 0); this.input.touch(m, vel);
    if (settings.haptics && navigator.vibrate) { try { navigator.vibrate(6); } catch { /* */ } }
  }
  private pMove(e: PointerEvent) {
    const p = this.ptr.get(e.pointerId); if (!p) return; const r = this.canvas.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top; const px = p.x; p.x = x; p.y = y;
    if (p.kb) { const m = y >= this.hitY - 10 ? this.keyAt(x, Math.max(y, this.hitY + 1)) : -1; const cur = this.touches.get(e.pointerId); if (m !== cur) { if (cur != null) { this.engine.noteOff(cur); this.input.touchOff(cur); this.touches.delete(e.pointerId); } if (m > 0) this.touchOn(e.pointerId, m, 0.6); } return; }
    const rp = [...this.ptr.values()].filter(q => !q.kb);
    if (rp.length >= 2) { const d = Math.abs(rp[0].x - rp[1].x) + 1; const span = clamp(this.span0 * (this.pinch0 / d), 10, 52); this.zoom(span / (this.tHi - this.tLo), (rp[0].x + rp[1].x) / 2); p.moved = true; return; }
    const dx = x - p.x0, dy = y - p.y0;
    if (!p.moved && Math.hypot(dx, dy) > 9) { p.moved = true; (p as any).vert = Math.abs(dy) >= Math.abs(dx); if ((p as any).vert && this.session) this.onScrub?.(true); }
    if (p.moved) { if ((p as any).vert) { if (this.session) this.session.seek(clamp(p.pos0 + dy / this.pps, this.session.t0 - 1, this.session.song.duration), false); } else this.pan(-(x - px) / this.kw); }
  }
  private pUp(e: PointerEvent) {
    const p = this.ptr.get(e.pointerId); if (!p) return; this.ptr.delete(e.pointerId);
    const m = this.touches.get(e.pointerId); if (m != null) { this.engine.noteOff(m); this.input.touchOff(m); this.touches.delete(e.pointerId); }
    if (!p.kb) { if (!p.moved && e.type === 'pointerup') this.onTap?.(); else if ((p as any).vert) this.onScrub?.(false); }
  }

  // ——— desen ———
  private frame(t: number) {
    const dt = Math.min(0.05, (t - this.lastT) / 1000) || 0.016; this.lastT = t; this.frames++; if (t - this.fpsT > 1000) { this.fps = this.frames * 1000 / (t - this.fpsT); this.frames = 0; this.fpsT = t; }
    const s = this.session; if (s) s.tick();
    const k = 1 - Math.exp(-dt * 7); this.viewLo = lerp(this.viewLo, this.tLo, k); this.viewHi = lerp(this.viewHi, this.tHi, k);
    const c = this.ctx; c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const keys = new Map<number, KeyVis>(); this.drawRoll(c, s, keys, t); this.drawKeyboard(c, keys, dt, t);
    if (settings.handsOverlay && s) this.drawHands(c, s, dt);
  }
  private rr(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) { c.beginPath(); if (w <= 0.5 || h <= 0.5) return; r = Math.max(0, Math.min(r, w / 2, h / 2)); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.arcTo(x + w, y, x + w, y + r, r); c.lineTo(x + w, y + h - r); c.arcTo(x + w, y + h, x + w - r, y + h, r); c.lineTo(x + r, y + h); c.arcTo(x, y + h, x, y + h - r, r); c.lineTo(x, y + r); c.arcTo(x, y, x + r, y, r); c.closePath(); }

  private drawRoll(c: CanvasRenderingContext2D, s: Session | null, keys: Map<number, KeyVis>, tNow: number) {
    const W = this.W, hitY = this.hitY, kw = this.kw;
    const bg = c.createLinearGradient(0, 0, 0, hitY); bg.addColorStop(0, '#07090d'); bg.addColorStop(1, '#0e131c'); c.fillStyle = bg; c.fillRect(0, 0, W, hitY);
    // culoare: dungi pentru clapele negre și linii de octavă
    for (let m = 21; m <= 108; m++) {
      const [x, w] = this.keyX(m); if (x > W || x + w < 0) continue;
      if (isBlack(m)) { c.fillStyle = 'rgba(255,255,255,0.022)'; c.fillRect(x, 0, w, hitY); }
      else if (m % 12 === 0 || m % 12 === 5) { c.fillStyle = m % 12 === 0 ? 'rgba(255,255,255,0.075)' : 'rgba(255,255,255,0.03)'; c.fillRect(Math.round(x) - 0.5, 0, 1, hitY); }
    }
    if (s) this.drawSessionRoll(c, s, keys, tNow); else this.drawTrails(c, keys, tNow);
    // linia de sincronizare
    const lg = c.createLinearGradient(0, hitY - 46, 0, hitY); lg.addColorStop(0, 'rgba(230,194,110,0)'); lg.addColorStop(1, 'rgba(230,194,110,0.13)'); c.fillStyle = lg; c.fillRect(0, hitY - 46, W, 46);
    c.fillStyle = COL.gold; c.globalAlpha = 0.95; c.fillRect(0, hitY - 2, W, 2); c.globalAlpha = 1;
  }

  private drawSessionRoll(c: CanvasRenderingContext2D, s: Session, keys: Map<number, KeyVis>, tNow: number) {
    const W = this.W, hitY = this.hitY, pps = this.pps, pos = s.pos, kw = this.kw; const song = s.song;
    const tTop = pos + hitY / pps, yOf = (t: number) => hitY - (t - pos) * pps;
    // timpi și măsuri
    const b = song.beats; for (let i = 0; i < b.length; i++) { if (b[i] < pos - 0.1) continue; if (b[i] > tTop) break; const y = Math.round(yOf(b[i])) + 0.5; const bar = i % song.beatsPerBar === 0; c.fillStyle = bar ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.035)'; c.fillRect(0, y, W, 1); }
    // limitele fragmentelor
    c.font = '600 11px system-ui, -apple-system, sans-serif'; c.textBaseline = 'bottom';
    for (const sg of song.segments) { if (sg.t0 < pos || sg.t0 > tTop) continue; const y = yOf(sg.t0); c.fillStyle = 'rgba(230,194,110,0.5)'; for (let x = 0; x < W; x += 14) c.fillRect(x, y, 7, 1); c.fillStyle = 'rgba(230,194,110,0.85)'; c.textAlign = 'left'; c.fillText(sg.name.toUpperCase(), 12, y - 4); }
    if (s.t1 < song.duration - 0.05 && s.t1 > pos && s.t1 < tTop) { c.fillStyle = 'rgba(255,255,255,0.28)'; c.fillRect(0, yOf(s.t1), W, 1.5); }
    const hideUser = s.mode === 'echo' && s.echoPhase === 'repeat' ? 4 : s.mode === 'memory' ? s.hint : 0;
    const labels = settings.labels && hideUser < 1; const fs = clamp(kw * 0.4, 9, 19) * settings.noteScale; const notes = s.notes;
    let i0 = 0; { let lo = 0, hi = notes.length; const tt = pos - 12; while (lo < hi) { const m = (lo + hi) >> 1; if (notes[m].t < tt) lo = m + 1; else hi = m; } i0 = lo; }
    c.save(); c.beginPath(); c.rect(0, 0, W, hitY); c.clip(); c.textAlign = 'center';
    const step = s.stepwise ? s.curStep : undefined;
    for (let i = i0; i < notes.length; i++) {
      const n = notes[i]; if (n.t > tTop) break; if (n.t + n.d < pos - 0.02) continue; if (!s.visible(n)) continue;
      const user = s.userHand(n) && s.mode !== 'demo'; const st = s.status[i]; const sounding = n.t <= pos + 0.001 && pos < n.t + n.d;
      const inRange = n.t >= s.t0 - 0.01 && n.t < s.t1; let alpha = inRange ? 1 : 0.28;
      if (user && hideUser >= 2 && !(s.mode === 'echo' && s.echoPhase === 'listen')) {
        if (hideUser >= 3) { if (!(s.assist && step && step.idx.includes(i))) { this.keyFromNote(s, n, i, sounding, keys, user, st); continue; } }
        else alpha *= clamp(1 - ((n.t - pos) / s.rate - 0.7) / 0.5, 0, 1);
        if (alpha <= 0.01) { this.keyFromNote(s, n, i, sounding, keys, user, st); continue; }
      }
      const [kx, kwid] = this.keyX(n.midi); if (kx > W + 2 || kx + kwid < -2) { this.keyFromNote(s, n, i, sounding, keys, user, st); continue; }
      const inset = isBlack(n.midi) ? 0 : Math.max(1.5, kwid * 0.1); const x = kx + inset, w = kwid - inset * 2;
      let y1 = yOf(n.t); const y0 = Math.min(yOf(n.t + n.d), y1 - 10) + 1.5; y1 -= 1;
      let c1 = n.hand ? COL.R : COL.L, c2 = n.hand ? COL.R2 : COL.L2;
      if (st === ST.OK) { c1 = COL.ok; c2 = COL.ok2; } else if (st === ST.EARLY || st === ST.LATE) { c1 = '#a8d85c'; c2 = '#6f9e2b'; } else if (st === ST.MISS) { c1 = '#b0464a'; c2 = '#7a2a2e'; alpha *= 0.75; }
      c.globalAlpha = alpha; const g = c.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, c1); g.addColorStop(1, c2); c.fillStyle = g;
      this.rr(c, x, y0, w, y1 - y0, Math.min(6, w * 0.3)); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.22)'; c.fillRect(x + 1.5, y0 + 3, Math.max(1, w * 0.12), Math.max(0, y1 - y0 - 6));
      if (sounding && (!user || st === ST.OK || st === ST.EARLY || st === ST.LATE)) { c.globalAlpha = 0.85; c.globalCompositeOperation = 'lighter'; const gs = kwid * 3.2; c.drawImage(this.glow, kx + kwid / 2 - gs / 2, hitY - gs / 2, gs, gs); c.globalCompositeOperation = 'source-over'; }
      if (step && step.idx.includes(i) && !st) { c.globalAlpha = 1; c.strokeStyle = COL.gold; c.lineWidth = 2; this.rr(c, x - 1, y0 - 1, w + 2, y1 - y0 + 2, Math.min(7, w * 0.3)); c.stroke(); }
      if (labels && w > 9 && y0 < hitY - 8) {
        c.globalAlpha = alpha; const ly = Math.min(y1 - 5, hitY - 6); const name = noteName(n.midi, settings.flats) + (settings.octaves ? octaveOf(n.midi) : '');
        const f = Math.min(fs, w * 0.62); c.font = `700 ${f}px system-ui, -apple-system, sans-serif`; c.textBaseline = 'bottom';
        const fingerOn = settings.fingers && n.finger; const hgt = y1 - y0;
        if (hgt > f * (fingerOn ? 2.5 : 1.3) || true) {
          let yy = ly; if (fingerOn) { const r = f * 0.62; c.fillStyle = 'rgba(8,10,14,0.55)'; c.beginPath(); c.arc(x + w / 2, yy - r, r, 0, 6.3); c.fill(); c.fillStyle = '#fff'; c.font = `800 ${f * 0.85}px system-ui, -apple-system, sans-serif`; c.fillText(String(n.finger), x + w / 2, yy - r * 0.18); yy -= r * 2 + 2; c.font = `700 ${f}px system-ui, -apple-system, sans-serif`; }
          if (yy - f > y0 - 1 || hgt < 26) { c.fillStyle = hgt < 26 && yy - f < y0 ? 'rgba(255,255,255,0.9)' : 'rgba(10,12,16,0.88)'; const out = hgt < 26 && yy - f < y0; if (out) { c.strokeStyle = 'rgba(6,8,12,0.85)'; c.lineWidth = 3; c.lineJoin = 'round'; c.strokeText(name, x + w / 2, Math.min(y0 - 2, yy)); } c.fillText(name, x + w / 2, out ? Math.min(y0 - 2, yy) : yy); }
        }
      }
      c.globalAlpha = 1; this.keyFromNote(s, n, i, sounding, keys, user, st);
    }
    c.restore();
    // poziția următoare (auriu)
    const showGold = hideUser < 3 || s.assist; const nextStep = step ?? (s.timed ? s.steps.find(x => x.t >= pos - 0.01) : undefined);
    if (nextStep && showGold && s.mode !== 'demo' && (step || (nextStep.t - pos) / s.rate < 1.6)) for (const i of nextStep.idx) { if (s.status[i]) continue; const n = notes[i]; const k = keys.get(n.midi) ?? { color: '', press: 0, gold: false }; k.gold = true; k.finger = n.finger; k.hand = n.hand; keys.set(n.midi, k); }
    for (const f of s.flashes) { const age = (tNow - f.at) / 1000; if (age > 0.45 || f.kind !== 'wrong') continue; keys.set(f.midi, { color: COL.bad, press: 1, gold: false }); }
  }
  private keyFromNote(s: Session, n: Note, i: number, sounding: boolean, keys: Map<number, KeyVis>, user: boolean, st: number) {
    if (!sounding) return; if (user && !(st === ST.OK || st === ST.EARLY || st === ST.LATE)) return;
    keys.set(n.midi, { color: user ? COL.ok : n.hand ? COL.R : COL.L, press: 1, gold: false, hand: n.hand });
  }
  private drawTrails(c: CanvasRenderingContext2D, keys: Map<number, KeyVis>, tNow: number) {
    const pps = 90, hitY = this.hitY; c.textAlign = 'center'; c.textBaseline = 'bottom';
    this.trails = this.trails.filter(t => (tNow - (t.t1 || tNow)) / 1000 * pps < hitY + 40);
    for (const t of this.trails) {
      const [kx, kw] = this.keyX(t.midi); const y1 = hitY - (t.t1 ? (tNow - t.t1) / 1000 * pps : 0), y0 = hitY - (tNow - t.t0) / 1000 * pps;
      const g = c.createLinearGradient(kx, 0, kx + kw, 0); g.addColorStop(0, COL.gold); g.addColorStop(1, COL.gold2); c.fillStyle = g; c.globalAlpha = 0.35 + 0.65 * t.conf; this.rr(c, kx + 1.5, y0, kw - 3, Math.max(8, y1 - y0), 5); c.fill();
      c.globalAlpha = 1; if (settings.labels && kw > 12 && y1 - y0 > 6) { c.fillStyle = 'rgba(255,255,255,0.92)'; c.font = `700 ${clamp(kw * 0.4, 9, 16)}px system-ui, -apple-system, sans-serif`; c.fillText(noteName(t.midi, settings.flats), kx + kw / 2, y0 - 3); }
      if (!t.t1) keys.set(t.midi, { color: COL.gold, press: 1, gold: false });
    }
  }

  private drawKeyboard(c: CanvasRenderingContext2D, keys: Map<number, KeyVis>, dt: number, tNow: number) {
    const W = this.W, y0 = this.hitY, H = this.kbH, kw = this.kw; const bh = H * 0.62;
    for (const m of this.touches.values()) { const k = keys.get(m); if (!k) keys.set(m, { color: this.session ? '#9aa4b5' : COL.gold, press: 1, gold: false }); else k.press = 1; }
    c.fillStyle = '#050608'; c.fillRect(0, y0, W, H);
    const kp = 1 - Math.exp(-dt * 38), kr = 1 - Math.exp(-dt * 16);
    for (let m = 21; m <= 108; m++) { const target = keys.get(m)?.press ?? 0; this.press[m] = lerp(this.press[m], target, target > this.press[m] ? kp : kr); }
    const lab = settings.keyLabels && kw >= 15; const lf = clamp(kw * 0.34, 8, 13);
    for (let m = 21; m <= 108; m++) { // clape albe
      if (isBlack(m)) continue; const [x, w] = this.keyX(m); if (x > W || x + w < 0) continue; const k = keys.get(m); const p = this.press[m]; const dy = p * 3.5;
      const g = c.createLinearGradient(0, y0, 0, y0 + H); g.addColorStop(0, p > 0.3 ? '#dcd8cf' : '#f4f1ea'); g.addColorStop(0.75, p > 0.3 ? '#cfcac0' : '#ebe7df'); g.addColorStop(1, '#d2cdc3'); c.fillStyle = g;
      this.rr(c, x + 0.6, y0 - 4 + dy, w - 1.2, H + 2 - dy * 0.3, 4.5); c.fill();
      const lip = 7 * (1 - p * 0.75); c.fillStyle = 'rgba(120,112,98,0.55)'; c.fillRect(x + 0.6, y0 + H - lip - 1, w - 1.2, lip);
      c.fillStyle = 'rgba(255,255,255,0.55)'; c.fillRect(x + 1.2, y0 + dy, 1, H - 12);
      if (k && k.color && p > 0.02) { const cg = c.createLinearGradient(0, y0, 0, y0 + H); cg.addColorStop(0, k.color + '55'); cg.addColorStop(1, k.color + 'f2'); c.globalAlpha = clamp(p * 1.2, 0, 1); c.fillStyle = cg; this.rr(c, x + 0.6, y0 - 4 + dy, w - 1.2, H + 2 - dy * 0.3, 4.5); c.fill(); c.globalAlpha = 1; }
      if (k?.gold) { c.strokeStyle = COL.gold; c.lineWidth = 3; this.rr(c, x + 2.2, y0 + 2, w - 4.4, H - 6, 4); c.stroke(); c.fillStyle = 'rgba(230,194,110,0.22)'; c.fillRect(x + 2, y0, w - 4, H - 6); }
      if (lab) {
        const isC = m % 12 === 0; c.textAlign = 'center'; c.textBaseline = 'bottom'; c.font = `${m === 60 ? 800 : 600} ${lf}px system-ui, -apple-system, sans-serif`;
        c.fillStyle = k && k.color && p > 0.4 ? 'rgba(255,255,255,0.95)' : m === 60 ? '#9a6d14' : 'rgba(70,66,58,0.78)';
        c.fillText(noteName(m) + (isC || settings.octaves ? octaveOf(m) : ''), x + w / 2, y0 + H - 9 + dy);
        if (m === 60) { c.fillStyle = COL.gold2; c.beginPath(); c.arc(x + w / 2, y0 + H - 14 - lf + dy, 3, 0, 6.3); c.fill(); }
      }
      if (k?.gold && k.finger && settings.fingers) this.fingerBadge(c, x + w / 2, y0 + H * 0.74, Math.min(kw * 0.36, 13), k.finger, k.hand ?? 1);
    }
    for (let m = 21; m <= 108; m++) { // clape negre
      if (!isBlack(m)) continue; const [x, w] = this.keyX(m); if (x > W || x + w < 0) continue; const k = keys.get(m); const p = this.press[m]; const dy = p * 3;
      c.fillStyle = 'rgba(0,0,0,0.38)'; this.rr(c, x - 1.5, y0 - 2, w + 4.5, bh + 5 - dy, 3); c.fill();
      const g = c.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, '#16181c'); g.addColorStop(0.5, '#2b2e35'); g.addColorStop(1, '#0c0d10'); c.fillStyle = g; this.rr(c, x, y0 - 4, w, bh + 4, 3); c.fill();
      const fg = c.createLinearGradient(0, y0, 0, y0 + bh); fg.addColorStop(0, '#3b3f48'); fg.addColorStop(0.85, '#22252b'); fg.addColorStop(1, '#4a4e58'); c.fillStyle = fg; this.rr(c, x + w * 0.14, y0 - 4 + dy, w * 0.72, bh - 5 - (1 - p) * 4, 2.5); c.fill();
      if (k && k.color && p > 0.02) { c.globalAlpha = clamp(p * 1.2, 0, 1); c.fillStyle = k.color; this.rr(c, x + w * 0.1, y0 - 4 + dy, w * 0.8, bh - 3, 2.5); c.fill(); c.globalAlpha = 1; }
      if (k?.gold) { c.strokeStyle = COL.gold; c.lineWidth = 2.5; this.rr(c, x + 1, y0, w - 2, bh - 2, 3); c.stroke(); c.fillStyle = 'rgba(230,194,110,0.35)'; c.fillRect(x + 2, y0, w - 4, bh - 4); }
      if (lab && kw >= 30) { c.textAlign = 'center'; c.textBaseline = 'bottom'; c.font = `600 ${Math.min(10, w * 0.42)}px system-ui, -apple-system, sans-serif`; c.fillStyle = 'rgba(255,255,255,0.6)'; c.fillText(noteName(m, settings.flats), x + w / 2, y0 + bh - 9 + dy); }
      if (k?.gold && k.finger && settings.fingers) this.fingerBadge(c, x + w / 2, y0 + bh * 0.5, Math.min(w * 0.48, 11), k.finger, k.hand ?? 1);
    }
    // umbra capacului și fâșia de fetru
    const sh = c.createLinearGradient(0, y0, 0, y0 + 16); sh.addColorStop(0, 'rgba(0,0,0,0.5)'); sh.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = sh; c.fillRect(0, y0, W, 16);
    c.fillStyle = '#5c1622'; c.fillRect(0, y0 - 1, W, 2.5);
  }
  private fingerBadge(c: CanvasRenderingContext2D, x: number, y: number, r: number, f: number, hand: number) {
    c.fillStyle = hand ? COL.R2 : COL.L2; c.beginPath(); c.arc(x, y, r, 0, 6.3); c.fill(); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 1.5; c.stroke();
    c.fillStyle = '#fff'; c.font = `800 ${r * 1.25}px system-ui, -apple-system, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(f), x, y + r * 0.08);
  }
  /** Mâini-ghid schematice: poziția celor cinci degete, dedusă din digitație și interpolată fluid. */
  private drawHands(c: CanvasRenderingContext2D, s: Session, dt: number) {
    const kw = this.kw, pos = s.pos, y0 = this.hitY;
    for (const hand of [0, 1]) {
      const st = this.hands[hand]; const anchors: (number | null)[] = [null, null, null, null, null]; let any = false;
      const a = Math.max(0, s.notes.findIndex(n => n.t + n.d >= pos - 0.05));
      for (let i = a; i < s.notes.length; i++) { const n = s.notes[i]; if (n.t > pos + 0.9 * s.rate) break; if (n.hand !== hand || !n.finger || !s.visible(n)) continue; if (anchors[n.finger - 1] == null) { anchors[n.finger - 1] = keyCenter(n.midi); any = true; } }
      st.a = lerp(st.a, any ? 1 : 0.0, 1 - Math.exp(-dt * (any ? 8 : 1.2))); if (st.a < 0.03) continue;
      if (any) {
        // degetele fără notă se așază natural, la o clapă albă distanță față de vecin
        const dir = hand === 1 ? 1 : -1; const known = anchors.map((v, i) => (v != null ? i : -1)).filter(i => i >= 0); const tgt = [0, 0, 0, 0, 0];
        for (let f = 0; f < 5; f++) { if (anchors[f] != null) { tgt[f] = anchors[f]!; continue; } let best = known[0]; for (const kI of known) if (Math.abs(kI - f) < Math.abs(best - f)) best = kI; tgt[f] = anchors[best]! + (f - best) * dir * 1.02; }
        const k = st.init ? 1 - Math.exp(-dt * 11) : 1; for (let f = 0; f < 5; f++) st.x[f] = lerp(st.x[f], tgt[f], k); st.init = true;
      }
      const col = hand ? '255,162,74' : '79,155,255'; const xs = st.x.map(v => (v - this.viewLo) * kw); const cx = (xs[0] + xs[4]) / 2; const palmY = y0 + this.kbH * 0.05 - 62;
      c.globalAlpha = st.a * 0.9; c.fillStyle = `rgba(${col},0.16)`; c.strokeStyle = `rgba(${col},0.55)`; c.lineWidth = 1.5;
      c.beginPath(); c.ellipse(cx, palmY, Math.abs(xs[4] - xs[0]) / 2 + kw * 0.7, 26, 0, 0, 6.3); c.fill(); c.stroke();
      const len = [0.3, 0.52, 0.58, 0.52, 0.4];
      for (let f = 0; f < 5; f++) { const tipY = y0 + this.kbH * len[f]; c.lineWidth = Math.max(8, kw * 0.44); c.lineCap = 'round'; c.strokeStyle = `rgba(${col},0.3)`; c.beginPath(); c.moveTo(cx + (xs[f] - cx) * 0.72, palmY + 8); c.lineTo(xs[f], tipY); c.stroke();
        c.fillStyle = `rgba(${col},0.9)`; c.beginPath(); c.arc(xs[f], tipY, Math.max(6, kw * 0.2), 0, 6.3); c.fill(); c.fillStyle = '#fff'; c.font = `800 ${Math.max(9, kw * 0.26)}px system-ui, -apple-system, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(f + 1), xs[f], tipY + 0.5); }
      c.globalAlpha = 1; c.lineCap = 'butt';
    }
  }
}

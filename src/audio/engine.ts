/** Motor audio: pian cu coadă Yamaha C5 (Salamander Grand Piano, CC-BY 3.0 Alexander Holm), mostre reale
 *  pe mai multe straturi de intensitate, mostre de release, pedală, reverb de convoluție, compresie și egalizare. */
import { clamp } from '../core/util.ts';

export type Voicing = 'concert' | 'catifelat' | 'stralucitor';
export const VOICINGS: Record<Voicing, { label: string; hi: number; lo: number; curve: number; desc: string }> = {
  concert: { label: 'Grand de concert', hi: 0, lo: 0, curve: 1, desc: 'Yamaha C5, sunet natural, echilibrat' },
  catifelat: { label: 'Grand catifelat', hi: -7, lo: 1.5, curve: 0.82, desc: 'Același C5, ciocănele moi, ton cald și intim' },
  stralucitor: { label: 'Grand strălucitor', hi: 4.5, lo: -1.5, curve: 1.12, desc: 'Același C5, atac luminos, proiecție de sală' },
};
export type Quality = 'eco' | 'standard' | 'concert';
const QUALITY_LAYERS: Record<Quality, number[]> = { eco: [8], standard: [5, 8, 11], concert: [2, 5, 8, 11, 14] };
export const QUALITY_LABEL: Record<Quality, string> = { eco: 'Economic (1 strat)', standard: 'Standard (3 straturi)', concert: 'Concert (5 straturi)' };

const sampledName = (m: number) => `${({ 9: 'A', 0: 'C', 3: 'Ds', 6: 'Fs' } as Record<number, string>)[m % 12]}${Math.floor(m / 12) - 1}`;
const nearestSampled = (m: number) => clamp(21 + Math.round((m - 21) / 3) * 3, 21, 108);

interface Voice { midi: number; hand: number; gain: GainNode; srcs: AudioBufferSourceNode[]; end: number; released: boolean; held: boolean }
interface Buf { buffer: AudioBuffer; offset: number }

export class AudioEngine {
  ctx!: AudioContext;
  private bufs = new Map<string, Buf>(); private loading = new Map<string, Promise<void>>();
  private voices: Voice[] = []; private handGain!: GainNode[]; private master!: GainNode; private wet!: GainNode;
  private hiShelf!: BiquadFilterNode; private loShelf!: BiquadFilterNode;
  private rel = new Map<number, AudioBuffer>(); private pedalBuf: AudioBuffer[] = [];
  private sustain = false; voicing: Voicing = 'concert'; quality: Quality = 'standard'; base = './samples/';
  ready = false; sustainExtra = 0.12;

  /** Creează contextul audio (trebuie apelat dintr-un gest al utilizatorului pe iOS). */
  ensure(): AudioContext {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); return this.ctx; }
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = ctx.createGain(); this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -15; comp.knee.value = 14; comp.ratio.value = 2.8; comp.attack.value = 0.012; comp.release.value = 0.28;
    this.hiShelf = ctx.createBiquadFilter(); this.hiShelf.type = 'highshelf'; this.hiShelf.frequency.value = 3600;
    this.loShelf = ctx.createBiquadFilter(); this.loShelf.type = 'lowshelf'; this.loShelf.frequency.value = 180;
    const bus = ctx.createGain(); this.handGain = [ctx.createGain(), ctx.createGain()];
    this.handGain.forEach(g => g.connect(bus));
    const conv = ctx.createConvolver(); conv.buffer = this.makeImpulse(2.6); this.wet = ctx.createGain(); this.wet.gain.value = 0.16;
    bus.connect(this.loShelf); this.loShelf.connect(this.hiShelf); this.hiShelf.connect(comp);
    this.hiShelf.connect(conv); conv.connect(this.wet); this.wet.connect(comp);
    comp.connect(this.master); this.master.connect(ctx.destination);
    this.setVoicing(this.voicing);
    return ctx;
  }
  /** Răspuns la impuls sintetizat pentru o sală mică de concert (decorelat stereo, înalte amortizate în timp). */
  private makeImpulse(sec: number): AudioBuffer {
    const sr = this.ctx.sampleRate, n = Math.floor(sr * sec), b = this.ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let lp = 0; const pre = Math.floor(sr * (0.012 + ch * 0.003));
      for (let i = pre; i < n; i++) { const t = (i - pre) / sr; const a = 1 - Math.min(0.93, 0.25 + t * 0.5); lp += a * ((Math.random() * 2 - 1) - lp); d[i] = lp * Math.exp(-t * 3.1) * (t < 0.08 ? 0.6 + t * 5 : 1); }
    }
    return b;
  }
  setVoicing(v: Voicing) { this.voicing = v; if (!this.ctx) return; this.hiShelf.gain.value = VOICINGS[v].hi; this.loShelf.gain.value = VOICINGS[v].lo; }
  setReverb(x: number) { if (this.ctx) this.wet.gain.value = clamp(x, 0, 1) * 0.5; }
  setMaster(x: number) { if (this.ctx) this.master.gain.setTargetAtTime(clamp(x, 0, 1.2), this.ctx.currentTime, 0.02); }
  setHandVolume(hand: number, x: number) { if (this.ctx) this.handGain[hand].gain.setTargetAtTime(clamp(x, 0, 1.5), this.ctx.currentTime, 0.02); }
  get layers() { return QUALITY_LAYERS[this.quality]; }
  get now() { return this.ctx ? this.ctx.currentTime : 0; }
  get outputLatency() { const c = this.ctx as any; return c ? (c.outputLatency || c.baseLatency || 0) : 0; }

  private async fetchBuf(file: string): Promise<AudioBuffer> {
    const r = await fetch(this.base + file); if (!r.ok) throw new Error(`Nu pot încărca mostra ${file}`);
    const ab = await r.arrayBuffer();
    return await new Promise<AudioBuffer>((res, rej) => { const p = this.ctx.decodeAudioData(ab, res, rej) as any; if (p && p.catch) p.catch(rej); });
  }
  private loadOne(sm: number, layer: number): Promise<void> {
    const key = `${sm}:${layer}`; if (this.bufs.has(key)) return Promise.resolve();
    let p = this.loading.get(key);
    if (!p) {
      p = this.fetchBuf(`${sampledName(sm)}v${layer}.mp3`).then(buffer => {
        const d = buffer.getChannelData(0); let i = 0; while (i < d.length && Math.abs(d[i]) < 0.0025) i++; // sare peste tăcerea de la început
        this.bufs.set(key, { buffer, offset: Math.max(0, i / buffer.sampleRate - 0.003) });
      }).finally(() => this.loading.delete(key));
      this.loading.set(key, p);
    }
    return p;
  }
  /** Încarcă mostrele necesare unui registru (doar octavele folosite — economisește memoria pe iPhone/iPad). */
  async loadRange(lo: number, hi: number, onProgress?: (f: number) => void): Promise<void> {
    this.ensure(); const jobs: [number, number][] = [];
    for (let s = nearestSampled(lo - 1); s <= nearestSampled(hi + 1); s += 3) for (const l of this.layers) if (!this.bufs.has(`${s}:${l}`)) jobs.push([s, l]);
    // stratul din mijloc întâi, ca sunetul să fie disponibil rapid
    const mid = this.layers[this.layers.length >> 1]; jobs.sort((a, b) => Math.abs(a[1] - mid) - Math.abs(b[1] - mid));
    let done = 0; const total = jobs.length || 1; let idx = 0;
    const worker = async () => { while (idx < jobs.length) { const [s, l] = jobs[idx++]; try { await this.loadOne(s, l); } catch (e) { console.warn(e); } done++; onProgress?.(done / total); } };
    await Promise.all(Array.from({ length: 6 }, worker));
    if (!this.pedalBuf.length) this.loadExtras(lo, hi);
    this.ready = true; onProgress?.(1);
  }
  private async loadExtras(lo: number, hi: number) {
    try { this.pedalBuf = [await this.fetchBuf('pedalD1.mp3'), await this.fetchBuf('pedalU1.mp3')]; } catch { /* opțional */ }
    for (let n = 1; n <= 88; n += 3) { const m = n + 20; if (m < lo - 3 || m > hi + 3 || this.rel.has(n)) continue; this.fetchBuf(`rel${n}.mp3`).then(b => this.rel.set(n, b)).catch(() => {}); }
  }
  hasRange(lo: number, hi: number) { for (let s = nearestSampled(lo); s <= nearestSampled(hi); s += 3) if (!this.bufs.has(`${s}:${this.layers[this.layers.length >> 1]}`)) return false; return true; }

  /** Pornește o notă. `when` = timp AudioContext; `dur` (opțional) programează și eliberarea. */
  noteOn(midi: number, vel = 0.6, when = 0, hand = 1, dur?: number): void {
    if (!this.ctx) return; const ctx = this.ctx; const t = Math.max(when, ctx.currentTime);
    const sm = nearestSampled(midi); const L = this.layers; const v = clamp(Math.pow(clamp(vel, 0.02, 1), 1 / VOICINGS[this.voicing].curve), 0, 1);
    // poziție continuă între straturi: crossfade cu putere constantă
    const pos = Math.pow(v, 0.85) * (L.length - 1); const i0 = Math.floor(pos), fr = pos - i0;
    const picks: [number, number][] = fr < 0.08 || i0 + 1 >= L.length ? [[L[Math.min(i0, L.length - 1)], 1]] : fr > 0.92 ? [[L[i0 + 1], 1]] : [[L[i0], Math.cos(fr * Math.PI / 2)], [L[i0 + 1], Math.sin(fr * Math.PI / 2)]];
    const gain = ctx.createGain(); const level = (0.22 + 0.78 * Math.pow(v, 1.25)) * 0.8;
    gain.gain.setValueAtTime(level, t);
    const pan = (ctx as any).createStereoPanner ? ctx.createStereoPanner() : null;
    if (pan) { pan.pan.value = clamp((midi - 64) / 70, -0.6, 0.6); gain.connect(pan); pan.connect(this.handGain[hand]); } else gain.connect(this.handGain[hand]);
    const srcs: AudioBufferSourceNode[] = []; let maxLen = 0;
    for (const [layer, g] of picks) {
      let b = this.bufs.get(`${sm}:${layer}`);
      if (!b) { for (const l2 of L) { b = this.bufs.get(`${sm}:${l2}`); if (b) break; } }
      if (!b) continue;
      const s = ctx.createBufferSource(); s.buffer = b.buffer; s.playbackRate.value = Math.pow(2, (midi - sm) / 12);
      if (g === 1) s.connect(gain); else { const lg = ctx.createGain(); lg.gain.value = g; s.connect(lg); lg.connect(gain); }
      s.start(t, b.offset); srcs.push(s); maxLen = Math.max(maxLen, (b.buffer.duration - b.offset) / s.playbackRate.value);
    }
    if (!srcs.length) return;
    // aceeași clapă lovită din nou: amortizează rapid vocea veche (ca la pianul real)
    for (const o of this.voices) if (o.midi === midi && !o.released) { o.gain.gain.cancelScheduledValues(t); o.gain.gain.setTargetAtTime(0, t, 0.05); o.released = true; o.end = t + 0.5; o.srcs.forEach(s => { try { s.stop(t + 0.6); } catch { /* */ } }); }
    const voice: Voice = { midi, hand, gain, srcs, end: t + maxLen, released: false, held: false };
    srcs[0].onended = () => { const i = this.voices.indexOf(voice); if (i >= 0) this.voices.splice(i, 1); try { gain.disconnect(); pan?.disconnect(); } catch { /* */ } };
    this.voices.push(voice);
    if (dur != null) this.releaseVoice(voice, t + dur + this.sustainExtra);
  }
  private releaseVoice(v: Voice, when: number) {
    if (v.released || v.midi > 89) return; // ultimele clape nu au amortizoare
    if (this.sustain && when <= this.ctx.currentTime + 0.01) { v.held = true; return; }
    v.released = true; const t = Math.max(when, this.ctx.currentTime);
    const tc = 0.06 + (108 - v.midi) * 0.0012; // gravele se sting mai lent
    v.gain.gain.setTargetAtTime(0, t, tc); v.srcs.forEach(s => { try { s.stop(t + tc * 9); } catch { /* */ } });
    const n = v.midi - 20; const rb = this.rel.get(1 + Math.round((n - 1) / 3) * 3);
    if (rb) { const s = this.ctx.createBufferSource(), g = this.ctx.createGain(); s.buffer = rb; g.gain.value = 0.22; s.connect(g); g.connect(this.handGain[v.hand]); s.start(t); }
  }
  noteOff(midi: number, when = 0) { if (!this.ctx) return; for (const v of this.voices) if (v.midi === midi && !v.released && !v.held) this.releaseVoice(v, Math.max(when, this.ctx.currentTime)); }
  pedal(down: boolean) {
    if (!this.ctx || down === this.sustain) return; this.sustain = down;
    const b = this.pedalBuf[down ? 0 : 1]; if (b) { const s = this.ctx.createBufferSource(), g = this.ctx.createGain(); s.buffer = b; g.gain.value = 0.25; s.connect(g); g.connect(this.master); s.start(); }
    if (!down) for (const v of this.voices) if (v.held) { v.held = false; this.releaseVoice(v, this.ctx.currentTime); }
  }
  /** Oprește tot ce sună sau este programat (schimbare de poziție, pauză). */
  stopAll(fade = 0.08) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    for (const v of this.voices) { v.gain.gain.cancelScheduledValues(t); v.gain.gain.setTargetAtTime(0, t, fade / 3); v.srcs.forEach(s => { try { s.stop(t + fade * 2 + 0.05); } catch { /* */ } }); v.released = true; }
  }
  /** Bătaie de metronom (singurul sunet sintetic din aplicație). */
  click(when: number, accent: boolean) {
    if (!this.ctx) return; const o = this.ctx.createOscillator(), g = this.ctx.createGain(); const t = Math.max(when, this.ctx.currentTime);
    o.frequency.value = accent ? 1568 : 1046; o.type = 'triangle'; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(accent ? 0.5 : 0.32, t + 0.002); g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 0.09);
  }
  get voiceCount() { return this.voices.length; }
  get bufferCount() { return this.bufs.size; }
  /** Eliberează mostrele din afara registrului curent. */
  trim(lo: number, hi: number) { for (const k of [...this.bufs.keys()]) { const s = +k.split(':')[0]; if (s < lo - 6 || s > hi + 6) this.bufs.delete(k); } }
}

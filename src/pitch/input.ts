/** Intrare unificată: microfon (detector polifonic în AudioWorklet), MIDI (opțional) și ecran tactil. */
import type { NoteInput } from '../core/types.ts';
import { Emitter } from '../core/util.ts';
import type { AudioEngine } from '../audio/engine.ts';
import { settings } from '../core/settings.ts';
import { kvGet, kvSet } from '../progress/store.ts';

export interface DetFrame { t: number; ct: number; rms: number; flux: number; peaks: number; active: number[]; onsets: { midi: number; conf: number; freq: number; cents: number; amp: number; re: number; exp: number }[]; top?: { midi: number; freq: number; s: number }; spectrum?: Float32Array }
export type MicState = 'off' | 'starting' | 'on' | 'denied' | 'lost' | 'unsupported';

export interface CalProfile {
  date: number; noiseRms: number; noiseDb: number; noise: number[]; a4: number; sens: number;
  ampSoft: number; ampNormal: number; ampLoud: number; singles: number; singlesOk: number; polyOk: number; polyTotal: number;
  repeatOk: number; repeatTotal: number; pedalFalse: number; latencyMs: number; baseLatencyMs: number; quality: number; notes: string[];
}

export class InputBus {
  note = new Emitter<NoteInput>(); off = new Emitter<{ midi: number; source: string }>(); frame = new Emitter<DetFrame>(); state = new Emitter<MicState>();
  micState: MicState = 'off'; level = 0; active: number[] = []; profile: CalProfile | null = null;
  private stream?: MediaStream; private node?: AudioWorkletNode; private src?: MediaStreamAudioSourceNode; private moduleLoaded = false;
  private self: { midi: number; at: number }[] = []; midiState: 'off' | 'on' | 'unsupported' | 'denied' = 'off'; midiName = '';
  lastFrameAt = 0; private watchdog = 0;
  constructor(private engine: AudioEngine) {}

  async loadProfile() { this.profile = await kvGet<CalProfile | null>('calibration', null); if (this.profile) { settings.a4 = this.profile.a4; } }
  async saveProfile(p: CalProfile) { this.profile = p; await kvSet('calibration', p); this.applyProfile(); }
  applyProfile() {
    if (!this.node) return; const p = this.profile;
    this.node.port.postMessage({ a4: p?.a4 ?? settings.a4, sens: (p?.sens ?? 1) * settings.micSens, noise: p?.noise ?? [] });
  }
  private setState(s: MicState) { this.micState = s; this.state.emit(s); }

  /** Pornește microfonul. Prelucrarea este integral locală. */
  async startMic(): Promise<MicState> {
    if (this.micState === 'on') return 'on';
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) { this.setState('unsupported'); return 'unsupported'; }
    this.setState('starting'); const ctx = this.engine.ensure();
    try {
      const as = (navigator as any).audioSession; if (as) { try { as.type = 'play-and-record'; } catch { /* */ } }
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } as any, video: false });
      if (!this.moduleLoaded) { await ctx.audioWorklet.addModule(new URL('./pitch-worklet.js', document.baseURI).href); this.moduleLoaded = true; }
      this.src = ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(ctx, 'legato-detector', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      const sink = ctx.createGain(); sink.gain.value = 0; this.src.connect(this.node); this.node.connect(sink); sink.connect(ctx.destination);
      this.node.port.onmessage = e => this.onFrame(e.data as DetFrame);
      this.applyProfile();
      const track = this.stream.getAudioTracks()[0];
      track.addEventListener('ended', () => this.lost());
      this.lastFrameAt = performance.now(); clearInterval(this.watchdog);
      this.watchdog = window.setInterval(() => { // microfon „mut” (alt program l-a preluat, permisiune retrasă)
        if (this.micState === 'on' && document.visibilityState === 'visible' && ctx.state === 'running' && performance.now() - this.lastFrameAt > 2500) this.lost();
      }, 1000);
      this.setState('on'); return 'on';
    } catch (e: any) {
      this.cleanup(); this.setState(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : e?.name === 'NotFoundError' ? 'unsupported' : 'denied'); return this.micState;
    }
  }
  private lost() { if (this.micState !== 'on') return; this.cleanup(); this.setState('lost'); }
  private cleanup() {
    clearInterval(this.watchdog);
    try { this.src?.disconnect(); this.node?.disconnect(); if (this.node) this.node.port.onmessage = null; this.stream?.getTracks().forEach(t => t.stop()); } catch { /* */ }
    this.src = undefined; this.node = undefined; this.stream = undefined; this.level = 0; this.active = [];
    const as = (navigator as any).audioSession; if (as) { try { as.type = 'playback'; } catch { /* */ } }
  }
  stopMic() { this.cleanup(); this.setState('off'); }
  setExpected(list: number[]) { this.node?.port.postMessage({ expected: list }); }
  wantSpectrum(on: boolean) { this.node?.port.postMessage({ spectrum: on }); }
  post(msg: any) { this.node?.port.postMessage(msg); }
  /** Aplicația anunță notele pe care le redă ea însăși, ca microfonul să nu le confunde cu interpretarea. */
  markSelf(midi: number, atPerf: number) { if (settings.headphones) return; this.self.push({ midi, at: atPerf }); if (this.self.length > 64) this.self.splice(0, 16); }
  private isSelf(midi: number, now: number) {
    for (let i = this.self.length - 1; i >= 0; i--) { const s = this.self[i]; const dt = now - s.at; if (dt > 450) break; if (dt > -80 && (s.midi === midi || s.midi + 12 === midi || s.midi + 19 === midi || s.midi - 12 === midi)) return true; }
    return false;
  }
  private onFrame(f: DetFrame) {
    const now = performance.now(); this.lastFrameAt = now; this.level = f.rms; this.active = f.active; this.frame.emit(f);
    const procDelay = Math.max(0, (this.engine.now - f.ct) * 1000);
    for (const o of f.onsets) {
      if (this.isSelf(o.midi, now)) continue;
      const p = this.profile; const vel = p && p.ampLoud > p.ampSoft ? Math.max(0.1, Math.min(1, 0.25 + 0.6 * Math.log(o.amp / p.ampSoft) / Math.log(p.ampLoud / p.ampSoft))) : Math.max(0.15, Math.min(1, 0.6 + 0.12 * Math.log10(o.amp / 0.01)));
      this.note.emit({ midi: o.midi, vel, conf: o.conf, freq: o.freq, cents: o.cents, source: 'mic', time: now - procDelay });
    }
  }
  touch(midi: number, vel = 0.7) { this.note.emit({ midi, vel, conf: 1, source: 'touch', time: performance.now() }); }
  touchOff(midi: number) { this.off.emit({ midi, source: 'touch' }); }

  /** Web MIDI (opțional, pe dispozitivele compatibile). */
  async startMidi(): Promise<string> {
    const nav = navigator as any; if (!nav.requestMIDIAccess) { this.midiState = 'unsupported'; return this.midiState; }
    try {
      const acc = await nav.requestMIDIAccess(); const hook = () => {
        const names: string[] = [];
        acc.inputs.forEach((inp: any) => { names.push(inp.name); inp.onmidimessage = (e: any) => {
          const [st, n, v] = e.data; const hi = st & 0xf0;
          if (hi === 0x90 && v > 0) this.note.emit({ midi: n, vel: v / 127, conf: 1, source: 'midi', time: performance.now() });
          else if (hi === 0x80 || (hi === 0x90 && v === 0)) this.off.emit({ midi: n, source: 'midi' });
        }; });
        this.midiName = names.join(', '); this.midiState = 'on';
      };
      hook(); acc.onstatechange = hook; return 'on';
    } catch { this.midiState = 'denied'; return 'denied'; }
  }
}

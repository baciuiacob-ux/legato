/** Contextul aplicației: instanțe partajate și navigare. */
import { AudioEngine } from './audio/engine.ts';
import { InputBus } from './pitch/input.ts';
import { settings } from './core/settings.ts';
import type { SessionCfg } from './learning/session.ts';

export const engine = new AudioEngine();
export const input = new InputBus(engine);
export function applyAudioSettings() {
  engine.voicing = settings.voicing; engine.quality = settings.quality; engine.sustainExtra = settings.sustainExtra;
  if (!engine.ctx) return; engine.setVoicing(settings.voicing); engine.setReverb(settings.reverb); engine.setMaster(settings.master); engine.setHandVolume(0, settings.volL); engine.setHandVolume(1, settings.volR);
}
export interface View { el: HTMLElement; destroy?: () => void }
export interface PlayRequest { cfg: Omit<SessionCfg, 'song'>; songId: string; variant: string; planBlock?: string; minutes?: number; back: string }
export const nav = { pending: null as PlayRequest | null, go(hash: string) { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; } };

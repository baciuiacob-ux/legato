import { kvGet, kvSet } from '../progress/store.ts';
import type { Voicing, Quality } from '../audio/engine.ts';

export interface Settings {
  labels: boolean; octaves: boolean; fingers: boolean; keyLabels: boolean; flats: boolean;
  noteScale: number; lookahead: number; handsOverlay: boolean; autoZoom: boolean;
  metronome: boolean; countIn: boolean; volL: number; volR: number; master: number; reverb: number;
  voicing: Voicing; quality: Quality; headphones: boolean; sustainExtra: number;
  micSens: number; tolMs: number; wrongConf: number; latencyMs: number; a4: number;
  voice: boolean; haptics: boolean; dailyMinutes: number; autoHide: boolean; autoAdvance: boolean; target: number;
  onboarded: boolean;
}
export const DEFAULTS: Settings = {
  labels: true, octaves: false, fingers: true, keyLabels: true, flats: false,
  noteScale: 1, lookahead: 4.5, handsOverlay: false, autoZoom: true,
  metronome: false, countIn: true, volL: 0.85, volR: 1, master: 0.9, reverb: 0.3,
  voicing: 'concert', quality: 'standard', headphones: false, sustainExtra: 0.12,
  micSens: 1, tolMs: 130, wrongConf: 0.6, latencyMs: 70, a4: 440,
  voice: false, haptics: true, dailyMinutes: 40, autoHide: true, autoAdvance: true, target: 0.9,
  onboarded: false,
};
export const settings: Settings = { ...DEFAULTS };
const listeners = new Set<() => void>();
export async function loadSettings() { Object.assign(settings, await kvGet('settings', {})); }
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) { settings[k] = v; kvSet('settings', { ...settings }); listeners.forEach(f => f()); }
export const onSettings = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

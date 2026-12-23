export const RO_NAMES = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
export const RO_FLAT = ['Do', 'Re♭', 'Re', 'Mi♭', 'Mi', 'Fa', 'Sol♭', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
export const isBlack = (m: number) => BLACK[((m % 12) + 12) % 12] === 1;
export const octaveOf = (m: number) => Math.floor(m / 12) - 1;
export const noteName = (m: number, flats = false) => (flats ? RO_FLAT : RO_NAMES)[((m % 12) + 12) % 12];
export const noteFull = (m: number, flats = false) => `${noteName(m, flats)}${octaveOf(m)}`;
export const midiFreq = (m: number, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
export const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const fmtTime = (s: number) => {
  s = Math.max(0, Math.round(s)); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, '0')}`;
};
export const fmtMin = (sec: number) => sec < 60 ? `${Math.round(sec)} s` : `${Math.round(sec / 60)} min`;
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'melodie';

/** Emițător minimal de evenimente. */
export class Emitter<T> {
  private fns = new Set<(v: T) => void>();
  on(fn: (v: T) => void) { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  emit(v: T) { for (const f of [...this.fns]) f(v); }
}

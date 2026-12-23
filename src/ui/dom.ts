import { esc } from '../core/util.ts';
export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];
export function el(html: string): HTMLElement { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement; }
export function on(root: ParentNode, sel: string, ev: string, fn: (e: Event, target: HTMLElement) => void) {
  root.addEventListener(ev, e => { const t = (e.target as HTMLElement).closest?.(sel) as HTMLElement | null; if (t && (root as Node).contains(t)) fn(e, t); });
}
let gt: HTMLElement | null = null; let gtT = 0;
export function gtoast(text: string, ms = 2800) { gt?.remove(); gt = el(`<div class="gtoast">${esc(text)}</div>`); document.body.appendChild(gt); clearTimeout(gtT); gtT = window.setTimeout(() => gt?.remove(), ms); }
/** Dialog modal construit în pagină (fără alert/confirm). */
export function modal(html: string, wide = false): { root: HTMLElement; close: () => void } {
  const root = el(`<div class="overlay modal-bg"><div class="sheet" style="${wide ? 'width:min(820px,100%)' : ''}">${html}</div></div>`); document.body.appendChild(root);
  const close = () => root.remove(); root.addEventListener('click', e => { if (e.target === root) close(); }); return { root, close };
}
export function confirmDlg(title: string, text: string, okLabel = 'Confirmă'): Promise<boolean> {
  return new Promise(res => { const m = modal(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="row" style="justify-content:flex-end;margin-top:20px"><button class="btn ghost" data-x="0">Renunță</button><button class="btn gold" data-x="1">${esc(okLabel)}</button></div>`);
    on(m.root, '[data-x]', 'click', (_e, t) => { m.close(); res(t.dataset.x === '1'); }); });
}
const P = (d: string, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
export const IC = {
  library: P('<rect x="3" y="4" width="7" height="16" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/><path d="M6.5 8v4M17.5 8v4"/>'),
  today: P('<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/><path d="M8.5 14.5l2.3 2.3 4.7-4.6"/>'),
  chart: P('<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>'),
  wave: P('<path d="M3 12h2l2-6 3 14 3-11 2 6 2-3h4"/>'),
  tune: P('<path d="M12 3v4M12 17v4M5 12H3M21 12h-2"/><circle cx="12" cy="12" r="5"/><path d="M12 12l3-2"/>'),
  gear: P('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-2.9 1.2V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-2.9-1.2l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00-1.2-2.9H3a2 2 0 110-4h.1a1.7 1.7 0 001.2-2.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 002.9-1.2V3a2 2 0 114 0v.1a1.7 1.7 0 002.9 1.2l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 001.2 2.9h.1a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>'),
  back: P('<path d="M15 5l-7 7 7 7"/>'), play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.2v13.6a1 1 0 001.5.9l11-6.8a1 1 0 000-1.8l-11-6.8A1 1 0 008 5.2z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.5" height="14" rx="1.2"/><rect x="13.5" y="5" width="4.5" height="14" rx="1.2"/></svg>',
  restart: P('<path d="M4 12a8 8 0 108-8H7"/><path d="M10 1L7 4l3 3"/>'), star: P('<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z"/>'),
  starF: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z"/></svg>',
  mic: P('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0013 0M12 18v3"/>'), micOff: P('<path d="M4 4l16 16M9 9v2a3 3 0 004.6 2.5M15 10.5V6a3 3 0 00-5.7-1.3M5.5 11.5a6.5 6.5 0 0010 5.5M18.5 11.5a6.4 6.4 0 01-.6 2.7M12 18v3"/>'),
  metro: P('<path d="M8 3h8l3 18H5z"/><path d="M12 15l5-9"/>'), loop: P('<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 014-4h12M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 01-4 4H4"/>'),
  sliders: P('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>'), full: P('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  plus: P('<path d="M12 5v14M5 12h14"/>'), eye: P('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'), step: P('<path d="M4 18h4v-4h4v-4h4V6h4"/>'),
  rhythm: P('<circle cx="7" cy="17" r="3"/><circle cx="18" cy="15" r="3"/><path d="M10 17V5l11-2v12"/>'), up: P('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'), brain: P('<path d="M9 4a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 002 5 3 3 0 006 0V7a3 3 0 00-3-3zM15 4a3 3 0 013 3 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-6 0"/>'),
  concert: P('<path d="M12 3l2.5 5.5L20 9l-4 4 1 5.5-5-2.8-5 2.8 1-5.5-4-4 5.5-.5z"/>'), target: P('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="0.8" fill="currentColor"/>'), ear: P('<path d="M7 9a5 5 0 0110 0c0 3-3 4-3 7a3 3 0 01-6 0"/><path d="M10 10a2 2 0 014 0"/>'),
  hand: P('<path d="M8 13V5.5a1.5 1.5 0 013 0V11m0 0V4.5a1.5 1.5 0 013 0V11m0 0V6.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-1a6 6 0 01-5-2.7L3 14.5a1.5 1.5 0 012.5-1.6L8 15"/>'),
  coach: P('<path d="M12 3a6 6 0 00-3.5 10.9V16h7v-2.1A6 6 0 0012 3zM9.5 19h5M10.5 21.5h3"/>'), trash: P('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'), check: P('<path d="M5 12.5l4.5 4.5L19 7.5"/>'), bookmark: P('<path d="M7 3h10v18l-5-4-5 4z"/>'),
  zoomIn: P('<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5M11 8v6M8 11h6"/>'), zoomOut: P('<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5M8 11h6"/>'), phones: P('<path d="M4 14v-2a8 8 0 0116 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>'), x: P('<path d="M6 6l12 12M18 6L6 18"/>'),
};
/** Copertă generată (fără imagini externe): gradient pe nuanța melodiei + arcuri inspirate de capacul pianului. */
export function coverSvg(hue: number, title: string, cls = 'cover'): string {
  const h2 = (hue + 40) % 360; const ini = esc(title.replace(/[^A-Za-zĂÂÎȘȚăâîșțÀ-ÿ ]/g, '').split(/\s+/).filter(w => w.length > 2).slice(0, 2).map(w => w[0].toUpperCase()).join('') || title[0] || '♪');
  return `<svg class="${cls}" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${esc(title)}"><defs><linearGradient id="g${hue}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 46% 24%)"/><stop offset="1" stop-color="hsl(${h2} 52% 9%)"/></linearGradient><radialGradient id="r${hue}" cx="0.78" cy="0.12" r="0.9"><stop offset="0" stop-color="hsl(${hue} 80% 70% / 0.42)"/><stop offset="0.6" stop-color="hsl(${hue} 80% 60% / 0)"/></radialGradient></defs>
  <rect width="320" height="200" fill="url(#g${hue})"/><rect width="320" height="200" fill="url(#r${hue})"/>
  ${[0, 1, 2, 3, 4, 5].map(i => `<path d="M${-40 + i * 16} 210 C ${60 + i * 22} ${150 - i * 22}, ${190 + i * 14} ${170 - i * 26}, ${360} ${70 - i * 14}" fill="none" stroke="hsl(${hue} 70% 82% / ${0.07 + i * 0.022})" stroke-width="1.2"/>`).join('')}
  <text x="22" y="176" font-family="'New York',ui-serif,Georgia,serif" font-size="64" fill="hsl(${hue} 60% 92% / 0.9)" letter-spacing="2">${ini}</text><rect x="22" y="186" width="34" height="2" fill="#e6c26e"/></svg>`;
}
export function ringSvg(frac: number, label: string, sub = '', color = '#e6c26e'): string {
  const r = 46, c = 2 * Math.PI * r; return `<svg class="ring" viewBox="0 0 108 108"><circle cx="54" cy="54" r="${r}" fill="none" stroke="#222834" stroke-width="8"/><circle cx="54" cy="54" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.max(0, Math.min(1, frac)))}" transform="rotate(-90 54 54)"/><text x="54" y="${sub ? 53 : 60}" text-anchor="middle" font-size="24" font-weight="700" fill="#eef0f4" font-family="-apple-system,system-ui,sans-serif">${esc(label)}</text>${sub ? `<text x="54" y="70" text-anchor="middle" font-size="10.5" fill="#6b7484" font-family="-apple-system,system-ui,sans-serif">${esc(sub)}</text>` : ''}</svg>`;
}

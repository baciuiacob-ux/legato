import './styles.css';
import { loadSettings } from './core/settings.ts';
import { loadLibrary } from './library/library.ts';
import { input, nav, type View } from './app.ts';
import { el, on, IC, $ } from './dom-reexport.ts';
import { libraryView } from './ui/library.ts';
import { songView } from './ui/song.ts';
import { playerView } from './ui/player.ts';
import { todayView } from './ui/today.ts';
import { dashboardView } from './ui/dashboard.ts';
import { freeView } from './ui/free.ts';
import { calibrateView } from './ui/calibrate.ts';
import { settingsView } from './ui/settings.ts';

const TABS = [['#/', 'Bibliotecă', IC.library], ['#/today', 'Azi', IC.today], ['#/progress', 'Progres', IC.chart], ['#/free', 'Mod liber', IC.wave], ['#/calibrate', 'Calibrare', IC.tune], ['#/settings', 'Setări', IC.gear]];
async function boot() {
  (window as any).__legato = { input, nav };
  await loadSettings(); await Promise.all([loadLibrary(), input.loadProfile()]);
  const app = $('#app'); app.innerHTML = '';
  const rail = el(`<nav class="rail"><div class="wordmark">LEGATO</div>${TABS.map(([h, l, i], k) => `${k === 4 ? '<div class="sp"></div>' : ''}<button data-tab="${h}">${i}<span>${l}</span></button>`).join('')}</nav>`); const main = el(`<main class="main"></main>`); app.append(rail, main);
  on(rail, '[data-tab]', 'click', (_e, t) => nav.go(t.dataset.tab!));
  let cur: View | null = null; let token = 0;
  const route = async () => {
    const my = ++token; const h = location.hash || '#/'; const old = cur; cur = null;
    if (old) { try { await old.destroy?.(); } catch (e) { console.warn(e); } old.el.remove(); }
    let v: View;
    try {
      if (h === '#/play') { if (!nav.pending) { nav.go('#/'); return; } v = await playerView(nav.pending); }
      else if (h.startsWith('#/song/')) v = await songView(decodeURIComponent(h.slice(7)));
      else if (h === '#/today') v = await todayView(); else if (h === '#/progress') v = await dashboardView(); else if (h === '#/free') v = await freeView();
      else if (h === '#/calibrate') v = await calibrateView(); else if (h === '#/settings') v = await settingsView(); else v = await libraryView();
    } catch (e: any) { console.error(e); v = { el: el(`<div class="view"><div class="banner">Nu am putut deschide pagina: ${String(e?.message || e).replace(/</g, '&lt;')}</div><button class="btn" onclick="location.hash='#/'">Înapoi la bibliotecă</button></div>`) }; }
    if (my !== token) { v.destroy?.(); return; }
    cur = v; rail.style.display = h === '#/play' ? 'none' : ''; (h === '#/play' ? app : main).appendChild(v.el);
    rail.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.tab === (h.startsWith('#/song/') ? '#/' : h)));
  };
  window.addEventListener('hashchange', route); await route();
  if ('serviceWorker' in navigator && import.meta.env.PROD && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
}
boot().catch(e => { console.error(e); document.getElementById('app')!.innerHTML = `<div class="splash"><div class="wordmark">LEGATO</div><div class="splash-sub">Eroare la pornire: ${String(e?.message || e).replace(/</g, '&lt;')}</div></div>`; });

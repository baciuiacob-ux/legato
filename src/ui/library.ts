import type { View } from '../app.ts';
import { nav } from '../app.ts';
import { listSongs, importFile, getSong } from '../library/library.ts';
import { getProgress, overallMastery, isLearned, saveProgress } from '../progress/progress.ts';
import { el, on, $, IC, coverSvg, gtoast, modal } from './dom.ts';
import { esc, fmtTime } from '../core/util.ts';

let filter = 'Toate';
export async function libraryView(): Promise<View> {
  const root = el(`<div class="view"><div class="view-head"><div><h1>Bibliotecă</h1><div class="sub">Alege o melodie și învaț-o fragment cu fragment.</div></div><button class="btn gold" data-add>${IC.plus}Adaugă melodie</button></div><div class="chips" data-chips style="margin-bottom:18px"></div><div class="lib-grid" data-grid></div></div>`);
  const render = async () => {
    const songs = listSongs(); const info = await Promise.all(songs.map(async m => { const p = await getProgress(m.id); let mastery = 0, learned = false; if (p.started) { try { const s = await getSong(m.id); mastery = overallMastery(s, p); learned = isLearned(s, p); } catch { /* */ } } return { m, p, mastery, learned }; }));
    const cats = [...new Set(songs.map(s => s.category))]; const chips = ['Toate', 'Favorite', 'Începute', 'Învățate', ...cats]; if (!chips.includes(filter)) filter = 'Toate';
    $('[data-chips]', root).innerHTML = chips.map(c => `<button class="chip ${c === filter ? 'on' : ''}" data-chip="${esc(c)}">${esc(c)}</button>`).join('');
    const shown = info.filter(x => filter === 'Toate' || (filter === 'Favorite' ? x.p.favorite : filter === 'Începute' ? x.p.started && !x.learned : filter === 'Învățate' ? x.learned : x.m.category === filter));
    const hasMariage = songs.some(s => /mariage/i.test(s.title));
    $('[data-grid]', root).innerHTML = shown.map(({ m, p, mastery }) => `<button class="song-card" data-song="${esc(m.id)}">${coverSvg(m.hue, m.title)}<span class="fav ${p.favorite ? 'on' : ''}" data-fav="${esc(m.id)}">${p.favorite ? IC.starF : IC.star}</span>
      <div class="body"><div class="t">${esc(m.title)}</div><div class="c">${esc(m.composer)}</div><div class="meta"><span class="dots">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= m.difficulty ? 'on' : ''}"></i>`).join('')}</span><span>${fmtTime(m.duration)}</span><span>${esc(m.category)}</span></div>${p.started ? `<div class="pbar"><i style="width:${Math.round(mastery * 100)}%"></i></div>` : ''}</div></button>`).join('')
      + (filter === 'Toate' && !hasMariage ? `<button class="song-card add-card" data-add data-preset="Mariage d’Amour|Paul de Senneville|Romantic">${IC.plus}<b>Mariage d’Amour</b><span class="small">Paul de Senneville · loc rezervat.<br>Importă fișierul tău MIDI sau MusicXML licențiat și îl segmentez automat.</span></button>` : '')
      + (filter === 'Toate' || !shown.length ? `<button class="song-card add-card" data-add>${IC.plus}<b>Adaugă melodie</b><span class="small">MIDI · MusicXML · MXL · JSON</span></button>` : '');
  };
  on(root, '[data-chip]', 'click', (_e, t) => { filter = t.dataset.chip!; render(); });
  on(root, '[data-fav]', 'click', async (e, t) => { e.stopPropagation(); const p = await getProgress(t.dataset.fav!); p.favorite = !p.favorite; await saveProgress(p); render(); });
  on(root, '[data-song]', 'click', (e, t) => { if ((e.target as HTMLElement).closest('[data-fav]')) return; nav.go('#/song/' + t.dataset.song); });
  on(root, '[data-add]', 'click', (_e, t) => { const [title, composer, category] = (t.dataset.preset || '||').split('|'); importDialog(render, { title, composer, category }); });
  await render(); return { el: root };
}

export function importDialog(done: () => void, preset: { title?: string; composer?: string; category?: string } = {}) {
  const m = modal(`<h2>Adaugă melodie</h2><p class="muted small">Alege un fișier <b>MIDI</b> (.mid), <b>MusicXML</b> (.musicxml, .xml, .mxl) sau <b>JSON</b> LEGATO. Mâinile, digitația, tonalitatea și fragmentele (5–10 s, pe fraze) sunt deduse automat. Fișierul rămâne doar pe acest dispozitiv.</p>
  <div class="grid" style="grid-template-columns:1fr 1fr;margin:14px 0"><input class="field" data-f="title" placeholder="Titlu (opțional)" value="${esc(preset.title || '')}"><input class="field" data-f="composer" placeholder="Compozitor (opțional)" value="${esc(preset.composer || '')}"></div>
  <input class="field" data-f="category" placeholder="Categorie (ex. Romantic)" value="${esc(preset.category || '')}" style="margin-bottom:14px">
  <input type="file" data-file accept=".mid,.midi,.musicxml,.xml,.mxl,.json,audio/midi,application/json" style="display:none"><div data-msg class="small" style="min-height:20px;color:#ff8d90"></div>
  <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn ghost" data-close>Renunță</button><button class="btn gold" data-pick>Alege fișierul</button></div>
  <p class="faint tiny" style="margin-top:14px">Partiturile PDF și înregistrările audio (MP3/WAV) nu pot fi importate deocamdată: exportă-le întâi ca MIDI sau MusicXML dintr-un editor de partituri.</p>`);
  const file = $<HTMLInputElement>('[data-file]', m.root); const val = (k: string) => $<HTMLInputElement>(`[data-f="${k}"]`, m.root).value.trim();
  on(m.root, '[data-close]', 'click', () => m.close()); on(m.root, '[data-pick]', 'click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files?.[0]; if (!f) return; $('[data-msg]', m.root).textContent = '';
    try { const s = await importFile(f, { title: val('title') || undefined, composer: val('composer') || undefined, category: val('category') || undefined }); m.close(); gtoast(`„${s.title}” a fost adăugată: ${s.notes.length} note, ${s.segments.length} fragmente.`); done(); nav.go('#/song/' + s.id); }
    catch (e: any) { $('[data-msg]', m.root).textContent = e?.message || 'Fișierul nu a putut fi citit.'; file.value = ''; }
  });
}

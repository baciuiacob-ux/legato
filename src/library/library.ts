/** Biblioteca de melodii: manifest + fișiere JSON independente de cod; importuri păstrate local. */
import type { Song, SongMeta } from '../core/types.ts';
import { metaOf } from '../core/types.ts';
import { kvGet, kvSet, kvDel, kvKeys } from '../progress/store.ts';
import { parseMidi } from '../parsers/midi.ts';
import { parseMusicXml, unpackMxl } from '../parsers/musicxml.ts';
import { buildSong, songFromJson } from '../analysis/arrange.ts';
import { slug } from '../core/util.ts';

let metas: SongMeta[] = []; const cache = new Map<string, Song>();
export async function loadLibrary(): Promise<SongMeta[]> {
  let builtin: SongMeta[] = [];
  try { builtin = await (await fetch('./songs/index.json')).json(); } catch { /* offline fără cache */ }
  const custom: SongMeta[] = [];
  for (const k of await kvKeys('song:')) { const s = await kvGet<Song | null>(k, null); if (s) { cache.set(s.id, s); custom.push(metaOf(s)); } }
  metas = [...builtin, ...custom]; return metas;
}
export const listSongs = () => metas;
export const findMeta = (id: string) => metas.find(m => m.id === id);
export async function getSong(id: string): Promise<Song> {
  const c = cache.get(id); if (c) return c; const m = findMeta(id); if (!m?.file) throw new Error('Melodia nu a fost găsită.');
  const s = await (await fetch('./songs/' + m.file)).json() as Song; cache.set(id, s); return s;
}
/** Importă MIDI, MusicXML/MXL sau JSON. Analiza (mâini, digitație, fraze, tonalitate) este automată. */
export async function importFile(file: File, over: { title?: string; composer?: string; category?: string } = {}): Promise<Song> {
  const name = file.name.toLowerCase(); const base = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim(); let song: Song;
  if (/\.(mid|midi)$/.test(name)) { const raw = parseMidi(await file.arrayBuffer()); song = buildSong(raw, { title: over.title || raw.title || base, custom: true }); }
  else if (/\.mxl$/.test(name)) { const raw = parseMusicXml(unpackMxl(await file.arrayBuffer())); song = buildSong(raw, { title: over.title || raw.title || base, custom: true }); }
  else if (/\.(musicxml|xml)$/.test(name)) { const raw = parseMusicXml(await file.text()); song = buildSong(raw, { title: over.title || raw.title || base, custom: true }); }
  else if (/\.json$/.test(name)) { song = songFromJson(JSON.parse(await file.text())); if (over.title) song.title = over.title; }
  else if (/\.(pdf|mp3|wav|m4a)$/.test(name)) throw new Error('Importul din PDF și din înregistrări audio nu este încă disponibil. Exportă partitura ca MIDI sau MusicXML (MuseScore, Sibelius, Finale o pot face) și import-o aici.');
  else throw new Error('Format necunoscut. Sunt acceptate: .mid, .midi, .musicxml, .xml, .mxl, .json');
  if (over.composer) song.composer = over.composer; if (over.category) song.category = over.category;
  song.custom = true; song.title = song.title || base; song.id = 'u-' + slug(song.title); let n = 2; while (findMeta(song.id)) song.id = `u-${slug(song.title)}-${n++}`;
  await kvSet('song:' + song.id, song); cache.set(song.id, song); metas.push(metaOf(song)); return song;
}
export async function updateSong(song: Song) { await kvSet('song:' + song.id, song); cache.set(song.id, song); const i = metas.findIndex(m => m.id === song.id); if (i >= 0) metas[i] = metaOf(song); }
export async function deleteSong(id: string) { await kvDel('song:' + id); await kvDel('prog:' + id); cache.delete(id); metas = metas.filter(m => m.id !== id); }

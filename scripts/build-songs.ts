/** Convertește sursele MIDI (partituri CC0 din Mutopia Project) în melodii LEGATO + manifestul bibliotecii. */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseMidi } from '../src/parsers/midi.ts';
import { buildSong } from '../src/analysis/arrange.ts';
import { metaOf } from '../src/core/types.ts';

const M = 'Partitură din Mutopia Project (domeniu public, CC0), gravată de ';
const defs = [
  { file: 'fur_Elise_WoO59', id: 'fur-elise', scale: 1.2, dif: 3, title: 'Für Elise', composer: 'Ludwig van Beethoven', category: 'Clasic', hue: 38, by: 'Stelios Samelis',
    tips: ['Tema principală se cântă pianissimo, cu încheietura relaxată.', 'Alternanța Mi–Re♯ de la început: degetele 5–4, fără tensiune în braț.', 'Arpegiile mâinii stângi se leagă de dreapta ca o singură linie — nu accentua trecerea.', 'Exersează întâi tema (fragmentele de început), apoi secțiunile contrastante, la 50–60% din viteză.'] },
  { file: 'wtk1-prelude1', id: 'bach-preludiu-do', scale: 1.0, dif: 2, title: 'Preludiu în Do major, BWV 846', composer: 'Johann Sebastian Bach', category: 'Baroc', hue: 205, by: 'Tobias Erbsland',
    tips: ['Fiecare măsură este un singur acord desfăcut: memorează acordul, nu notele izolate.', 'Păstrează un puls perfect egal; folosește metronomul la viteză mică.', 'Mâna stângă ține primele două note pe toată durata figurii.'] },
  { file: 'gymnopedie_1', id: 'gymnopedie-1', scale: 1.3, dif: 2, title: 'Gymnopédie nr. 1', composer: 'Erik Satie', category: 'Impresionism', hue: 265, by: 'Evin Robertson',
    tips: ['Lent și dureros: lasă fiecare acord să respire.', 'Mâna stângă sare de la bas la acord — pregătește saltul din timp, cu privirea.', 'Melodia trebuie să plutească deasupra acompaniamentului: dreapta cântă mai apăsat decât stânga.'] },
  { file: 'chopin_prelude_op28_no7', id: 'chopin-preludiu-7', scale: 2.0, dif: 2, title: 'Preludiu op. 28 nr. 7', composer: 'Frédéric Chopin', category: 'Romantic', hue: 340, by: 'Magnus Lewis-Smith',
    tips: ['O miniatură de 16 măsuri — ideală pentru memorare completă.', 'Ritmul de mazurcă: sprijin ușor pe primul timp, apoi relaxare.', 'Acordul amplu din punctul culminant se poate arpegia dacă mâna nu îl cuprinde.'] },
  { file: 'SchumannOp15No07', id: 'traumerei', scale: 1.35, dif: 3, title: 'Träumerei (Visare), op. 15 nr. 7', composer: 'Robert Schumann', category: 'Romantic', hue: 18, by: 'Ying-Chun Liu',
    tips: ['Fraza urcă spre nota cea mai înaltă: crește ușor intensitatea, apoi lasă să se stingă.', 'Vocile interioare sunt împărțite între mâini — urmărește culorile pe claviatură.', 'Tempo liber, cântat; nu grăbi sfârșitul frazelor.'] },
  { file: 'anna-magdalena-04', id: 'menuet-sol', scale: 1.15, dif: 2, title: 'Menuet în Sol major, BWV Anh. 114', composer: 'Christian Petzold (atrib. J. S. Bach)', category: 'Baroc', hue: 150, by: 'Allen Garvin',
    tips: ['Dans elegant în trei timpi: primul timp ușor sprijinit.', 'Piesă excelentă pentru independența mâinilor — exersează-le separat, apoi împreună la 60%.'] },
  { file: 'debussy_Ste_Bergamesq_Clair', id: 'clair-de-lune', scale: 1.0, dif: 5, title: 'Clair de Lune', composer: 'Claude Debussy', category: 'Impresionism', hue: 225, by: 'Keith OHara',
    tips: ['Piesă avansată: începe cu primele fragmente, pianissimo, foarte legat.', 'Ritmul este fluid (9/8); ascultă demonstrația de mai multe ori înainte de a cânta.', 'Folosește antrenamentul adaptiv pentru pasajele cu arpegii ample.'] },
];
const index = [];
for (const d of defs) {
  const buf = readFileSync(`song-sources/${d.file}.midi`);
  const raw = parseMidi(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  if (d.scale !== 1) { for (const n of raw.notes) { n.t *= d.scale; n.d *= d.scale; } raw.beats = raw.beats.map(b => b * d.scale); raw.tempo = Math.round(raw.tempo / d.scale); }
  const song = buildSong(raw, { id: d.id, title: d.title, composer: d.composer, category: d.category, tips: d.tips, hue: d.hue, license: 'CC0 1.0 (domeniu public)', source: M + d.by + '.' });
  song.difficulty = d.dif;
  writeFileSync(`public/songs/${d.id}.json`, JSON.stringify(song));
  index.push(metaOf(song, `${d.id}.json`));
  const L = song.notes.filter(n => n.hand === 0).length;
  console.log(`${d.id.padEnd(20)} ${song.notes.length} note (S ${L} / D ${song.notes.length - L})  ${song.duration.toFixed(0)} s  ${song.tempo} bpm  ${song.key}  dif ${song.difficulty}  ${song.segments.length} fragmente  ${raw.beatsPerBar}/x  piste: ${[...new Set(raw.notes.map(n => n.track))].join(',')}`);
}
const fe = JSON.parse(readFileSync('public/songs/fur-elise.json', 'utf8'));
const NN = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
console.log('Für Elise D:', fe.notes.filter((n: any) => n.hand === 1).slice(0, 18).map((n: any) => NN[n.midi % 12] + (Math.floor(n.midi / 12) - 1) + '/' + n.finger).join(' '));
console.log('Für Elise S:', fe.notes.filter((n: any) => n.hand === 0).slice(0, 12).map((n: any) => NN[n.midi % 12] + (Math.floor(n.midi / 12) - 1) + '/' + n.finger).join(' '));
console.log('fragmente:', fe.segments.map((s: any) => (s.t1 - s.t0).toFixed(1)).join(' '));
writeFileSync('public/songs/index.json', JSON.stringify(index, null, 1));

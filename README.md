# LEGATO — aplicație interactivă pentru învățarea pianului

Aplicație web / PWA, cu interfața în limba română, gândită pentru iPhone și iPad în orientare orizontală.
Tot ce ține de sunet (redarea pianului și recunoașterea notelor prin microfon) rulează local, în browser;
nicio înregistrare nu părăsește dispozitivul.

## Pornire

```bash
npm install
npm run dev        # dezvoltare, http://localhost:5173
npm run build      # verificare TypeScript + build în dist/
npm run preview    # servește dist/ pe http://localhost:4173
```

`dist/` este un site static: poate fi publicat pe orice găzduire HTTPS (GitHub Pages, Netlify, Cloudflare Pages).
**HTTPS este obligatoriu** pentru microfon și pentru instalarea ca aplicație (PWA). Pe iPhone/iPad: Safari → Partajare →
„Adaugă pe ecranul principal”.

## Ce conține

| Zonă | Fișiere | Rol |
|---|---|---|
| Motor audio | `src/audio/engine.ts`, `public/samples/` | Pian din înregistrări reale (Salamander Grand, Yamaha C5): 5 straturi de intensitate, mostre de eliberare, pedală, reverberație, stereo, 3 timbre (Concert, Catifelat, Strălucitor) |
| Recunoaștere | `public/pitch-worklet.js`, `src/pitch/input.ts` | AudioWorklet: FFT 4096, pieptene armonic cu inarmonicitate, scădere spectrală, urmărirea atacurilor, compensarea sunetului propriu al aplicației; intrare unificată microfon / MIDI / atingere |
| Calibrare | `src/ui/calibrate.ts` | 5 etape (zgomot, note izolate, acorduri, repetate, intensități), profil salvat, raport |
| Sesiune de studiu | `src/learning/session.ts` | Modurile: Demonstrație, Pas cu pas, Exersare ritmică, Învățare progresivă, Memorare, Concert, Antrenament adaptiv, Ascultă și reprodu; Mod liber separat |
| Profesor și plan | `src/learning/coach.ts`, `src/learning/plan.ts` | Recomandări din date măsurate; program zilnic generat din progresul real |
| Afișare | `src/render/stage.ts` | Canvas: note descendente + claviatură de 88 de clape, multitouch, zoom |
| Bibliotecă / import | `src/library/library.ts`, `src/parsers/`, `src/analysis/arrange.ts` | Import MIDI, MusicXML/MXL, JSON; separarea mâinilor, digitație, fragmente, 3 variante de dificultate |
| Progres | `src/progress/` | IndexedDB: treceri, sesiuni, stăpânire pe fragmente, repetiție spațiată |
| PWA | `public/manifest.webmanifest`, `public/sw.js` | Instalare și funcționare fără conexiune după prima încărcare |

Tehnologie: TypeScript + Vite, fără framework de interfață (DOM + Canvas). Am ales această variantă în locul React
pentru că ecranul principal este un canvas animat la 60 FPS, iar restul paginilor sunt simple; pachetul final are
~58 kB (gzip) de cod.

## Cum adaugi o melodie

1. **Din aplicație (fără cod):** Bibliotecă → „Adaugă melodie” → alege un fișier `.mid`, `.musicxml`, `.mxl` sau `.json`.
   Aplicația separă mâinile (după pistă/portativ sau, în lipsă, după registru), calculează digitația, împarte piesa în
   fragmente de 5–10 secunde și generează variantele Începător / Intermediar / Original. Variantele doar **elimină**
   note (dublări, voci interioare); nu adaugă nimic.
2. **În biblioteca inclusă:** pune un fișier MIDI în `song-sources/`, adaugă o intrare în `scripts/build-songs.ts`
   și rulează `npm run songs`. Rezultatul apare în `public/songs/`.

Formatul JSON (`legato-song/1`): `title`, `composer`, `bpm`, `beatsPerBar`, `beats[]`, `notes[]`
(`midi`, `t` și `d` în secunde, `v` intensitate 0–1, `hand` 0 = stânga / 1 = dreapta, `finger` 1–5), `segments[]`.

### Mariage d'Amour

Piesa (Paul de Senneville, 1979) este protejată de drepturi de autor și **nu este inclusă**. Nu am transcris-o din
memorie: ar fi însemnat note inventate. În bibliotecă există un loc rezervat care deschide importul; după ce furnizezi
un fișier MIDI sau MusicXML licențiat, aplicația produce automat cele trei variante, fragmentele și digitația.

## Melodii incluse și licențe

Partiturile provin din [Mutopia Project](https://www.mutopiaproject.org) (domeniu public / CC0), convertite din
LilyPond în MIDI și apoi în formatul aplicației: Beethoven — Für Elise; Bach — Preludiu în Do major BWV 846 și
Menuet în Sol (Caietul Annei Magdalena); Satie — Gymnopédie nr. 1; Chopin — Preludiu op. 28 nr. 7;
Schumann — Träumerei; Debussy — Clair de Lune.

Sunetul de pian: **Salamander Grand Piano V3** de Alexander Holm, licență
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Pentru dimensiune, aplicația folosește 5 din cele 16
straturi de intensitate, tăiate la 10 secunde, în format MP3 (7,8 MB în total).

## Teste executate și rezultate

Toate rezultatele de mai jos provin din rulări reale în containerul de dezvoltare (Linux, Chromium fără GPU).

### Teste în browser (`node tests/e2e.mjs`, Playwright + Chromium): 30 din 31 trecute, 0 erori în consolă

Trecute: bibliotecă și filtre; navigare; demonstrație (60 FPS, abatere audio–video sub 10 ms); bara de progres,
A–B, puncte favorite, metronom, repetare; opțiunile din player; Pas cu pas (așteaptă, marchează greșeala, salvează);
trecere automată la fragmentul următor; acorduri (toate notele sunt necesare); Exersare ritmică (corect / anticipat /
omis); Învățare progresivă (70 % → 80 % după trei treceri curate, înapoi la 70 % după una slabă); Memorare
(nivelurile 0→4); Ascultă și reprodu; Concert cu raport; Antrenament adaptiv; acompaniament pentru cealaltă mână;
variante de dificultate; import MIDI / MusicXML / JSON și fișier invalid; păstrarea datelor după reîncărcare;
programul zilnic; microfon refuzat; microfon întrerupt; Mod liber (Mi5, 660,6 Hz, încredere 93 %);
**recunoaștere prin microfon cap-coadă, mâna dreaptă, Für Elise: 35/35 pași**; iPhone orizontal și vertical,
iPad orizontal (emulare), inclusiv trei clape apăsate simultan.

Eșuat: **recunoaștere prin microfon cap-coadă, ambele mâini: 23/47 pași.** Înregistrarea de test rulează continuu;
la prima notă nerecunoscută (Si4 cântat încet peste Mi2, pasul 14) aplicația așteaptă corect, dar înregistrarea
merge mai departe și restul nu mai poate fi aliniat. Măsurat pas cu pas pe aceeași înregistrare
(`tests/aligned-sim.ts`): 46 din 47 pași recunoscuți la prima lovitură.

### Precizia recunoașterii (`npm run test:detector`)

Semnal de test: redări sintetice din mostrele reale de pian, cu zgomot de fond și reflexii timpurii adăugate.
**Nu este o măsurătoare cu un pian real într-o cameră reală.** Valorile variază cu 1–3 puncte între rulări.

| Test | Obiectiv | Cu note așteptate (moduri de învățare) | Fără context (Mod liber) |
|---|---|---|---|
| Note individuale | 99 % | 98,6–100 % | 87,7 % |
| Două note simultane | 95 % | 95–95,6 % | 70 % |
| Acorduri de trei note | 90 % | 93,8–94,3 % | 71,9 % |
| Ambele mâini (4 note) | 85 % | 82,9–85,4 % | 53,8 % |
| Note repetate (4,5/s) | — | 100 % | 99,5 % |
| Melodie cu pedală | — | 92,5–93,6 % | 55,8 % |
| Latență mediană / P90 | sub 100 ms | 44–65 ms / 59–97 ms | 97–108 ms / 129–161 ms |
| Doar zgomot, 6 s | 0 note false | 0 | 0 |

Latența este cea a algoritmului; pe dispozitiv se adaugă întârzierea microfonului (neverificată).

Limite cunoscute, măsurate:
- Când se cântă altă notă decât cea așteptată, nota așteptată este acceptată greșit în 15–16 % din încercări,
  aproape întotdeauna când nota cântată este cu o octavă mai jos (armonicele ei coincid cu nota așteptată).
- Cu pedala apăsată apar multe atacuri suplimentare din rezonanță (≈230 la 360 de note); în modurile de învățare
  sunt filtrate dacă nu depășesc pragul de încredere, dar pot genera note „greșite” false.
- În Mod liber (fără note așteptate) acordurile sunt recunoscute mult mai slab decât notele individuale.

### Netestat — trebuie verificat pe dispozitivul tău

- iPhone / iPad reale, în Safari (am testat doar emularea dimensiunilor în Chromium).
- Recunoașterea cu un pian real, în cameră reală, cu microfonul iPhone/iPad; latența reală a microfonului.
- Calibrarea cap-coadă cu un instrument real (etapele au fost verificate doar ca interfață).
- Instalarea ca PWA și funcționarea fără conexiune după publicare (service worker-ul nu rulează pe `localhost` fără HTTPS în testele mele).
- Web MIDI (Safari pe iOS nu îl oferă; în Chrome pe desktop nu am avut un dispozitiv MIDI).
- Vocea profesorului (depinde de vocile românești instalate pe dispozitiv), vibrațiile, ecranul complet pe iOS.
- Consumul bateriei și temperatura la sesiuni de 30–45 de minute. Măsurat doar: 60 FPS și ~200 MB memorie JS la
  Clair de Lune, calitate „Concert”, în Chromium.

## Ce nu este implementat

- Import din PDF (OMR) și din audio — prevăzute de arhitectură (un parser nou în `src/parsers/`), neimplementate.
- Mâinile animate sunt schematice (poziția degetelor deasupra clapelor), nu o animație realistă; sunt oprite implicit.
- Un singur instrument înregistrat (Salamander), cu trei timbre obținute prin egalizare; nu există un al doilea set de mostre.
- Durata ținerii notelor nu este evaluată (nici prin microfon, nici prin MIDI/atingere): se verifică nota și momentul atacului.

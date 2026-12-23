/** Structura standard a unei melodii LEGATO. Timpii sunt în secunde, la tempo 100%. */
export type Hand = 0 | 1; // 0 = stânga, 1 = dreapta

export interface Note {
  id: number;
  midi: number;   // 21..108
  t: number;      // început (s)
  d: number;      // durată (s)
  v: number;      // intensitate 0..1
  hand: Hand;
  finger?: number; // 1..5
}

export interface Segment { id: number; t0: number; t1: number; name: string }

export interface Song {
  format: 'legato-song/1';
  id: string;
  title: string;
  composer: string;
  category: string;
  difficulty: number; // 1..5
  tempo: number;      // BPM nominal
  key: string;        // tonalitate (ex. „La minor”)
  duration: number;
  beats: number[];    // momentele timpilor (s)
  beatsPerBar: number;
  notes: Note[];
  segments: Segment[];
  tips: string[];
  hue: number;        // nuanța copertei generate
  license?: string;
  source?: string;
  custom?: boolean;
  variant?: string;
}

export interface SongMeta {
  id: string; title: string; composer: string; category: string; difficulty: number;
  tempo: number; key: string; duration: number; hue: number; file?: string; custom?: boolean;
  noteCount: number; segments: number; license?: string;
}

export const metaOf = (s: Song, file?: string): SongMeta => ({
  id: s.id, title: s.title, composer: s.composer, category: s.category, difficulty: s.difficulty,
  tempo: s.tempo, key: s.key, duration: s.duration, hue: s.hue, file, custom: s.custom,
  noteCount: s.notes.length, segments: s.segments.length, license: s.license,
});

/** Eveniment de intrare unificat (microfon, MIDI, ecran tactil). */
export interface NoteInput {
  midi: number; vel: number; conf: number; freq?: number; cents?: number;
  source: 'mic' | 'midi' | 'touch'; time: number; // performance.now()
}

// Zentrales Datenmodell von SongFusion.
// Zeitangaben sind immer Sekunden (float).
// "local"  = Zeit innerhalb einer einzelnen Songversion.
// "ref"    = Zeit auf der Referenz-Timeline (= lokale Zeit der Referenzversion).

export type Grade = 1 | 2 | 3 | 4 | 5 | 6;

export interface Rating {
  id: string;
  start: number; // local
  end: number; // local
  grade: Grade;
}

export type SectionKind = 'intro' | 'verse' | 'prehook' | 'hook' | 'bridge' | 'outro' | 'other';

export interface Section {
  id: string;
  kind: SectionKind;
  label: string;
  start: number; // ref
  end: number; // ref
  /** 0..1 – Sicherheit der automatischen Erkennung */
  confidence: number;
  /** true = automatischer Vorschlag, noch nicht vom Nutzer bestätigt */
  suggested: boolean;
}

/** Piecewise-lineare, monotone Zuordnung ref-Zeit -> lokale Zeit */
export type TimeMap = Array<[number, number]>;

export interface Alignment {
  mode: 'auto' | 'manual' | 'reference';
  /** Anzeige-Offset: global(ref) = local + offset */
  offset: number;
  /** Nur bei mode=auto: DTW-Ankerpunkte [ref, local] */
  map: TimeMap | null;
  /** 0..1 */
  confidence: number;
  /** Tempoverhältnis local/ref aus der Ausrichtung (1 = gleich) */
  rate: number;
  note?: string;
}

export interface VersionAnalysis {
  tempo: number; // BPM
  tempoConfidence: number;
  beats: number[]; // local
  key: string; // z.B. "A-Moll"
  keyIndex: number; // 0..23 (0..11 Dur, 12..23 Moll)
  keyConfidence: number;
  rms: number; // gesamt RMS (linear)
  loudnessDb: number;
  analyzedAt: number;
}

export interface Version {
  id: string;
  name: string;
  fileName: string;
  duration: number;
  sampleRate: number;
  channels: number;
  color: string;
  visible: boolean;
  ratings: Rating[];
  alignment: Alignment;
  analysis: VersionAnalysis | null;
}

export interface Comment {
  id: string;
  /** null = Kommentar zum finalen Song */
  versionId: string | null;
  time: number; // local (bzw. final-Zeit)
  text: string;
  createdAt: number;
}

export interface ClipFlags {
  /** Versionen mit identischer (bester) Bewertung – Nutzerentscheidung nötig */
  tie?: string[];
  tieResolved?: boolean;
  /** Keine bessere Alternative für schlechte Bewertung vorhanden */
  noAlternative?: boolean;
  /** Note-5/6-Rest trotz besserer Alternative (z. B. durch manuelle Bearbeitung) */
  badKept?: boolean;
  unrated?: boolean;
}

export interface FinalClip {
  id: string;
  versionId: string;
  /** Bereich auf der Referenz-Timeline */
  refStart: number;
  refEnd: number;
  /** Quellbereich in der Version (local) */
  srcStart: number;
  srcEnd: number;
  /** Crossfade-Länge zum vorherigen Clip (Sekunden) */
  crossfade: number;
  gainDb: number;
  /** durchschnittliche Note dieser Passage in der gewählten Version (null = unbewertet) */
  score: number | null;
  flags: ClipFlags;
}

export interface FinalSong {
  clips: FinalClip[];
  createdAt: number;
  autoGain: boolean;
}

export interface ProjectSettings {
  pxPerSec: number;
  defaultCrossfadeMs: number;
  switchPenalty: number;
  minClipSec: number;
  snapToBeats: boolean;
  abPair: [string | null, string | null];
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  referenceId: string | null;
  versions: Version[];
  sections: Section[];
  comments: Comment[];
  final: FinalSong | null;
  settings: ProjectSettings;
}

export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  versionCount: number;
}

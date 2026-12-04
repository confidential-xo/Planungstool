import type { FinalClip, Project, Version } from '../types';
import { refToLocal, localToRef } from './timemap';
import { scoreRange } from './ratings';
import { keysCompatible, keyName } from '../analysis/rhythm';
import { uid, clamp } from './util';

/** Kosten je Sekunde pro Note (nichtlinear: schlechte Noten werden stark bestraft). */
/** Steil ansteigend: Note 1 hat klare Priorität (eine Note-1-Passage ab ~1 s rechtfertigt zwei Versionswechsel). */
export const GRADE_COST: Record<number, number> = { 1: 0, 2: 4, 3: 9, 4: 16, 5: 40, 6: 80 };
export const UNRATED_COST = 12;
/** Zusatzkosten für Note 5/6, wenn an dieser Stelle eine besser bewertete Version verfügbar ist (erzwingt Ersatz). */
const MUST_REPLACE = 1e6;

function costOf(mean: number | null, coverage: number): number {
  if (mean == null) return UNRATED_COST;
  // Kosten der bewerteten Anteile (Interpolation zwischen Noten) + unbewerteter Rest
  const lo = Math.floor(mean), hi = Math.ceil(mean);
  const c = lo === hi ? GRADE_COST[lo] : GRADE_COST[lo] + (GRADE_COST[hi] - GRADE_COST[lo]) * (mean - lo);
  return coverage * c + (1 - coverage) * UNRATED_COST;
}

export interface ComposeOptions {
  switchPenalty: number; // Kosten (Note·Sekunde) pro Versionswechsel
  minClipSec: number;
  crossfadeSec: number;
  snapToBeats: boolean;
  autoGain: boolean;
  /** bevorzugte Version bei Gleichstand (z.B. Nutzerwahl) – optional */
  preferred?: string[];
}

interface Seg {
  a: number;
  b: number;
}

function availableRange(v: Version) {
  const a = localToRef(v, 0), b = localToRef(v, v.duration);
  return [Math.min(a, b), Math.max(a, b)] as const;
}

function isAvailable(v: Version, a: number, b: number) {
  const la = refToLocal(v, a), lb = refToLocal(v, b);
  return la >= -0.05 && lb <= v.duration + 0.05 && lb > la;
}

export interface ComposeResult {
  clips: FinalClip[];
  /** Anzahl Clips mit Gleichstand, die eine Entscheidung brauchen */
  ties: number;
  noAlternative: number;
  unrated: number;
  /** Clips mit Note-5/6-Resten, obwohl eine bessere Alternative existiert (sollte praktisch nie vorkommen) */
  badKept?: number;
}

/** Bewertet einen Referenzbereich für eine Version. */
export function versionScore(v: Version, a: number, b: number) {
  const la = refToLocal(v, a), lb = refToLocal(v, b);
  return scoreRange(v.ratings, la, lb);
}

/**
 * Stellt aus allen Bewertungen die beste Kombination zusammen.
 * Elementarsegmente entstehen aus allen Bewertungs-, Abschnitts- und Verfügbarkeitsgrenzen (auf die
 * Referenzzeit abgebildet). Per dynamischer Programmierung (Viterbi) wird je Segment die Version mit
 * den geringsten Kosten gewählt – mit Strafe für Versionswechsel, damit keine Mikroschnitte entstehen.
 */
export function composeBest(project: Project, opts: ComposeOptions): ComposeResult {
  const versions = project.versions;
  const ref = versions.find((v) => v.id === project.referenceId) ?? versions[0];
  if (!ref) return { clips: [], ties: 0, noAlternative: 0, unrated: 0 };

  // Bereich der Referenz; Erweiterung nur, wo eine Version dort positiv (<=3) bewertet ist
  let domA = 0, domB = ref.duration;
  for (const v of versions) {
    if (v.id === ref.id) continue;
    const [va, vb] = availableRange(v);
    for (const r of v.ratings) {
      if (r.grade > 3) continue;
      const ra = localToRef(v, r.start), rb = localToRef(v, r.end);
      if (ra < domA) domA = Math.max(va, ra);
      if (rb > domB) domB = Math.min(vb, rb);
    }
  }

  // Grenzen sammeln
  const pts = new Set<number>([domA, domB]);
  const add = (t: number) => { if (t > domA + 0.05 && t < domB - 0.05) pts.add(Math.round(t * 1000) / 1000); };
  for (const s of project.sections) { add(s.start); add(s.end); }
  for (const v of versions) {
    const [va, vb] = availableRange(v);
    add(va); add(vb);
    for (const r of v.ratings) { add(localToRef(v, r.start)); add(localToRef(v, r.end)); }
  }
  const sorted = [...pts].sort((x, y) => x - y);
  const segs: Seg[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    if (sorted[i + 1] - sorted[i] < 0.02) continue;
    segs.push({ a: sorted[i], b: sorted[i + 1] });
  }
  // Lücken durch übersprungene Mikrosegmente schließen
  for (let i = 1; i < segs.length; i++) segs[i].a = segs[i - 1].b;
  if (segs.length) { segs[0].a = domA; segs[segs.length - 1].b = domB; }
  if (!segs.length) return { clips: [], ties: 0, noAlternative: 0, unrated: 0 };

  // Kostenmatrix
  const V = versions.length;
  const INF = 1e12;
  const cost: number[][] = segs.map((s) => {
    const scores = versions.map((v) => (isAvailable(v, s.a, s.b) ? versionScore(v, s.a, s.b) : null));
    const bestRated = Math.min(...scores.map((sc) => (sc?.mean != null && sc.coverage > 0.3 ? sc.mean : Infinity)));
    return versions.map((v, vi) => {
      const sc = scores[vi];
      if (!sc) return INF;
      let base = costOf(sc.mean, sc.coverage) * (s.b - s.a);
      if (sc.mean != null && sc.mean >= 4.5 && bestRated < 4.5) base += MUST_REPLACE * (s.b - s.a);
      // winzige Bevorzugung: Referenz, dann Nutzerwahl (bricht Gleichstände deterministisch)
      const prefIdx = opts.preferred?.indexOf(v.id) ?? -1;
      const bias = (v.id === ref.id ? -1e-6 : 0) + (prefIdx >= 0 ? -1e-5 * (10 - prefIdx) : 0);
      return base + bias;
    });
  });
  // Viterbi
  const D: number[][] = segs.map(() => new Array(V).fill(INF));
  const B: number[][] = segs.map(() => new Array(V).fill(-1));
  for (let v = 0; v < V; v++) D[0][v] = cost[0][v];
  for (let i = 1; i < segs.length; i++) {
    for (let v = 0; v < V; v++) {
      if (cost[i][v] >= INF) continue;
      let best = INF, bp = -1;
      for (let u = 0; u < V; u++) {
        if (D[i - 1][u] >= INF) continue;
        const c = D[i - 1][u] + (u === v ? 0 : opts.switchPenalty);
        if (c < best) { best = c; bp = u; }
      }
      if (bp < 0) { best = 0; bp = v; } // kein Vorgänger verfügbar (Lücke) – trotzdem fortfahren
      D[i][v] = best + cost[i][v];
      B[i][v] = bp;
    }
  }
  let last = 0;
  for (let v = 1; v < V; v++) if (D[segs.length - 1][v] < D[segs.length - 1][last]) last = v;
  const choice = new Array(segs.length).fill(0);
  choice[segs.length - 1] = last;
  for (let i = segs.length - 1; i > 0; i--) choice[i - 1] = Math.max(0, B[i][choice[i]]);
  // Segmente fehlerhaft gewählt (nicht verfügbar) -> korrigieren
  for (let i = 0; i < segs.length; i++) {
    if (cost[i][choice[i]] >= INF) {
      let bv = 0;
      for (let v = 1; v < V; v++) if (cost[i][v] < cost[i][bv]) bv = v;
      choice[i] = bv;
    }
  }

  // Läufe zusammenfassen
  type Run = { v: number; a: number; b: number };
  let runs: Run[] = [];
  for (let i = 0; i < segs.length; i++) {
    const lastRun = runs[runs.length - 1];
    if (lastRun && lastRun.v === choice[i]) lastRun.b = segs[i].b;
    else runs.push({ v: choice[i], a: segs[i].a, b: segs[i].b });
  }
  // zu kurze Clips dem besseren Nachbarn zuschlagen (falls dieser dort verfügbar ist)
  let changed = true;
  while (changed && runs.length > 1) {
    changed = false;
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      if (r.b - r.a >= opts.minClipSec) continue;
      const cands = [runs[i - 1], runs[i + 1]].filter((x): x is Run => !!x && isAvailable(versions[x.v], r.a, r.b));
      if (!cands.length) continue;
      const scoreOf = (x: Run) => { const sc = versionScore(versions[x.v], r.a, r.b); return costOf(sc.mean, sc.coverage); };
      const own = scoreOf(r);
      // nur zusammenlegen, wenn die Bewertung dadurch nicht schlechter wird
      const worstOf = (x: Run) => versionScore(versions[x.v], r.a, r.b).worst ?? 0;
      const ownWorst = worstOf(r);
      // nur zusammenlegen, wenn dadurch keine Note-5/6-Stelle hinzukommt und die Bewertung nicht schlechter wird;
      // Splitter unter 0,1 s (unhörbar im Crossfade) werden immer zusammengelegt
      const ok = r.b - r.a < 0.1 ? cands : cands.filter((x) => (worstOf(x) < 5 || ownWorst >= 5) && (scoreOf(x) <= own + 1 || (r.b - r.a < 0.25 && scoreOf(x) < GRADE_COST[5])));
      if (!ok.length) continue;
      const target = ok.sort((p, q) => scoreOf(p) - scoreOf(q))[0];
      if (target === runs[i - 1]) target.b = r.b; else target.a = r.a;
      runs.splice(i, 1);
      // gleiche Nachbarn verschmelzen
      runs = runs.reduce<Run[]>((acc, x) => {
        const p = acc[acc.length - 1];
        if (p && p.v === x.v) p.b = x.b; else acc.push({ ...x });
        return acc;
      }, []);
      changed = true;
      break;
    }
  }

  // Mikro-Reste am Songanfang/-ende entfernen, wenn die Nachbarversion dort regulär beginnt/endet
  // (z. B. 0,1 s Ausklang einer anderen Version nach dem gewählten Outro)
  while (runs.length > 1) {
    const lastR = runs[runs.length - 1], prev = runs[runs.length - 2];
    const pv = versions[prev.v];
    if (lastR.b - lastR.a < 0.25 && refToLocal(pv, prev.b) >= pv.duration - 0.05) runs.pop(); else break;
  }
  while (runs.length > 1) {
    const first = runs[0], next = runs[1];
    if (first.b - first.a < 0.25 && refToLocal(versions[next.v], next.a) <= 0.05) runs.shift(); else break;
  }

  // Schnittpunkte auf Beats der Referenz einrasten (max. ±0.3 s), ohne bewertete Grenzen stark zu verletzen
  const beats = ref.analysis?.beats ?? [];
  if (opts.snapToBeats && beats.length > 4) {
    for (let i = 1; i < runs.length; i++) {
      const t = runs[i].a;
      let best = t, bd = 0.3;
      for (const bt of beats) { const d = Math.abs(bt - t); if (d < bd) { bd = d; best = bt; } }
      const lo = runs[i - 1].a + 0.25, hi = runs[i].b - 0.25;
      // Einrasten darf keine Note-5/6-Stelle in den Song ziehen
      const ext = best > t ? { v: versions[runs[i - 1].v], a: t, b: best } : { v: versions[runs[i].v], a: best, b: t };
      const extWorst = versionScore(ext.v, ext.a, ext.b).worst;
      const safe = extWorst == null || extWorst < 5;
      if (safe && best > lo && best < hi && isAvailable(versions[runs[i - 1].v], runs[i - 1].a, best) && isAvailable(versions[runs[i].v], best, runs[i].b)) {
        runs[i - 1].b = best;
        runs[i].a = best;
      }
    }
  }

  // Letzte Absicherung: Note-5/6-Stellen, für die eine besser bewertete Version verfügbar ist, immer ersetzen
  // (auch sehr kurze Reste, die durch Mindestlängen/Zusammenlegen entstehen können)
  for (let pass = 0; pass < 2; pass++) {
    const next: Run[] = [];
    for (const r of runs) {
      const v = versions[r.v];
      const cuts: { a: number; b: number; alt: number }[] = [];
      for (const rt of v.ratings) {
        if (rt.grade < 5) continue;
        const ra = Math.max(r.a, localToRef(v, rt.start)), rb = Math.min(r.b, localToRef(v, rt.end));
        if (rb - ra < 0.005) continue;
        let alt = -1, altMean = 4.5;
        versions.forEach((o, oi) => {
          if (oi === r.v || !isAvailable(o, ra, rb)) return;
          const os = versionScore(o, ra, rb);
          if (os.mean != null && os.coverage > 0.3 && os.mean < altMean) { altMean = os.mean; alt = oi; }
        });
        if (alt >= 0) cuts.push({ a: ra, b: rb, alt });
      }
      if (!cuts.length) { next.push(r); continue; }
      cuts.sort((x, y) => x.a - y.a);
      let t = r.a;
      for (const c of cuts) {
        if (c.a > t + 1e-6) next.push({ v: r.v, a: t, b: c.a });
        next.push({ v: c.alt, a: Math.max(t, c.a), b: c.b });
        t = c.b;
      }
      if (r.b > t + 1e-6) next.push({ v: r.v, a: t, b: r.b });
    }
    runs = next.reduce<Run[]>((acc, x) => {
      const p = acc[acc.length - 1];
      if (p && p.v === x.v && Math.abs(p.b - x.a) < 1e-6) p.b = x.b; else if (x.b - x.a > 1e-6) acc.push({ ...x });
      return acc;
    }, []);
  }

  // Lautheitsausgleich
  const refLoud = ref.analysis?.loudnessDb;
  let ties = 0, noAlternative = 0, unrated = 0, badKept = 0;
  const clips: FinalClip[] = runs.map((r, idx) => {
    const v = versions[r.v];
    const sc = versionScore(v, r.a, r.b);
    const flags: FinalClip['flags'] = {};
    // Gleichstand: andere Versionen mit exakt gleicher (bester) Bewertung über den ganzen Clip
    if (sc.mean != null && sc.coverage > 0.5) {
      // Vergleich auf dem Bereich, in dem beide Versionen Material haben (mind. 50 % des Clips)
      const tied = versions.filter((o) => {
        if (o.id === v.id) return false;
        const [oa, ob] = availableRange(o);
        const a = Math.max(r.a, oa), b = Math.min(r.b, ob);
        if (b - a < 0.5 * (r.b - r.a)) return false;
        const os = versionScore(o, a, b), vs = versionScore(v, a, b);
        return os.mean != null && vs.mean != null && os.coverage > 0.5 && vs.coverage > 0.5 && Math.abs(os.mean - vs.mean) < 0.05;
      });
      if (tied.length) { flags.tie = [v.id, ...tied.map((t) => t.id)]; flags.tieResolved = !!opts.preferred?.includes(v.id); if (!flags.tieResolved) ties++; }
    }
    Object.assign(flags, badFlags(v, r.a, r.b, versions));
    if (flags.noAlternative) noAlternative++;
    if (flags.badKept) badKept++;
    if (sc.coverage < 0.5) { flags.unrated = true; unrated++; }
    const gainDb = opts.autoGain && refLoud != null && v.analysis ? clamp(refLoud - v.analysis.loudnessDb, -9, 9) : 0;
    return {
      id: uid('c'),
      versionId: v.id,
      refStart: r.a,
      refEnd: r.b,
      srcStart: clamp(refToLocal(v, r.a), 0, v.duration),
      srcEnd: clamp(refToLocal(v, r.b), 0, v.duration),
      crossfade: idx === 0 ? 0 : opts.crossfadeSec,
      gainDb: Math.round(gainDb * 10) / 10,
      score: sc.mean,
      flags,
    };
  });
  return { clips, ties, noAlternative, unrated, badKept };
}

/** Note-5/6-Stellen eines Clipbereichs: ohne bessere Alternative -> noAlternative, sonst badKept */
export function badFlags(v: Version, a: number, b: number, versions: Version[]): { noAlternative: boolean; badKept: boolean } {
  let noAlternative = false, badKept = false;
  for (const rt of v.ratings) {
    if (rt.grade < 5) continue;
    const la = Math.max(rt.start, refToLocal(v, a)), lb = Math.min(rt.end, refToLocal(v, b));
    if (lb - la < 0.02) continue;
    const ra = localToRef(v, la), rb = localToRef(v, lb);
    const better = versions.some((o) => {
      if (o.id === v.id || !isAvailable(o, ra, rb)) return false;
      const os = versionScore(o, ra, rb);
      // gleiche Regel wie bei der Auswahl: Alternative zählt, wenn sie dort besser als Note 5 bewertet ist
      return os.mean != null && os.coverage > 0.3 && os.mean < 4.5;
    });
    if (better) badKept = true; else noAlternative = true;
  }
  return { noAlternative, badKept };
}

/** Aktualisiert Note und Markierungen aller Clips nach manueller Bearbeitung */
export function refreshFlags(clips: FinalClip[], versions: Version[]): FinalClip[] {
  return clips.map((c) => {
    const v = versions.find((x) => x.id === c.versionId);
    if (!v) return c;
    const sc = versionScore(v, c.refStart, c.refEnd);
    return { ...c, score: sc.mean, flags: { ...c.flags, ...badFlags(v, c.refStart, c.refEnd, versions), unrated: sc.coverage < 0.5 } };
  });
}

/** Ersetzt die Quelle eines Clips durch eine andere Version (gleicher Referenzbereich). */
export function retargetClip(clip: FinalClip, v: Version, refLoudDb: number | undefined, autoGain: boolean): FinalClip {
  // Referenzbereich auf das in der neuen Version vorhandene Material begrenzen
  const [va, vb] = availableRange(v);
  const refStart = Math.max(clip.refStart, va), refEnd = Math.min(clip.refEnd, vb);
  if (refEnd - refStart < 0.05) return clip;
  clip = { ...clip, refStart, refEnd };
  const sc = versionScore(v, clip.refStart, clip.refEnd);
  return {
    ...clip,
    versionId: v.id,
    srcStart: clamp(refToLocal(v, clip.refStart), 0, v.duration),
    srcEnd: clamp(refToLocal(v, clip.refEnd), 0, v.duration),
    score: sc.mean,
    gainDb: autoGain && refLoudDb != null && v.analysis ? Math.round(clamp(refLoudDb - v.analysis.loudnessDb, -9, 9) * 10) / 10 : clip.gainDb,
    flags: { ...clip.flags, tieResolved: clip.flags.tie ? true : clip.flags.tieResolved, unrated: sc.coverage < 0.5 },
  };
}

/** Verschiebt den Schnittpunkt zwischen Clip i-1 und i auf die Referenzzeit t. */
export function moveCut(clips: FinalClip[], i: number, t: number, versions: Version[]): FinalClip[] {
  if (i <= 0 || i >= clips.length) return clips;
  const a = clips[i - 1], b = clips[i];
  const va = versions.find((v) => v.id === a.versionId), vb = versions.find((v) => v.id === b.versionId);
  if (!va || !vb) return clips;
  // nur dorthin, wo beide Versionen Audio haben
  const lo = Math.max(a.refStart + 0.25, localToRef(vb, 0));
  const hi = Math.min(b.refEnd - 0.25, localToRef(va, va.duration));
  if (hi < lo) return clips;
  const tt = clamp(t, lo, hi);
  const out = clips.slice();
  out[i - 1] = { ...a, refEnd: tt, srcEnd: clamp(refToLocal(va, tt), 0, va.duration), score: versionScore(va, a.refStart, tt).mean };
  out[i] = { ...b, refStart: tt, srcStart: clamp(refToLocal(vb, tt), 0, vb.duration), score: versionScore(vb, tt, b.refEnd).mean };
  return out;
}

/** Teilt einen Clip an einer Referenzzeit. */
export function splitClip(clips: FinalClip[], id: string, t: number, versions: Version[]): FinalClip[] {
  const i = clips.findIndex((c) => c.id === id);
  if (i < 0) return clips;
  const c = clips[i];
  if (t <= c.refStart + 0.05 || t >= c.refEnd - 0.05) return clips;
  const v = versions.find((x) => x.id === c.versionId);
  if (!v) return clips;
  const local = clamp(refToLocal(v, t), 0, v.duration);
  const first: FinalClip = { ...c, refEnd: t, srcEnd: local, score: versionScore(v, c.refStart, t).mean };
  const second: FinalClip = { ...c, id: uid('c'), refStart: t, srcStart: local, crossfade: 0, score: versionScore(v, t, c.refEnd).mean };
  const out = clips.slice();
  out.splice(i, 1, first, second);
  return out;
}

/** Fügt Clip i mit dem nächsten zusammen (nur gleiche Version). */
export function mergeWithNext(clips: FinalClip[], id: string, versions: Version[]): FinalClip[] {
  const i = clips.findIndex((c) => c.id === id);
  if (i < 0 || i >= clips.length - 1) return clips;
  const a = clips[i], b = clips[i + 1];
  if (a.versionId !== b.versionId) return clips;
  const v = versions.find((x) => x.id === a.versionId)!;
  const merged: FinalClip = { ...a, refEnd: b.refEnd, srcEnd: b.srcEnd, score: versionScore(v, a.refStart, b.refEnd).mean, flags: { ...a.flags, noAlternative: a.flags.noAlternative || b.flags.noAlternative } };
  const out = clips.slice();
  out.splice(i, 2, merged);
  return out;
}

export interface TransitionWarning {
  index: number; // Übergang vor Clip index
  severity: 'warn' | 'info';
  message: string;
}

/** Prüft Übergänge auf Tempo-, Tonart-, Sync- und Pegelprobleme. levelJump(i) liefert den gemessenen Pegelsprung in dB. */
export function analyzeTransitions(clips: FinalClip[], versions: Version[], levelJump?: (i: number) => number): TransitionWarning[] {
  const out: TransitionWarning[] = [];
  const byId = new Map(versions.map((v) => [v.id, v]));
  for (let i = 1; i < clips.length; i++) {
    const a = byId.get(clips[i - 1].versionId), b = byId.get(clips[i].versionId);
    if (!a || !b) continue;
    if (a.id !== b.id) {
      if (a.analysis && b.analysis) {
        const ta = a.analysis.tempo, tb = b.analysis.tempo;
        const ratio = Math.max(ta, tb) / Math.min(ta, tb);
        const r2 = Math.abs(ratio - 2) < 0.06 ? ratio / 2 : ratio; // Halb/Doppel-Tempo-Erkennung
        const diff = (r2 - 1) * 100;
        if (diff > 3) out.push({ index: i, severity: 'warn', message: `Tempo-Unterschied ${diff.toFixed(1)} % (${ta.toFixed(0)} → ${tb.toFixed(0)} BPM)` });
        else if (diff > 1.2) out.push({ index: i, severity: 'info', message: `Leichter Tempo-Unterschied ${diff.toFixed(1)} %` });
        const kc = keysCompatible(a.analysis.keyIndex, b.analysis.keyIndex);
        const conf = Math.min(a.analysis.keyConfidence, b.analysis.keyConfidence);
        if (kc === 'different' && conf > 0.15) out.push({ index: i, severity: 'warn', message: `Tonart unterschiedlich (${keyName(a.analysis.keyIndex)} → ${keyName(b.analysis.keyIndex)})` });
      }
      const conf = Math.min(a.alignment.confidence, b.alignment.confidence);
      if (conf < 0.45) out.push({ index: i, severity: 'warn', message: `Synchronisierung unsicher (${Math.round(conf * 100)} %) – Schnittpunkt prüfen` });
    }
    if (levelJump) {
      const j = levelJump(i);
      if (Math.abs(j) > 4) out.push({ index: i, severity: 'warn', message: `Lautstärkesprung ${j > 0 ? '+' : ''}${j.toFixed(1)} dB` });
    }
  }
  return out;
}

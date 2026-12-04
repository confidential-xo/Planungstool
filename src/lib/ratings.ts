import type { Grade, Rating } from '../types';
import { uid } from './util';

const EPS = 1e-6;

/** Trägt eine Bewertung [start,end) ein; überlappende Bewertungen werden gekürzt/geteilt/entfernt. */
export function paintRating(ratings: Rating[], start: number, end: number, grade: Grade, id = uid('r')): Rating[] {
  if (end - start < EPS) return ratings.slice();
  const out: Rating[] = [];
  for (const r of ratings) {
    if (r.end <= start + EPS || r.start >= end - EPS) { out.push(r); continue; }
    if (r.start < start - EPS) out.push({ ...r, end: start });
    if (r.end > end + EPS) out.push({ ...r, id: r.start < start - EPS ? uid('r') : r.id, start: end });
  }
  out.push({ id, start, end, grade });
  return normalize(out);
}

export function eraseRange(ratings: Rating[], start: number, end: number): Rating[] {
  const out: Rating[] = [];
  for (const r of ratings) {
    if (r.end <= start + EPS || r.start >= end - EPS) { out.push(r); continue; }
    if (r.start < start - EPS) out.push({ ...r, end: start });
    if (r.end > end + EPS) out.push({ ...r, id: uid('r'), start: end });
  }
  return normalize(out);
}

export function normalize(ratings: Rating[]): Rating[] {
  return ratings.filter((r) => r.end - r.start > EPS).sort((a, b) => a.start - b.start);
}

export function splitRating(ratings: Rating[], id: string, at: number): Rating[] {
  const out: Rating[] = [];
  for (const r of ratings) {
    if (r.id === id && at > r.start + EPS && at < r.end - EPS) {
      out.push({ ...r, end: at }, { ...r, id: uid('r'), start: at });
    } else out.push(r);
  }
  return normalize(out);
}

/** Verschiebt/ändert eine Bewertung; andere Bewertungen werden im neuen Bereich überschrieben. */
export function updateRating(ratings: Rating[], id: string, patch: Partial<Pick<Rating, 'start' | 'end' | 'grade'>>, maxEnd = Infinity): Rating[] {
  const r = ratings.find((x) => x.id === id);
  if (!r) return ratings;
  let start = Math.max(0, patch.start ?? r.start);
  let end = Math.min(maxEnd, patch.end ?? r.end);
  if (end < start) [start, end] = [end, start];
  const others = ratings.filter((x) => x.id !== id);
  return paintRating(others, start, end, patch.grade ?? r.grade, id);
}

export function ratingAt(ratings: Rating[], t: number): Rating | undefined {
  return ratings.find((r) => t >= r.start - EPS && t < r.end - EPS);
}

export interface RangeScore {
  /** zeitgewichteter Mittelwert der Noten im Bereich (null = komplett unbewertet) */
  mean: number | null;
  /** Anteil des Bereichs, der bewertet ist (0..1) */
  coverage: number;
  /** schlechteste Note im Bereich */
  worst: number | null;
  /** Sekunden je Note */
  perGrade: Record<number, number>;
}

export function scoreRange(ratings: Rating[], start: number, end: number): RangeScore {
  const len = Math.max(end - start, EPS);
  let sum = 0, covered = 0, worst: number | null = null;
  const perGrade: Record<number, number> = {};
  for (const r of ratings) {
    const a = Math.max(r.start, start), b = Math.min(r.end, end);
    if (b - a <= EPS) continue;
    const d = b - a;
    sum += d * r.grade;
    covered += d;
    perGrade[r.grade] = (perGrade[r.grade] ?? 0) + d;
    worst = worst == null ? r.grade : Math.max(worst, r.grade);
  }
  return { mean: covered > EPS ? sum / covered : null, coverage: Math.min(1, covered / len), worst, perGrade };
}

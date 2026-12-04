import type { Features } from './dsp';
import { mean, std } from './dsp';

/** Normalisierte Onset-Kurve (lokaler Mittelwert entfernt, halbwellengleichgerichtet). */
export function normalizedOnset(f: Features): Float32Array {
  const o = f.onset;
  const n = o.length;
  const out = new Float32Array(n);
  const w = 16;
  let acc = 0;
  const pre: number[] = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) { acc += o[i]; pre[i + 1] = acc; }
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1);
    const m = (pre[b] - pre[a]) / (b - a);
    out[i] = Math.max(0, o[i] - m);
  }
  const s = std(out) || 1;
  for (let i = 0; i < n; i++) out[i] /= s;
  return out;
}

export interface TempoResult {
  bpm: number;
  confidence: number;
  periodFrames: number;
}

export function estimateTempo(f: Features, onsetN = normalizedOnset(f)): TempoResult {
  const fd = f.frameDur;
  const minLag = Math.max(2, Math.floor(60 / 200 / fd));
  const maxLag = Math.ceil(60 / 55 / fd);
  const n = onsetN.length;
  const ac = new Float64Array(maxLag + 2);
  for (let lag = 0; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += onsetN[i] * onsetN[i + lag];
    ac[lag] = s / Math.max(1, n - lag);
  }
  let best = -Infinity, bestLag = minLag;
  const scores = new Float64Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 / (lag * fd);
    // log-normal Prior um 115 BPM
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 115) / 0.9, 2));
    // Harmonische Verstärkung (doppelte Periode)
    const harm = lag * 2 <= maxLag + 1 ? 0.5 * ac[lag * 2] : 0;
    const sc = (ac[lag] + harm) * prior;
    scores[lag] = sc;
    if (sc > best) { best = sc; bestLag = lag; }
  }
  // parabolische Interpolation
  let lag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const a = scores[bestLag - 1], b = scores[bestLag], c = scores[bestLag + 1];
    const d = a - 2 * b + c;
    if (d < 0) lag = bestLag + (0.5 * (a - c)) / d;
  }
  const vals = Array.from(scores.slice(minLag, maxLag + 1));
  const m = mean(vals), s = std(vals) || 1;
  const confidence = Math.max(0, Math.min(1, (best - m) / s / 6));
  return { bpm: 60 / (lag * fd), confidence, periodFrames: lag };
}

/** Beat-Tracking per dynamischer Programmierung (Ellis 2007). Liefert Beat-Zeiten in Sekunden. */
export function trackBeats(f: Features, tempo: TempoResult, onsetN = normalizedOnset(f)): number[] {
  const n = onsetN.length;
  const p = tempo.periodFrames;
  if (n < p * 4) return [];
  const alpha = 100;
  const score = new Float64Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let best = 0, bi = -1;
    const lo = Math.max(0, Math.round(t - 2 * p)), hi = Math.round(t - p / 2);
    for (let tau = lo; tau <= hi; tau++) {
      const r = Math.log((t - tau) / p);
      const sc = score[tau] - alpha * r * r;
      if (bi < 0 || sc > best) { best = sc; bi = tau; }
    }
    score[t] = onsetN[t] + (bi >= 0 ? Math.max(0, best) : 0);
    back[t] = bi >= 0 && best > 0 ? bi : -1;
  }
  // Ende: bestes Ergebnis im letzten Takt
  let t = n - 1, bestEnd = -Infinity;
  for (let i = Math.max(0, n - Math.round(p)); i < n; i++) if (score[i] > bestEnd) { bestEnd = score[i]; t = i; }
  const beats: number[] = [];
  while (t >= 0) {
    beats.push(t * f.frameDur + (f.hop / f.sr) * 0.5);
    t = back[t];
  }
  beats.reverse();
  return beats;
}

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export const PITCH_NAMES = ['C', 'Cis', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'As', 'A', 'B', 'H'];

function corr(a: number[], b: number[]) {
  const ma = mean(a), mb = mean(b);
  let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < a.length; i++) {
    s += (a[i] - ma) * (b[i] - mb);
    sa += (a[i] - ma) ** 2;
    sb += (b[i] - mb) ** 2;
  }
  return s / Math.sqrt(sa * sb || 1);
}

export function keyName(index: number) {
  return index < 12 ? `${PITCH_NAMES[index]}-Dur` : `${PITCH_NAMES[index - 12]}-Moll`;
}

/** Tonartbestimmung nach Krumhansl-Schmuckler auf dem Chroma-Profil */
export function estimateKey(chroma: Float32Array, nFrames: number, from = 0, to = nFrames) {
  const prof = new Array(12).fill(0);
  for (let f = from; f < to; f++) for (let p = 0; p < 12; p++) prof[p] += chroma[f * 12 + p];
  const scores: number[] = [];
  for (let k = 0; k < 24; k++) {
    const base = k < 12 ? MAJOR : MINOR;
    const root = k % 12;
    const rotated = prof.map((_, i) => prof[(i + root) % 12]);
    scores.push(corr(rotated, base));
  }
  let best = 0;
  for (let k = 1; k < 24; k++) if (scores[k] > scores[best]) best = k;
  const sorted = [...scores].sort((a, b) => b - a);
  const confidence = Math.max(0, Math.min(1, (sorted[0] - sorted[1]) * 5 + Math.max(0, sorted[0]) * 0.3));
  return { index: best, name: keyName(best), confidence };
}

/** true, wenn zwei Tonarten identisch oder parallel (z.B. C-Dur / A-Moll) sind */
export function keysCompatible(a: number, b: number): 'same' | 'relative' | 'different' {
  if (a === b) return 'same';
  const maj = (k: number) => (k < 12 ? k : (k - 12 + 3) % 12);
  if (maj(a) === maj(b)) return 'relative';
  return 'different';
}

import type { Features } from './dsp';
import type { TimeMap } from '../types';

export interface SyncFeatures {
  step: number; // Sekunden pro Frame
  n: number;
  dim: number;
  X: Float32Array; // L2-normalisiert
  energy: Float32Array;
}

/** Robuste, geglättete Chroma(+Timbre)-Features für die Ausrichtung. */
export function syncFeatures(f: Features, maxFrames = 2600): SyncFeatures {
  let factor = 4; // ~0.093 s
  while (f.nFrames / factor > maxFrames) factor++;
  const n = Math.max(1, Math.floor(f.nFrames / factor));
  const dim = 12 + 6;
  const raw = new Float32Array(n * dim);
  const energy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < factor; k++) {
      const fr = i * factor + k;
      for (let p = 0; p < 12; p++) raw[i * dim + p] += f.chroma[fr * 12 + p] * f.rms[fr];
      for (let c = 0; c < 6; c++) raw[i * dim + 12 + c] += f.mfcc[fr * 12 + c] / factor;
      energy[i] += f.rms[fr] / factor;
    }
  }
  // Timbre z-normalisieren (Mastering-Unterschiede neutralisieren)
  for (let d = 12; d < dim; d++) {
    let m = 0, s = 0;
    for (let i = 0; i < n; i++) m += raw[i * dim + d];
    m /= n;
    for (let i = 0; i < n; i++) s += (raw[i * dim + d] - m) ** 2;
    s = Math.sqrt(s / n) || 1;
    for (let i = 0; i < n; i++) raw[i * dim + d] = ((raw[i * dim + d] - m) / s) * 0.12;
  }
  // zeitliche Glättung (~0.5 s)
  const X = new Float32Array(n * dim);
  const w = 3;
  for (let i = 0; i < n; i++) {
    for (let k = -w; k <= w; k++) {
      const j = Math.min(n - 1, Math.max(0, i + k));
      const g = 1 - Math.abs(k) / (w + 1);
      for (let d = 0; d < dim; d++) X[i * dim + d] += raw[j * dim + d] * g;
    }
    let norm = 0;
    for (let d = 0; d < 12; d++) norm += X[i * dim + d] ** 2;
    norm = Math.sqrt(norm) || 1;
    for (let d = 0; d < 12; d++) X[i * dim + d] /= norm;
    // Gesamtnorm
    let tn = 0;
    for (let d = 0; d < dim; d++) tn += X[i * dim + d] ** 2;
    tn = Math.sqrt(tn) || 1;
    for (let d = 0; d < dim; d++) X[i * dim + d] /= tn;
  }
  return { step: f.frameDur * factor, n, dim, X, energy };
}

export interface SyncResult {
  map: TimeMap;
  offset: number; // median(ref - local)
  rate: number;
  confidence: number;
  note?: string;
}

/**
 * Dynamic Time Warping mit offenem Anfang/Ende.
 * ref = Referenzversion, other = auszurichtende Version.
 * Liefert Ankerpunkte [refZeit, lokaleZeit].
 */
export function alignDTW(ref: SyncFeatures, other: SyncFeatures): SyncResult {
  // gleiche Schrittweite erzwingen
  const N = ref.n, M = other.n, dim = ref.dim;
  const step = ref.step;
  const otherStep = other.step;
  const C = new Float32Array(N * M);
  let sumAll = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      let s = 0;
      for (let d = 0; d < dim; d++) s += ref.X[i * dim + d] * other.X[j * dim + d];
      const c = 1 - s;
      C[i * M + j] = c;
      sumAll += c;
    }
  }
  const meanAll = sumAll / (N * M);
  const skip = meanAll * 0.6; // Kosten pro übersprungenem Frame am Anfang/Ende
  const pen = 0.3 * meanAll; // Strafe für nicht-diagonale Schritte
  const D = new Float32Array(N * M);
  const P = new Uint8Array(N * M); // 0 diag, 1 up (i-1), 2 left (j-1), 3 start
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < M; j++) {
      const c = C[i * M + j];
      if (i === 0 || j === 0) {
        // freier Start (mit Überspring-Kosten)
        let best = skip * (i + j);
        let bp = 3;
        if (i > 0) { const v = D[(i - 1) * M + j] + c + pen; if (v < best + c) { best = v - c; bp = 1; } }
        if (j > 0) { const v = D[i * M + j - 1] + c + pen; if (v < best + c) { best = v - c; bp = 2; } }
        D[i * M + j] = best + c;
        P[i * M + j] = bp;
        continue;
      }
      const dg = D[(i - 1) * M + j - 1] + c;
      const up = D[(i - 1) * M + j] + c + pen;
      const lf = D[i * M + j - 1] + c + pen;
      if (dg <= up && dg <= lf) { D[i * M + j] = dg; P[i * M + j] = 0; }
      else if (up <= lf) { D[i * M + j] = up; P[i * M + j] = 1; }
      else { D[i * M + j] = lf; P[i * M + j] = 2; }
    }
  }
  // offenes Ende
  let bi = N - 1, bj = M - 1, best = Infinity;
  for (let j = 0; j < M; j++) { const v = D[(N - 1) * M + j] + skip * (M - 1 - j); if (v < best) { best = v; bi = N - 1; bj = j; } }
  for (let i = 0; i < N; i++) { const v = D[i * M + M - 1] + skip * (N - 1 - i); if (v < best) { best = v; bi = i; bj = M - 1; } }
  // Backtracking
  const path: [number, number][] = [];
  let i = bi, j = bj;
  for (;;) {
    path.push([i, j]);
    const p = P[i * M + j];
    if (p === 3) break;
    if (p === 0) { i--; j--; } else if (p === 1) i--; else j--;
    if (i < 0 || j < 0) break;
  }
  path.reverse();
  // Pfadkosten -> Konfidenz
  let pc = 0;
  for (const [a, b] of path) pc += C[a * M + b];
  pc /= path.length || 1;
  const ratio = pc / (meanAll || 1);
  let confidence = Math.max(0, Math.min(1, (1 - ratio) * 1.35));
  // Anker ausdünnen: Mittelwert der lokalen Positionen je ~1 s Referenzzeit
  const anchors: TimeMap = [];
  const bucket = Math.max(1, Math.round(1 / step));
  for (let k = 0; k < path.length; ) {
    const r0 = path[k][0];
    let sumR = 0, sumL = 0, cnt = 0;
    while (k < path.length && path[k][0] < r0 + bucket) { sumR += path[k][0]; sumL += path[k][1]; cnt++; k++; }
    anchors.push([(sumR / cnt) * step + step / 2, (sumL / cnt) * otherStep + otherStep / 2]);
  }
  // Monotonie sicherstellen & glätten
  const map: TimeMap = [];
  for (const a of anchors) {
    const last = map[map.length - 1];
    if (last && (a[0] <= last[0] + 1e-3 || a[1] <= last[1] + 1e-3)) continue;
    map.push(a);
  }
  // Median-Filter auf den Versatz (entfernt kurze Fehlzuordnungen)
  if (map.length > 5) {
    const offs0 = map.map(([r, l]) => r - l);
    const W = 4;
    for (let k = 0; k < map.length; k++) {
      const win = offs0.slice(Math.max(0, k - W), k + W + 1).sort((a, b) => a - b);
      map[k] = [map[k][0], map[k][0] - win[Math.floor(win.length / 2)]];
    }
    for (let k = map.length - 1; k > 0; k--) if (map[k][1] <= map[k - 1][1]) map.splice(k, 1);
  }
  // Rate (lineare Regression) & Offset
  let mr = 0, ml = 0;
  for (const [r, l] of map) { mr += r; ml += l; }
  mr /= map.length || 1; ml /= map.length || 1;
  let sxy = 0, sxx = 0;
  for (const [r, l] of map) { sxy += (r - mr) * (l - ml); sxx += (r - mr) ** 2; }
  const rate = sxx > 0 ? sxy / sxx : 1;
  const offs = map.map(([r, l]) => r - l).sort((a, b) => a - b);
  const offset = offs.length ? offs[Math.floor(offs.length / 2)] : 0;
  let note: string | undefined;
  const coverage = map.length >= 2 ? (map[map.length - 1][0] - map[0][0]) / (N * step) : 0;
  if (coverage < 0.5) { confidence *= 0.5; note = 'Nur ein kleiner Teil der Versionen passt zusammen.'; }
  if (rate < 0.85 || rate > 1.18) { confidence *= 0.6; note = `Stark abweichendes Tempo (${((rate - 1) * -100).toFixed(1)} %).`; }
  if (confidence < 0.45 && !note) note = 'Ausrichtung unsicher – bitte manuell prüfen.';
  return { map, offset, rate, confidence, note };
}

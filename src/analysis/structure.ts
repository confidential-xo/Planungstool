import type { Features } from './dsp';
import { mean, std } from './dsp';
import type { SectionKind } from '../types';

export interface DetectedSection {
  kind: SectionKind;
  label: string;
  start: number;
  end: number;
  confidence: number;
  cluster: number;
}

/** Fasst Frame-Features zu Analyseeinheiten (Beats oder feste Raster) zusammen. */
function unitFeatures(f: Features, bounds: number[], chromaWeight = 1) {
  // bounds in Sekunden, aufsteigend; liefert Matrix units x dim (z-normalisiert, L2-normalisiert)
  const nU = bounds.length - 1;
  const dimC = 12, dimM = 12;
  const dim = dimC + dimM;
  const X = new Float64Array(nU * dim);
  const energy = new Float64Array(nU);
  for (let u = 0; u < nU; u++) {
    const a = Math.floor(bounds[u] / f.frameDur);
    const b = Math.max(a + 1, Math.floor(bounds[u + 1] / f.frameDur));
    let cnt = 0;
    for (let fr = a; fr < b && fr < f.nFrames; fr++) {
      for (let d = 0; d < dimC; d++) X[u * dim + d] += f.chroma[fr * 12 + d];
      for (let d = 0; d < dimM; d++) X[u * dim + dimC + d] += f.mfcc[fr * 12 + d];
      energy[u] += f.rms[fr];
      cnt++;
    }
    if (cnt) {
      for (let d = 0; d < dim; d++) X[u * dim + d] /= cnt;
      energy[u] /= cnt;
    }
  }
  // z-Normalisierung je Dimension
  for (let d = 0; d < dim; d++) {
    let m = 0;
    for (let u = 0; u < nU; u++) m += X[u * dim + d];
    m /= nU || 1;
    let s = 0;
    for (let u = 0; u < nU; u++) s += (X[u * dim + d] - m) ** 2;
    s = Math.sqrt(s / (nU || 1)) || 1;
    const w = d < dimC ? chromaWeight : 1; // Harmonie etwas stärker gewichten
    for (let u = 0; u < nU; u++) X[u * dim + d] = ((X[u * dim + d] - m) / s) * w;
  }
  for (let u = 0; u < nU; u++) {
    let n = 0;
    for (let d = 0; d < dim; d++) n += X[u * dim + d] ** 2;
    n = Math.sqrt(n) || 1;
    for (let d = 0; d < dim; d++) X[u * dim + d] /= n;
  }
  return { X, dim, nU, energy };
}

function ssm(X: Float64Array, dim: number, n: number) {
  const S = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let s = 0;
      for (let d = 0; d < dim; d++) s += X[i * dim + d] * X[j * dim + d];
      S[i * n + j] = s;
      S[j * n + i] = s;
    }
  }
  return S;
}

/** Glättet die SSM entlang der Diagonalen (betont wiederholte Sequenzen). */
function diagSmooth(S: Float32Array, n: number, L: number) {
  const out = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0, c = 0;
      for (let k = -L; k <= L; k++) {
        const a = i + k, b = j + k;
        if (a < 0 || b < 0 || a >= n || b >= n) continue;
        s += S[a * n + b];
        c++;
      }
      out[i * n + j] = s / c;
    }
  }
  return out;
}

/** Foote-Novelty mit gaußgewichtetem Schachbrett-Kernel */
function novelty(S: Float32Array, n: number, K: number) {
  const nov = new Float64Array(n);
  const sigma = K / 2;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let a = -K; a < K; a++) {
      for (let b = -K; b < K; b++) {
        const x = i + a, y = i + b;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const sign = (a < 0) === (b < 0) ? 1 : -1;
        const g = Math.exp(-((a + 0.5) ** 2 + (b + 0.5) ** 2) / (2 * sigma * sigma));
        s += sign * g * S[x * n + y];
      }
    }
    nov[i] = Math.max(0, s);
  }
  return nov;
}

function smooth(x: Float64Array, sigma: number) {
  const out = new Float64Array(x.length);
  const R = Math.ceil(sigma * 2.5);
  for (let i = 0; i < x.length; i++) {
    let s = 0, w = 0;
    for (let k = -R; k <= R; k++) {
      const j = i + k;
      if (j < 0 || j >= x.length) continue;
      const g = Math.exp(-(k * k) / (2 * sigma * sigma));
      s += g * x[j];
      w += g;
    }
    out[i] = s / w;
  }
  return out;
}

function pickPeaks(nov: Float64Array, minDist: number) {
  const n = nov.length;
  const m = mean(nov), s = std(nov);
  const thr = m + 0.35 * s;
  const cand: { i: number; v: number }[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (nov[i] < thr) continue;
    let isMax = true;
    for (let k = Math.max(0, i - minDist); k <= Math.min(n - 1, i + minDist); k++) {
      if (nov[k] > nov[i] || (nov[k] === nov[i] && k < i)) { isMax = false; break; }
    }
    if (isMax) cand.push({ i, v: nov[i] });
  }
  const maxV = Math.max(...cand.map((c) => c.v), 1e-9);
  return cand.map((c) => ({ i: c.i, strength: c.v / maxV }));
}

/** Ähnlichkeit zweier Segmente: bestes Mittel entlang Diagonalen (mit kleiner Verschiebung). */
function segSim(S: Float32Array, n: number, a0: number, a1: number, b0: number, b1: number) {
  const la = a1 - a0, lb = b1 - b0;
  const L = Math.min(la, lb);
  if (L <= 0) return 0;
  let best = -Infinity;
  const maxShift = Math.max(0, Math.max(la, lb) - L) + 2;
  for (let sh = -2; sh <= maxShift; sh++) {
    // vergleiche a0+k mit b0+k+sh bzw. umgekehrt
    for (const dir of [0, 1]) {
      let s = 0, c = 0;
      for (let k = 0; k < L; k++) {
        const i = dir === 0 ? a0 + k : a0 + k + sh;
        const j = dir === 0 ? b0 + k + sh : b0 + k;
        if (i < a0 || i >= a1 || j < b0 || j >= b1) continue;
        s += S[i * n + j];
        c++;
      }
      if (c >= L * 0.6 && s / c > best) best = s / c;
    }
  }
  return best === -Infinity ? 0 : best;
}

export interface StructureOptions {
  beats: number[];
  tempoConfidence: number;
}

export function detectStructure(f: Features, opt: StructureOptions): DetectedSection[] {
  const dur = f.duration;
  if (dur < 8) return [{ kind: 'other', label: 'Song', start: 0, end: dur, confidence: 0.2, cluster: 0 }];
  // Analyseeinheiten: Beats (falls zuverlässig) sonst 0.5-s-Raster
  let bounds: number[];
  const beats = opt.beats.filter((b) => b > 0 && b < dur);
  const beatPeriod = beats.length > 8 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0;
  if (beats.length > 16 && opt.tempoConfidence > 0.15 && beatPeriod > 0.25 && beatPeriod < 1.2) {
    bounds = [0, ...beats, dur];
  } else {
    bounds = [];
    for (let t = 0; t < dur; t += 0.5) bounds.push(t);
    bounds.push(dur);
  }
  // Einheiten nicht zu klein (zu viele) – ggf. jeden zweiten Beat
  while (bounds.length > 700) bounds = bounds.filter((_, i) => i % 2 === 0 || i === bounds.length - 1);
  const unitDur = dur / (bounds.length - 1);
  const { X, dim, nU, energy } = unitFeatures(f, bounds);
  const S0 = ssm(X, dim, nU);
  const S = diagSmooth(S0, nU, 2);
  const K = Math.max(4, Math.round(6 / unitDur)); // ~6 s Kernel-Halbbreite
  const nov = smooth(novelty(S, nU, K), Math.max(1, Math.round(0.8 / unitDur)));
  const minDist = Math.max(3, Math.round(7 / unitDur)); // Abschnitte >= ~7 s
  const peaks = pickPeaks(nov, minDist);
  // Feinjustierung: Grenze auf einen deutlichen Lautheitssprung (±2.5 s) verschieben, falls vorhanden
  const W = Math.max(2, Math.round(2 / unitDur));
  const eDb = Array.from(energy, (e) => 20 * Math.log10(e + 1e-6));
  const jump = (i: number) => {
    let a = 0, b = 0, ca = 0, cb = 0;
    for (let k = i - W; k < i; k++) if (k >= 0) { a += eDb[k]; ca++; }
    for (let k = i; k < i + W; k++) if (k < nU) { b += eDb[k]; cb++; }
    return ca && cb ? Math.abs(b / cb - a / ca) : 0;
  };
  const R = Math.round(2.5 / unitDur);
  for (const p of peaks) {
    let bi = p.i, bj = jump(p.i);
    for (let k = Math.max(1, p.i - R); k <= Math.min(nU - 2, p.i + R); k++) {
      const j = jump(k);
      if (j > bj) { bj = j; bi = k; }
    }
    if (bj >= 1.5 && bj > jump(p.i) + 0.75) p.i = bi;
  }
  const cuts = [0, ...peaks.map((p) => p.i).filter((i) => i > minDist / 2 && i < nU - minDist / 2), nU];
  const strength = new Map(peaks.map((p) => [p.i, p.strength]));
  // Segmente
  const segs = [] as { a: number; b: number; start: number; end: number; energy: number; bStrength: number }[];
  for (let k = 0; k < cuts.length - 1; k++) {
    const a = cuts[k], b = cuts[k + 1];
    if (b <= a) continue;
    let e = 0;
    for (let u = a; u < b; u++) e += energy[u];
    segs.push({ a, b, start: bounds[a], end: bounds[b], energy: e / (b - a), bStrength: strength.get(a) ?? 1 });
  }
  // Ähnlichkeitsmatrix der Segmente
  const m = segs.length;
  const sim = Array.from({ length: m }, () => new Array(m).fill(0));
  for (let i = 0; i < m; i++)
    for (let j = i + 1; j < m; j++) {
      const s = segSim(S, nU, segs[i].a, segs[i].b, segs[j].a, segs[j].b);
      sim[i][j] = sim[j][i] = s;
    }
  // Clustering: Union-Find über ähnliche Paare
  const offd: number[] = [];
  for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) offd.push(sim[i][j]);
  const thr = Math.max(0.45, offd.length ? mean(offd) + 0.6 * std(offd) : 0.5);
  const parent = segs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < m; i++)
    for (let j = i + 1; j < m; j++) {
      const ri = segs[i].b - segs[i].a, rj = segs[j].b - segs[j].a;
      const lenRatio = Math.min(ri, rj) / Math.max(ri, rj);
      if (sim[i][j] >= thr && lenRatio > 0.45) parent[find(i)] = find(j);
    }
  const clusterOf = segs.map((_, i) => find(i));
  const members = new Map<number, number[]>();
  clusterOf.forEach((c, i) => members.set(c, [...(members.get(c) ?? []), i]));
  const eMax = Math.max(...segs.map((s) => s.energy), 1e-9);
  // Hook-Cluster: wiederholt + energiereich
  let hookCluster = -1, hookScore = -Infinity;
  members.forEach((idx, c) => {
    if (idx.length < 2) return;
    const e = mean(idx.map((i) => segs[i].energy)) / eMax;
    const sc = e * 2 + Math.min(idx.length, 4) * 0.25 + (idx.some((i) => segs[i].start > dur * 0.5) ? 0.2 : 0);
    if (sc > hookScore) { hookScore = sc; hookCluster = c; }
  });
  if (hookCluster < 0 && m > 0) {
    // keine Wiederholungen: energiereichstes Segment als Hook-Vorschlag
    let bi = 0;
    segs.forEach((s, i) => { if (s.energy > segs[bi].energy) bi = i; });
    hookCluster = clusterOf[bi];
  }
  const medLen = [...segs.map((s) => s.end - s.start)].sort((a, b) => a - b)[Math.floor(m / 2)] ?? 10;
  const firstHook = segs.findIndex((_, i) => clusterOf[i] === hookCluster);
  const hookIdx = segs.map((_, i) => i).filter((i) => clusterOf[i] === hookCluster);
  const secondHook = hookIdx[1] ?? Infinity;
  const kinds: SectionKind[] = segs.map((s, i) => {
    const c = clusterOf[i];
    const reps = members.get(c)!.length;
    if (c === hookCluster) return 'hook';
    const nextIsHook = i + 1 < m && clusterOf[i + 1] === hookCluster;
    const len = s.end - s.start;
    if (i === 0 && (reps === 1 || len < 25) && s.energy / eMax < 0.85) return 'intro';
    if (i === m - 1 && reps === 1) return 'outro';
    if (i === m - 1 && s.energy / eMax < 0.5) return 'outro';
    if (nextIsHook && len < medLen * 0.75) return 'prehook';
    if (reps === 1 && i > secondHook) return 'bridge';
    if (reps === 1 && i > firstHook && firstHook >= 0 && s.start > dur * 0.5 && !nextIsHook) return 'bridge';
    return 'verse';
  });
  // Zusammenführen benachbarter Segmente mit gleichem Typ und gleichem Cluster
  const merged: { kind: SectionKind; start: number; end: number; conf: number; cluster: number }[] = [];
  segs.forEach((s, i) => {
    const conf = Math.max(0.15, Math.min(0.95, 0.35 + 0.4 * s.bStrength + (members.get(clusterOf[i])!.length > 1 ? 0.15 : 0)));
    const last = merged[merged.length - 1];
    if (last && last.kind === kinds[i] && last.cluster === clusterOf[i]) {
      last.end = s.end;
      last.conf = Math.min(last.conf, conf);
    } else merged.push({ kind: kinds[i], start: s.start, end: s.end, conf, cluster: clusterOf[i] });
  });
  if (merged.length) { merged[0].start = 0; merged[merged.length - 1].end = dur; }
  let part = 0;
  return merged.map((s) => {
    let label: string;
    switch (s.kind) {
      case 'verse': label = `Part ${++part}`; break;
      case 'hook': label = 'Hook'; break;
      case 'prehook': label = 'Pre-Hook'; break;
      case 'intro': label = 'Intro'; break;
      case 'outro': label = 'Outro'; break;
      case 'bridge': label = 'Bridge'; break;
      default: label = 'Abschnitt';
    }
    return { kind: s.kind, label, start: s.start, end: s.end, confidence: s.conf, cluster: s.cluster };
  });
}

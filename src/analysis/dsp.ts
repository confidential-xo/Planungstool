// Grundlegende DSP-Bausteine: FFT, STFT, Mel-Filter, Chroma, MFCC.

export const ANALYSIS_SR = 22050;
export const N_FFT = 2048;
export const HOP = 512; // ~23 ms

export class FFT {
  n: number;
  private rev: Uint32Array;
  private cos: Float64Array;
  private sin: Float64Array;
  constructor(n: number) {
    this.n = n;
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
  }
  /** In-place komplexe FFT */
  transform(re: Float64Array, im: Float64Array) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0; j < half; j++) {
          const k = j * step;
          const tr = re[i + j + half] * this.cos[k] - im[i + j + half] * this.sin[k];
          const ti = re[i + j + half] * this.sin[k] + im[i + j + half] * this.cos[k];
          re[i + j + half] = re[i + j] - tr;
          im[i + j + half] = im[i + j] - ti;
          re[i + j] += tr;
          im[i + j] += ti;
        }
      }
    }
  }
}

export function hann(n: number): Float64Array {
  const w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
  return w;
}

const hzToMel = (f: number) => 2595 * Math.log10(1 + f / 700);
const melToHz = (m: number) => 700 * (Math.pow(10, m / 2595) - 1);

/** Dreieckige Mel-Filterbank: [band][bin] als sparse (start, weights) */
export function melFilterbank(nBands: number, nFft: number, sr: number, fMin = 30, fMax = 8000) {
  const nBins = nFft / 2 + 1;
  const mMin = hzToMel(fMin), mMax = hzToMel(fMax);
  const pts: number[] = [];
  for (let i = 0; i < nBands + 2; i++) pts.push(melToHz(mMin + ((mMax - mMin) * i) / (nBands + 1)));
  const binHz = sr / nFft;
  const bands: { start: number; w: Float64Array }[] = [];
  for (let b = 0; b < nBands; b++) {
    const lo = pts[b], c = pts[b + 1], hi = pts[b + 2];
    const s = Math.max(0, Math.floor(lo / binHz));
    const e = Math.min(nBins - 1, Math.ceil(hi / binHz));
    const w = new Float64Array(e - s + 1);
    for (let k = s; k <= e; k++) {
      const f = k * binHz;
      w[k - s] = f < c ? Math.max(0, (f - lo) / (c - lo)) : Math.max(0, (hi - f) / (hi - c));
    }
    bands.push({ start: s, w });
  }
  return bands;
}

/** Zuordnung FFT-Bin -> Tonhöhenklasse (0=C) mit Gewicht, für 55 Hz .. 4 kHz */
export function chromaMap(nFft: number, sr: number) {
  const nBins = nFft / 2 + 1;
  const pc = new Int8Array(nBins).fill(-1);
  const binHz = sr / nFft;
  for (let k = 1; k < nBins; k++) {
    const f = k * binHz;
    if (f < 55 || f > 4200) continue;
    const midi = 69 + 12 * Math.log2(f / 440);
    pc[k] = ((Math.round(midi) % 12) + 12) % 12;
  }
  return pc;
}

/** DCT-II für MFCC */
export function dct(input: Float64Array, nOut: number): Float64Array {
  const N = input.length;
  const out = new Float64Array(nOut);
  for (let k = 0; k < nOut; k++) {
    let s = 0;
    for (let n = 0; n < N; n++) s += input[n] * Math.cos((Math.PI / N) * (n + 0.5) * k);
    out[k] = s;
  }
  return out;
}

export interface Features {
  sr: number;
  hop: number; // Samples pro Frame
  frameDur: number; // Sekunden pro Frame
  nFrames: number;
  /** Onset-Stärke pro Frame */
  onset: Float32Array;
  /** RMS pro Frame */
  rms: Float32Array;
  /** Chroma [frame*12 + pc] */
  chroma: Float32Array;
  /** MFCC 1..12 [frame*12 + c] */
  mfcc: Float32Array;
  duration: number;
}

export function computeFeatures(x: Float32Array, sr = ANALYSIS_SR): Features {
  const fft = new FFT(N_FFT);
  const win = hann(N_FFT);
  const nFrames = Math.max(1, Math.floor((x.length - N_FFT) / HOP) + 1);
  const nBins = N_FFT / 2 + 1;
  const mel = melFilterbank(40, N_FFT, sr);
  const pcMap = chromaMap(N_FFT, sr);
  const onset = new Float32Array(nFrames);
  const rms = new Float32Array(nFrames);
  const chroma = new Float32Array(nFrames * 12);
  const mfcc = new Float32Array(nFrames * 12);
  const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT);
  const mag = new Float64Array(nBins);
  let prevMel = new Float64Array(40);
  const melE = new Float64Array(40);
  for (let f = 0; f < nFrames; f++) {
    const off = f * HOP;
    let e = 0;
    for (let i = 0; i < N_FFT; i++) {
      const s = x[off + i] ?? 0;
      e += s * s;
      re[i] = s * win[i];
      im[i] = 0;
    }
    rms[f] = Math.sqrt(e / N_FFT);
    fft.transform(re, im);
    for (let k = 0; k < nBins; k++) mag[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    // Mel
    for (let b = 0; b < 40; b++) {
      const { start, w } = mel[b];
      let s = 0;
      for (let k = 0; k < w.length; k++) s += w[k] * mag[start + k];
      melE[b] = Math.log(1 + 10 * s);
    }
    let flux = 0;
    for (let b = 0; b < 40; b++) {
      const d = melE[b] - prevMel[b];
      if (d > 0) flux += d;
    }
    onset[f] = f === 0 ? 0 : flux;
    prevMel = Float64Array.from(melE);
    const cc = dct(melE, 13);
    for (let c = 1; c < 13; c++) mfcc[f * 12 + c - 1] = cc[c];
    // Chroma (Energie)
    for (let k = 1; k < nBins; k++) {
      const p = pcMap[k];
      if (p >= 0) chroma[f * 12 + p] += mag[k] * mag[k];
    }
    let mx = 0;
    for (let p = 0; p < 12; p++) {
      chroma[f * 12 + p] = Math.sqrt(chroma[f * 12 + p]);
      if (chroma[f * 12 + p] > mx) mx = chroma[f * 12 + p];
    }
    if (mx > 1e-6) for (let p = 0; p < 12; p++) chroma[f * 12 + p] /= mx;
  }
  return { sr, hop: HOP, frameDur: HOP / sr, nFrames, onset, rms, chroma, mfcc, duration: x.length / sr };
}

/** Mittelt Frames in Blöcke (dim Werte pro Frame). */
export function pool(data: Float32Array, dim: number, nFrames: number, factor: number): Float32Array {
  const n = Math.floor(nFrames / factor) || 1;
  const out = new Float32Array(n * dim);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < factor; j++) {
      const f = i * factor + j;
      if (f >= nFrames) break;
      for (let d = 0; d < dim; d++) out[i * dim + d] += data[f * dim + d] / factor;
    }
  }
  return out;
}

export function mean(a: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return a.length ? s / a.length : 0;
}

export function std(a: ArrayLike<number>, m = mean(a)): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2;
  return a.length ? Math.sqrt(s / a.length) : 0;
}

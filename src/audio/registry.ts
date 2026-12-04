// Laufzeit-Speicher für dekodierte Audiodaten (nicht Teil des serialisierten Projekts).
export interface Peaks {
  /** Samples pro Bin */
  spb: number;
  min: Float32Array;
  max: Float32Array;
}

export const buffers = new Map<string, AudioBuffer>();
export const peaks = new Map<string, Peaks>();

export function computePeaks(buf: AudioBuffer, spb = 256): Peaks {
  const n = Math.ceil(buf.length / spb);
  const min = new Float32Array(n), max = new Float32Array(n);
  const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  for (let b = 0; b < n; b++) {
    let lo = 0, hi = 0;
    const s0 = b * spb, s1 = Math.min(buf.length, s0 + spb);
    for (const ch of chs) {
      for (let s = s0; s < s1; s++) {
        const v = ch[s];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    min[b] = lo;
    max[b] = hi;
  }
  return { spb, min, max };
}

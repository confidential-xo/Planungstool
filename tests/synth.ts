// Synthetischer Testsong mit klarer Struktur (Akkorde + Drums + Melodie).
export interface SynthOpts {
  sr?: number;
  bpm?: number;
  introBars?: number;
  seed?: number;
  gain?: number;
  /** Version-spezifische Variation (z.B. andere Melodie-Oktave) */
  variant?: number;
}

const CHORDS: Record<string, number[]> = {
  C: [60, 64, 67], Am: [57, 60, 64], F: [53, 57, 60], G: [55, 59, 62], Em: [52, 55, 59], Dm: [50, 53, 57], Bb: [58, 62, 65], Eb: [51, 55, 58],
};

export const FORM: { kind: string; bars: number; chords: string[]; energy: number; hat: boolean }[] = [
  { kind: 'intro', bars: 4, chords: ['Dm', 'Bb'], energy: 0.35, hat: false },
  { kind: 'verse', bars: 8, chords: ['Am', 'F', 'C', 'G'], energy: 0.55, hat: false },
  { kind: 'hook', bars: 8, chords: ['F', 'G', 'Em', 'Am'], energy: 1.0, hat: true },
  { kind: 'verse', bars: 8, chords: ['Am', 'F', 'C', 'G'], energy: 0.55, hat: false },
  { kind: 'hook', bars: 8, chords: ['F', 'G', 'Em', 'Am'], energy: 1.0, hat: true },
  { kind: 'bridge', bars: 8, chords: ['Eb', 'Bb', 'Dm'], energy: 0.7, hat: false },
  { kind: 'hook', bars: 8, chords: ['F', 'G', 'Em', 'Am'], energy: 1.0, hat: true },
  { kind: 'outro', bars: 4, chords: ['Dm', 'Bb'], energy: 0.3, hat: false },
];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export function synthSong(o: SynthOpts = {}) {
  const sr = o.sr ?? 22050, bpm = o.bpm ?? 120, gain = o.gain ?? 0.25;
  const beat = 60 / bpm, bar = beat * 4;
  const form = FORM.map((f, i) => (i === 0 ? { ...f, bars: o.introBars ?? f.bars } : f));
  const totalBars = form.reduce((s, f) => s + f.bars, 0);
  const dur = totalBars * bar + 0.5;
  const x = new Float32Array(Math.ceil(dur * sr));
  const rand = rng(o.seed ?? 7);
  const sections: { kind: string; start: number; end: number }[] = [];
  let t0 = 0;
  for (const sec of form) {
    sections.push({ kind: sec.kind, start: t0, end: t0 + sec.bars * bar });
    for (let b = 0; b < sec.bars; b++) {
      const chord = CHORDS[sec.chords[b % sec.chords.length]];
      const bs = t0 + b * bar;
      // Akkord-Pad
      const s0 = Math.floor(bs * sr), s1 = Math.floor((bs + bar) * sr);
      for (const n of [...chord, chord[0] - 12]) {
        const f = mtof(n + (sec.kind === 'hook' ? 12 : 0) * 0);
        for (let s = s0; s < s1 && s < x.length; s++) {
          const tt = (s - s0) / sr;
          const env = Math.min(1, tt * 20) * Math.min(1, (bar - tt) * 20);
          x[s] += gain * 0.18 * sec.energy * env * (Math.sin(2 * Math.PI * f * (s / sr)) + 0.3 * Math.sin(4 * Math.PI * f * (s / sr)));
        }
      }
      // Melodie im Hook / Verse
      if (sec.kind === 'hook' || sec.kind === 'verse' || sec.kind === 'bridge') {
        for (let k = 0; k < 4; k++) {
          const note = chord[k % 3] + 12 + (sec.kind === 'hook' ? 12 : 0) - (o.variant ?? 0) * 12;
          const ns = Math.floor((bs + k * beat) * sr), ne = Math.floor((bs + (k + 0.9) * beat) * sr);
          for (let s = ns; s < ne && s < x.length; s++) {
            const tt = (s - ns) / sr;
            x[s] += gain * 0.22 * Math.exp(-tt * 3) * Math.sin(2 * Math.PI * mtof(note) * (s / sr));
          }
        }
      }
      // Drums
      for (let k = 0; k < 4; k++) {
        const ks = Math.floor((bs + k * beat) * sr);
        const isKick = sec.kind !== 'intro' && sec.kind !== 'outro' ? true : k % 2 === 0;
        if (isKick) for (let s = 0; s < 0.12 * sr && ks + s < x.length; s++) {
          const tt = s / sr;
          x[ks + s] += gain * 0.9 * sec.energy * Math.exp(-tt * 30) * Math.sin(2 * Math.PI * (50 + 100 * Math.exp(-tt * 40)) * tt);
        }
        if (k % 2 === 1 && sec.kind !== 'intro') for (let s = 0; s < 0.08 * sr && ks + s < x.length; s++) {
          x[ks + s] += gain * 0.4 * sec.energy * Math.exp(-(s / sr) * 40) * (rand() * 2 - 1);
        }
        if (sec.hat) for (const h of [0, 0.5]) {
          const hs = Math.floor((bs + (k + h) * beat) * sr);
          for (let s = 0; s < 0.03 * sr && hs + s < x.length; s++) x[hs + s] += gain * 0.15 * Math.exp(-(s / sr) * 120) * (rand() * 2 - 1);
        }
      }
    }
    t0 += sec.bars * bar;
  }
  return { x, sr, sections, duration: x.length / sr, bar };
}

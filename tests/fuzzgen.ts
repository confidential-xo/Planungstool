import type { Grade, Project, Version } from '../src/types';

export function rng(seed: number) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function randomProject(seed: number, snap: boolean): Project {
  const r = rng(seed);
  const nV = 2 + Math.floor(r() * 3);
  const beats = Array.from({ length: 200 }, (_, i) => i * 0.5 + r() * 0.1);
  const versions: Version[] = Array.from({ length: nV }, (_, k) => {
    const offset = k === 0 ? 0 : Math.round((r() * 8 - 4) * 10) / 10;
    const duration = 50 + r() * 20;
    const ratings = [] as Version['ratings'];
    let t = r() * 3;
    while (t < duration - 0.5) {
      const len = 0.3 + r() * 8;
      if (r() < 0.8) ratings.push({ id: `r${k}-${t}`, start: t, end: Math.min(duration, t + len), grade: (1 + Math.floor(r() * 6)) as Grade });
      t += len;
    }
    return { id: 'v' + k, name: 'v' + k, fileName: '', duration, sampleRate: 1000, channels: 1, color: '', visible: true, ratings,
      alignment: { mode: k === 0 ? 'reference' : 'manual', offset, map: null, confidence: 1, rate: 1 },
      analysis: { tempo: 120, tempoConfidence: 1, beats, key: '', keyIndex: 0, keyConfidence: 1, rms: 0.1, loudnessDb: -20, analyzedAt: 0 } };
  });
  return { id: 'p', name: '', createdAt: 0, updatedAt: 0, referenceId: 'v0', versions, sections: [], comments: [], final: null,
    settings: { pxPerSec: 40, defaultCrossfadeMs: 80, switchPenalty: 1.5, minClipSec: 1, snapToBeats: snap, abPair: [null, null] } };
}


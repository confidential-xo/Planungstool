import { computeFeatures, type Features } from './dsp';
import { estimateKey, estimateTempo, normalizedOnset, trackBeats } from './rhythm';
import { detectStructure, type DetectedSection } from './structure';
import { syncFeatures, alignDTW, type SyncFeatures, type SyncResult } from './sync';
import type { VersionAnalysis } from '../types';

export interface AnalysisBundle {
  features: Features;
  sync: SyncFeatures;
  analysis: VersionAnalysis;
}

export function analyzeSignal(x: Float32Array, sr: number): AnalysisBundle {
  const features = computeFeatures(x, sr);
  const onsetN = normalizedOnset(features);
  const tempo = estimateTempo(features, onsetN);
  const beats = trackBeats(features, tempo, onsetN);
  const key = estimateKey(features.chroma, features.nFrames);
  let e = 0;
  for (let i = 0; i < x.length; i++) e += x[i] * x[i];
  const rms = Math.sqrt(e / Math.max(1, x.length));
  return {
    features,
    sync: syncFeatures(features),
    analysis: {
      tempo: Math.round(tempo.bpm * 10) / 10,
      tempoConfidence: tempo.confidence,
      beats,
      key: key.name,
      keyIndex: key.index,
      keyConfidence: key.confidence,
      rms,
      loudnessDb: 20 * Math.log10(rms + 1e-9),
      analyzedAt: Date.now(),
    },
  };
}

export function structureOf(b: AnalysisBundle): DetectedSection[] {
  return detectStructure(b.features, { beats: b.analysis.beats, tempoConfidence: b.analysis.tempoConfidence });
}

export function align(ref: AnalysisBundle, other: AnalysisBundle): SyncResult {
  return alignDTW(ref.sync, other.sync);
}

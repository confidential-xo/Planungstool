import type { FinalClip } from '../types';
import { dbToGain } from '../lib/util';

export interface SourceAudio {
  channels: Float32Array[];
  sampleRate: number;
  length: number;
}

export interface ClipLayoutItem {
  clip: FinalClip;
  /** Startposition (Schnittpunkt) im finalen Song */
  start: number;
  end: number;
  duration: number;
}

/** Positionen der Clips im finalen Song. Die Schnittpunkte liegen exakt auf den Clipgrenzen,
 *  Crossfades werden symmetrisch um den Schnittpunkt gelegt – die Gesamtlänge bleibt die Summe der Clips. */
export function clipLayout(clips: FinalClip[]): ClipLayoutItem[] {
  let t = 0;
  return clips.map((clip) => {
    const duration = Math.max(0, clip.srcEnd - clip.srcStart);
    const item = { clip, start: t, end: t + duration, duration };
    t += duration;
    return item;
  });
}

export function finalDuration(clips: FinalClip[]): number {
  return clips.reduce((s, c) => s + Math.max(0, c.srcEnd - c.srcStart), 0);
}

const MICRO_FADE = 0.004; // 4 ms Notfall-Fade gegen Knackser, wenn kein Material für Crossfade vorhanden

interface Boundary {
  /** halbe Crossfade-Länge (s) */
  h: number;
  /** 'xfade' = Überblendung, 'dip' = kurzes Aus-/Einblenden */
  mode: 'xfade' | 'dip';
  /** linear (korreliertes Material derselben Version) oder equal-power */
  curve: 'linear' | 'power';
}

export function computeBoundaries(clips: FinalClip[], durations: Map<string, number>): Boundary[] {
  // boundaries[i] = Übergang zwischen clip i-1 und clip i (boundaries[0] unbenutzt)
  const out: Boundary[] = [{ h: 0, mode: 'dip', curve: 'power' }];
  for (let i = 1; i < clips.length; i++) {
    const prev = clips[i - 1], cur = clips[i];
    const prevDur = durations.get(prev.versionId) ?? prev.srcEnd;
    const want = Math.max(0, cur.crossfade) / 2;
    const h = Math.min(
      want,
      Math.max(0, prevDur - prev.srcEnd), // Material nach dem Ende des vorherigen Clips
      Math.max(0, cur.srcStart), // Material vor dem Beginn des aktuellen Clips
      (prev.srcEnd - prev.srcStart) / 2,
      (cur.srcEnd - cur.srcStart) / 2,
    );
    const contiguous = prev.versionId === cur.versionId && Math.abs(prev.srcEnd - cur.srcStart) < 0.002;
    if (contiguous) out.push({ h: 0, mode: 'xfade', curve: 'linear' });
    else if (h >= MICRO_FADE) out.push({ h, mode: 'xfade', curve: contiguous ? 'linear' : 'power' });
    else out.push({ h: MICRO_FADE, mode: 'dip', curve: 'linear' });
  }
  return out;
}

function fadeIn(p: number, curve: 'linear' | 'power') {
  p = p < 0 ? 0 : p > 1 ? 1 : p;
  return curve === 'linear' ? p : Math.sin((p * Math.PI) / 2);
}
function fadeOut(p: number, curve: 'linear' | 'power') {
  p = p < 0 ? 0 : p > 1 ? 1 : p;
  return curve === 'linear' ? 1 - p : Math.cos((p * Math.PI) / 2);
}

export interface RenderResult {
  channels: [Float32Array, Float32Array];
  sampleRate: number;
  length: number;
}

/** Rendert den finalen Song sample-genau (deterministisch, identisch für Wiedergabe und Export). */
export function renderFinal(clips: FinalClip[], sources: Map<string, SourceAudio>, sampleRate: number): RenderResult {
  const layout = clipLayout(clips);
  const total = finalDuration(clips);
  const length = Math.max(1, Math.round(total * sampleRate));
  const L = new Float32Array(length);
  const R = new Float32Array(length);
  const durations = new Map<string, number>();
  sources.forEach((s, id) => durations.set(id, s.length / s.sampleRate));
  const bounds = computeBoundaries(clips, durations);

  for (let i = 0; i < layout.length; i++) {
    const { clip, start, end } = layout[i];
    const src = sources.get(clip.versionId);
    if (!src) continue;
    if (src.sampleRate !== sampleRate) throw new Error('Samplerate der Quelle passt nicht');
    const bIn = bounds[i];
    const bOut = i + 1 < bounds.length ? bounds[i + 1] : null;
    const g = dbToGain(clip.gainDb);
    const inH = i === 0 ? 0 : bIn.mode === 'xfade' ? bIn.h : 0;
    const outH = bOut && bOut.mode === 'xfade' ? bOut.h : 0;
    const t0 = start - inH;
    const t1 = end + outH;
    const s0 = Math.max(0, Math.round(t0 * sampleRate));
    const s1 = Math.min(length, Math.round(t1 * sampleRate));
    const offset = clip.srcStart - start; // srcTime = outTime + offset
    const cL = src.channels[0];
    const cR = src.channels[1] ?? src.channels[0];
    const edgeIn = i === 0 ? 0.003 : 0;
    const edgeOut = i === layout.length - 1 ? 0.01 : 0;
    for (let s = s0; s < s1; s++) {
      const t = s / sampleRate;
      let env = g;
      // Eingang
      if (i > 0) {
        if (bIn.mode === 'xfade' && bIn.h > 0) {
          if (t < start + bIn.h) env *= fadeIn((t - (start - bIn.h)) / (2 * bIn.h), bIn.curve);
        } else if (bIn.mode === 'dip') {
          if (t < start + bIn.h) env *= fadeIn((t - start) / bIn.h, 'linear');
        }
      } else if (edgeIn > 0 && t < edgeIn) env *= t / edgeIn;
      // Ausgang
      if (bOut) {
        if (bOut.mode === 'xfade' && bOut.h > 0) {
          if (t > end - bOut.h) env *= fadeOut((t - (end - bOut.h)) / (2 * bOut.h), bOut.curve);
        } else if (bOut.mode === 'dip') {
          if (t > end - bOut.h) env *= fadeOut((t - (end - bOut.h)) / bOut.h, 'linear');
        }
      } else if (edgeOut > 0 && t > total - edgeOut) env *= Math.max(0, (total - t) / edgeOut);
      if (env === 0) continue;
      const srcPos = (t + offset) * sampleRate;
      const k = Math.floor(srcPos);
      if (k < 0 || k + 1 >= src.length) continue;
      const fr = srcPos - k;
      L[s] += env * (cL[k] + (cL[k + 1] - cL[k]) * fr);
      R[s] += env * (cR[k] + (cR[k + 1] - cR[k]) * fr);
    }
  }
  return { channels: [L, R], sampleRate, length };
}

/** RMS in dB eines Bereichs (alle Kanäle gemittelt) */
export function rmsDb(channels: Float32Array[], sampleRate: number, a: number, b: number): number {
  const s0 = Math.max(0, Math.floor(a * sampleRate));
  const s1 = Math.min(channels[0].length, Math.floor(b * sampleRate));
  let sum = 0, n = 0;
  for (const ch of channels) for (let i = s0; i < s1; i++) { sum += ch[i] * ch[i]; n++; }
  return n ? 10 * Math.log10(sum / n + 1e-12) : -120;
}

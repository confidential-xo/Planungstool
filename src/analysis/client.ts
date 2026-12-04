import AnalysisWorker from '../workers/analysis.worker.ts?worker';
import type { VersionAnalysis } from '../types';
import type { DetectedSection } from './structure';
import type { SyncResult } from './sync';
import { ANALYSIS_SR } from './dsp';

let worker: Worker | null = null;
let reqId = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const inWorker = new Set<string>();

function w(): Worker {
  if (!worker) {
    worker = new AnalysisWorker();
    worker.onmessage = (e) => {
      const { reqId: id, ok, error, ...rest } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (ok) p.resolve(rest); else p.reject(new Error(error));
    };
  }
  return worker;
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
  const id = ++reqId;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w().postMessage({ ...msg, reqId: id }, transfer);
  });
}

/** Mono-Downmix + Resampling auf 22.05 kHz über OfflineAudioContext */
export async function downsample(buf: AudioBuffer): Promise<Float32Array> {
  const len = Math.ceil(buf.duration * ANALYSIS_SR);
  const ctx = new OfflineAudioContext(1, len, ANALYSIS_SR);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  const out = await ctx.startRendering();
  return out.getChannelData(0).slice();
}

export async function analyzeBuffer(id: string, buf: AudioBuffer): Promise<VersionAnalysis> {
  const samples = await downsample(buf);
  const r = await call<{ analysis: VersionAnalysis }>({ type: 'analyze', id, samples, sr: ANALYSIS_SR }, [samples.buffer]);
  inWorker.add(id);
  return r.analysis;
}

export function isInWorker(id: string) {
  return inWorker.has(id);
}

export async function detectStructure(id: string): Promise<DetectedSection[]> {
  return (await call<{ sections: DetectedSection[] }>({ type: 'structure', id })).sections;
}

export async function alignVersions(refId: string, id: string): Promise<SyncResult> {
  return (await call<{ result: SyncResult }>({ type: 'align', refId, id })).result;
}

export function forget(id: string) {
  inWorker.delete(id);
  void call({ type: 'forget', id });
}

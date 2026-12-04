import { analyzeSignal, structureOf, align, type AnalysisBundle } from '../analysis/analyze';

const cache = new Map<string, AnalysisBundle>();

type Msg =
  | { type: 'analyze'; reqId: number; id: string; samples: Float32Array; sr: number }
  | { type: 'structure'; reqId: number; id: string }
  | { type: 'align'; reqId: number; refId: string; id: string }
  | { type: 'forget'; reqId: number; id: string };

self.onmessage = (e: MessageEvent<Msg>) => {
  const m = e.data;
  const post = (data: unknown) => (self as unknown as Worker).postMessage({ reqId: m.reqId, ...(data as object) });
  try {
    switch (m.type) {
      case 'analyze': {
        const b = analyzeSignal(m.samples, m.sr);
        cache.set(m.id, b);
        post({ ok: true, analysis: b.analysis });
        break;
      }
      case 'structure': {
        const b = cache.get(m.id);
        if (!b) throw new Error('Version nicht analysiert');
        post({ ok: true, sections: structureOf(b) });
        break;
      }
      case 'align': {
        const r = cache.get(m.refId), o = cache.get(m.id);
        if (!r || !o) throw new Error('Version nicht analysiert');
        post({ ok: true, result: align(r, o) });
        break;
      }
      case 'forget':
        cache.delete(m.id);
        post({ ok: true });
        break;
    }
  } catch (err) {
    post({ ok: false, error: String((err as Error)?.message ?? err) });
  }
};

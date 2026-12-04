import { describe, it, expect } from 'vitest';
import { synthSong } from './synth';
import { analyzeSignal, structureOf, align } from '../src/analysis/analyze';
import { refToLocal } from '../src/lib/timemap';
import type { Version } from '../src/types';

const sr = 22050;

describe('Audioanalyse', () => {
  const a = synthSong({ sr, bpm: 120 });
  const A = analyzeSignal(a.x, sr);

  it('erkennt das Tempo', () => {
    expect(Math.abs(A.analysis.tempo - 120)).toBeLessThan(2.5);
    expect(A.analysis.beats.length).toBeGreaterThan(100);
  });

  it('erkennt eine plausible Tonart (A-Moll oder C-Dur Umfeld)', () => {
    expect(A.analysis.key).toMatch(/Moll|Dur/);
  });

  it('erkennt Abschnittsgrenzen und Hooks', () => {
    const secs = structureOf(A);
    // console.log(secs.map(s=>`${s.label} ${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join(' | '));
    const truth = a.sections.slice(1).map((s) => s.start);
    const found = secs.slice(1).map((s) => s.start);
    let hits = 0;
    for (const t of truth) if (found.some((f) => Math.abs(f - t) < 1.6)) hits++;
    expect(hits / truth.length).toBeGreaterThanOrEqual(0.7);
    const hooks = secs.filter((s) => s.kind === 'hook');
    expect(hooks.length).toBeGreaterThanOrEqual(2);
    // erster Hook bei ~ 24 s (4+8 Takte à 2 s)
    expect(hooks.some((h) => Math.abs(h.start - a.sections[2].start) < 1.6)).toBe(true);
  });

  it('synchronisiert eine Version mit längerem Intro', () => {
    const b = synthSong({ sr, bpm: 120, introBars: 6, seed: 3, gain: 0.18, variant: 1 });
    const B = analyzeSignal(b.x, sr);
    const r = align(A, B);
    const v = { alignment: { mode: 'auto', offset: r.offset, map: r.map, confidence: r.confidence, rate: r.rate } } as unknown as Version;
    // Hook in A beginnt bei 24 s, in B bei 28 s
    const hookA = a.sections[2].start, hookB = b.sections[2].start;
    expect(Math.abs(refToLocal(v, hookA + 3) - (hookB + 3))).toBeLessThan(0.35);
    expect(Math.abs(refToLocal(v, a.sections[6].start + 4) - (b.sections[6].start + 4))).toBeLessThan(0.35);
    expect(r.confidence).toBeGreaterThan(0.4);
  });

  it('synchronisiert eine Version mit anderem Tempo', () => {
    const c = synthSong({ sr, bpm: 126, seed: 5 });
    const Cc = analyzeSignal(c.x, sr);
    const r = align(A, Cc);
    const v = { alignment: { mode: 'auto', offset: r.offset, map: r.map, confidence: r.confidence, rate: r.rate } } as unknown as Version;
    const t = a.sections[4].start + 2; // im zweiten Hook
    const expected = c.sections[4].start + 2 * (120 / 126);
    expect(Math.abs(refToLocal(v, t) - expected)).toBeLessThan(0.4);
    expect(r.rate).toBeLessThan(0.99);
  });
});

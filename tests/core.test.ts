import { describe, it, expect } from 'vitest';
import { paintRating, splitRating, updateRating, scoreRange, eraseRange } from '../src/lib/ratings';
import { composeBest, analyzeTransitions, moveCut, splitClip, retargetClip } from '../src/lib/compose';
import { renderFinal, clipLayout, finalDuration } from '../src/audio/render';
import type { Project, Version, Rating, Grade } from '../src/types';

function mkVersion(id: string, duration: number, ratings: [number, number, Grade][], offset = 0, extra: Partial<Version> = {}): Version {
  return {
    id, name: id, fileName: id + '.mp3', duration, sampleRate: 1000, channels: 1, color: '#fff', visible: true,
    ratings: ratings.map(([s, e, g], i) => ({ id: id + i, start: s, end: e, grade: g })),
    alignment: { mode: offset ? 'manual' : 'reference', offset, map: null, confidence: 1, rate: 1 },
    analysis: null,
    ...extra,
  };
}

function mkProject(versions: Version[]): Project {
  return {
    id: 'p', name: 'Test', createdAt: 0, updatedAt: 0, referenceId: versions[0].id, versions, sections: [], comments: [], final: null,
    settings: { pxPerSec: 50, defaultCrossfadeMs: 60, switchPenalty: 1, minClipSec: 1, snapToBeats: false, abPair: [null, null] },
  };
}

const opts = { switchPenalty: 1, minClipSec: 1, crossfadeSec: 0.05, snapToBeats: false, autoGain: false };

describe('Bewertungen', () => {
  it('Beispiel aus der Spezifikation: 15→32 Note 1, 32→48 Note 5, ab 48 Note 2', () => {
    // Simulation der Live-Bewertung: Taste schließt vorherige Bewertung und öffnet neue
    let ratings: Rating[] = [];
    let open: { start: number; grade: Grade } | null = null;
    const press = (t: number, g: Grade) => {
      if (open) ratings = paintRating(ratings, open.start, t, open.grade);
      open = { start: t, grade: g };
    };
    press(15, 1); press(32, 5); press(48, 2);
    // Ende der Wiedergabe bei 60 s
    ratings = paintRating(ratings, open!.start, 60, open!.grade);
    expect(ratings.map((r) => [r.start, r.end, r.grade])).toEqual([[15, 32, 1], [32, 48, 5], [48, 60, 2]]);
  });

  it('überschreibt überlappende Bereiche', () => {
    let r = paintRating([], 0, 10, 3);
    r = paintRating(r, 4, 6, 1);
    expect(r.map((x) => [x.start, x.end, x.grade])).toEqual([[0, 4, 3], [4, 6, 1], [6, 10, 3]]);
    r = eraseRange(r, 3, 5);
    expect(r.map((x) => [x.start, x.end, x.grade])).toEqual([[0, 3, 3], [5, 6, 1], [6, 10, 3]]);
  });

  it('teilt und verschiebt Bewertungen', () => {
    let r = paintRating([], 0, 10, 2, 'a');
    r = splitRating(r, 'a', 4);
    expect(r.length).toBe(2);
    r = updateRating(r, r[1].id, { grade: 6 });
    expect(r.map((x) => x.grade)).toEqual([2, 6]);
    r = updateRating(r, r[1].id, { start: 2, end: 8 });
    expect(r.map((x) => [x.start, x.end, x.grade])).toEqual([[0, 2, 2], [2, 8, 6]]);
  });

  it('berechnet zeitgewichtete Mittelwerte', () => {
    const r = paintRating(paintRating([], 0, 10, 1), 10, 20, 5);
    const s = scoreRange(r, 5, 15);
    expect(s.mean).toBeCloseTo(3);
    expect(s.coverage).toBeCloseTo(1);
    expect(scoreRange(r, 20, 30).mean).toBeNull();
  });
});

describe('Komposition', () => {
  it('wählt pro Abschnitt die beste Version (Tabelle aus der Spezifikation)', () => {
    // Abschnitte à 10 s: Intro, Part1, Hook, Part2, Bridge, Outro
    const g: Grade[][] = [[1, 3, 2], [2, 1, 4], [5, 1, 2], [1, 4, 3], [6, 2, 1], [2, 3, 1]];
    const vs = [0, 1, 2].map((k) => mkVersion('v' + (k + 1), 60, g.map((row, i) => [i * 10, i * 10 + 10, row[k]] as [number, number, Grade])));
    const res = composeBest(mkProject(vs), opts);
    expect(res.clips.map((c) => c.versionId)).toEqual(['v1', 'v2', 'v1', 'v3']);
    // Intro v1, Part1+Hook v2, Part2 v1, Bridge+Outro v3
    expect(res.clips.map((c) => [c.refStart, c.refEnd])).toEqual([[0, 10], [10, 30], [30, 40], [40, 60]]);
  });

  it('berücksichtigt die zeitliche Zuordnung (versetzte Versionen)', () => {
    const v1 = mkVersion('v1', 60, [[0, 30, 4], [30, 60, 2]]);
    // v2 hat 5 s längeres Intro: ref = local - 5  => offset -5
    const v2 = mkVersion('v2', 65, [[5, 35, 1], [35, 65, 4]], -5);
    const res = composeBest(mkProject([v1, v2]), opts);
    expect(res.clips.map((c) => c.versionId)).toEqual(['v2', 'v1']);
    expect(res.clips[0].srcStart).toBeCloseTo(5);
    expect(res.clips[0].srcEnd).toBeCloseTo(35);
    expect(res.clips[1].srcStart).toBeCloseTo(30);
  });

  it('kombiniert kleinere Passagen innerhalb eines Abschnitts', () => {
    const v1 = mkVersion('v1', 40, [[0, 12, 2], [12, 20, 5], [20, 40, 2]]);
    const v2 = mkVersion('v2', 40, [[0, 40, 3]]);
    const p = mkProject([v1, v2]);
    p.sections = [{ id: 's', kind: 'hook', label: 'Hook', start: 0, end: 40, confidence: 1, suggested: false }];
    const res = composeBest(p, opts);
    expect(res.clips.map((c) => [c.versionId, c.refStart, c.refEnd])).toEqual([['v1', 0, 12], ['v2', 12, 20], ['v1', 20, 40]]);
  });

  it('meldet Gleichstand und fehlende Alternativen, entfernt nichts', () => {
    const v1 = mkVersion('v1', 20, [[0, 10, 2], [10, 20, 6]]);
    const v2 = mkVersion('v2', 20, [[0, 10, 2], [10, 20, 6]]);
    const res = composeBest(mkProject([v1, v2]), opts);
    expect(finalDuration(res.clips)).toBeCloseTo(20);
    expect(res.ties).toBeGreaterThan(0);
    expect(res.noAlternative).toBeGreaterThan(0);
    expect(res.clips.every((c) => c.flags.tie?.length === 2)).toBe(true);
  });

  it('Bearbeitung: Schnitt verschieben, teilen, Version ersetzen', () => {
    const v1 = mkVersion('v1', 30, [[0, 15, 1], [15, 30, 5]]);
    const v2 = mkVersion('v2', 30, [[0, 15, 5], [15, 30, 1]]);
    const res = composeBest(mkProject([v1, v2]), opts);
    let clips = moveCut(res.clips, 1, 17, [v1, v2]);
    expect(clips[0].refEnd).toBe(17);
    expect(clips[1].srcStart).toBe(17);
    clips = splitClip(clips, clips[1].id, 25, [v1, v2]);
    expect(clips.length).toBe(3);
    clips[2] = retargetClip(clips[2], v1, undefined, false);
    expect(clips[2].versionId).toBe('v1');
    expect(clips[2].score).toBe(5);
  });

  it('Note 1 hat Priorität: kurze Note-1-Passage (1,5 s) wird übernommen', () => {
    const A = mkVersion('A', 30, [[0, 30, 2]]);
    const B = mkVersion('B', 30, [[0, 10, 3], [10, 11.5, 1], [11.5, 30, 3]]);
    const res = composeBest(mkProject([A, B]), { ...opts, switchPenalty: 1.5, minClipSec: 1 });
    expect(res.clips.map((c) => [c.versionId, c.refStart, c.refEnd])).toEqual([['A', 0, 10], ['B', 10, 11.5], ['A', 11.5, 30]]);
  });

  it('Note 6 wird ersetzt, wenn eine besser bewertete Alternative existiert – auch kurz', () => {
    const A = mkVersion('A', 40, [[0, 20, 2], [20, 21, 6], [21, 40, 2]]);
    const B = mkVersion('B', 40, [[0, 40, 3]]);
    const res = composeBest(mkProject([A, B]), { ...opts, switchPenalty: 1.5, minClipSec: 1.5 });
    const at = (t: number) => res.clips.find((c) => t >= c.refStart && t < c.refEnd)!;
    expect(at(20.5).versionId).toBe('B');
    expect(res.clips.some((c) => c.flags.noAlternative)).toBe(false);
  });

  it('jede verbliebene Note-5/6-Stelle ist markiert', () => {
    const A = mkVersion('A', 40, [[0, 20, 2], [20, 21, 6], [21, 40, 2]]);
    const B = mkVersion('B', 40, [[0, 40, 6]]);
    const res = composeBest(mkProject([A, B]), opts);
    const c = res.clips.find((x) => 20.5 >= x.refStart && 20.5 < x.refEnd)!;
    expect(c.flags.noAlternative).toBe(true);
  });

  it('Gleichstand auch bei teilweise verfügbarer Version (längeres Intro)', () => {
    const v1 = mkVersion('v1', 60, [[0, 60, 1]]);
    const v2 = mkVersion('v2', 64, [[0, 64, 1]], -4);
    const res = composeBest(mkProject([v1, v2]), opts);
    expect(res.ties).toBeGreaterThan(0);
  });

  it('Schnittpunkt kann nicht in Bereiche ohne Audio verschoben werden', () => {
    const A = mkVersion('A', 60, [[0, 20, 1], [20, 60, 5]]);
    const B = mkVersion('B', 40, [[0, 40, 1]], 20); // B deckt ref 20–60 ab
    const p = mkProject([A, B]);
    const res = composeBest(p, opts);
    const i = res.clips.findIndex((c) => c.versionId === 'B');
    const moved = moveCut(res.clips, i, 10, [A, B]);
    expect(moved[i].refStart).toBeCloseTo(20);
    expect(moved[i].srcStart).toBeCloseTo(0);
  });

  it('Beat-Einrasten zieht keine Note-6-Stelle in den Song', () => {
    const an = { tempo: 120, tempoConfidence: 1, beats: Array.from({ length: 120 }, (_, i) => i * 0.5 + 0.456), key: '', keyIndex: 0, keyConfidence: 1, rms: 0.1, loudnessDb: -20, analyzedAt: 0 };
    const A = mkVersion('A', 60, [[0, 50.2, 2], [50.2, 51.2, 6], [51.2, 60, 2]], 0, { analysis: an });
    const B = mkVersion('B', 60, [[0, 60, 3]]);
    const res = composeBest(mkProject([A, B]), { ...opts, snapToBeats: true, minClipSec: 1 });
    for (const c of res.clips.filter((x) => x.versionId === 'A')) expect(c.refEnd <= 50.2 + 1e-6 || c.refStart >= 51.2 - 1e-6).toBe(true);
    expect(res.clips.every((c) => !c.flags.badKept)).toBe(true);
  });

  it('Version wechseln begrenzt den Bereich auf vorhandenes Material', () => {
    const v1 = mkVersion('v1', 60, [[0, 60, 1]]);
    const v2 = mkVersion('v2', 64, [[0, 64, 1]], -4);
    const res = composeBest(mkProject([v1, v2]), opts);
    const c = retargetClip({ ...res.clips[0], versionId: 'v2', refStart: -4 }, v1, undefined, false);
    expect(c.refStart).toBeCloseTo(0);
    expect(c.srcStart).toBeCloseTo(0);
  });

  it('Gleichstand-Entscheidung bleibt beim erneuten Erstellen erhalten', () => {
    const v1 = mkVersion('v1', 30, [[0, 30, 2]]);
    const v2 = mkVersion('v2', 30, [[0, 30, 2]]);
    const res = composeBest(mkProject([v1, v2]), { ...opts, preferred: ['v2'] });
    expect(res.clips[0].versionId).toBe('v2');
    expect(res.clips[0].flags.tieResolved).toBe(true);
  });

  it('keine Mikro-Clips am Songende', () => {
    const A = mkVersion('A', 60, [[0, 60, 2]]);
    const B = mkVersion('B', 59.9, [[50, 59.9, 1]]);
    const res = composeBest(mkProject([A, B]), opts);
    expect(res.clips.every((c) => c.refEnd - c.refStart >= 0.25)).toBe(true);
    expect(res.clips[res.clips.length - 1].versionId).toBe('B');
  });

  it('warnt bei Tempo- und Tonartunterschieden', () => {
    const an = (tempo: number, keyIndex: number) => ({ tempo, tempoConfidence: 1, beats: [], key: '', keyIndex, keyConfidence: 0.8, rms: 0.1, loudnessDb: -20, analyzedAt: 0 });
    const v1 = mkVersion('v1', 30, [[0, 15, 1], [15, 30, 5]], 0, { analysis: an(120, 0) });
    const v2 = mkVersion('v2', 30, [[0, 15, 5], [15, 30, 1]], 0, { analysis: an(128, 2) });
    const res = composeBest(mkProject([v1, v2]), opts);
    const w = analyzeTransitions(res.clips, [v1, v2]);
    expect(w.some((x) => /Tempo/.test(x.message))).toBe(true);
    expect(w.some((x) => /Tonart/.test(x.message))).toBe(true);
  });
});

describe('Rendering', () => {
  const sr = 8000;
  const tone = (f: number, dur: number, amp: number) => {
    const x = new Float32Array(dur * sr);
    for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * f * i) / sr);
    return { channels: [x], sampleRate: sr, length: x.length };
  };

  it('Export entspricht exakt den gewählten Passagen', () => {
    // Quelle A: Rampe, Quelle B: negative Rampe (eindeutig identifizierbar)
    const n = 10 * sr;
    const A = new Float32Array(n), B = new Float32Array(n);
    for (let i = 0; i < n; i++) { A[i] = i / n; B[i] = -i / n; }
    const sources = new Map([['a', { channels: [A], sampleRate: sr, length: n }], ['b', { channels: [B], sampleRate: sr, length: n }]]);
    const clips = [
      { id: '1', versionId: 'a', refStart: 0, refEnd: 4, srcStart: 0, srcEnd: 4, crossfade: 0, gainDb: 0, score: 1, flags: {} },
      { id: '2', versionId: 'b', refStart: 4, refEnd: 7, srcStart: 5, srcEnd: 8, crossfade: 0.1, gainDb: 0, score: 1, flags: {} },
    ];
    const out = renderFinal(clips, sources, sr);
    expect(out.length).toBe(7 * sr);
    const at = (t: number) => out.channels[0][Math.round(t * sr)];
    expect(at(2)).toBeCloseTo(0.2, 3); // A bei 2 s
    expect(at(5)).toBeCloseTo(-0.6, 3); // B bei Quelle 6 s
    expect(at(6.5)).toBeCloseTo(-0.75, 3);
    const lay = clipLayout(clips);
    expect(lay[1].start).toBe(4);
  });

  it('Crossfade ohne Knackser (keine Sprünge an der Schnittstelle)', () => {
    const sources = new Map([['a', tone(220, 6, 0.5)], ['b', tone(330, 6, 0.5)]]);
    const clips = [
      { id: '1', versionId: 'a', refStart: 0, refEnd: 3, srcStart: 0, srcEnd: 3, crossfade: 0, gainDb: 0, score: 1, flags: {} },
      { id: '2', versionId: 'b', refStart: 3, refEnd: 6, srcStart: 3, srcEnd: 6, crossfade: 0.08, gainDb: 0, score: 1, flags: {} },
    ];
    const out = renderFinal(clips, sources, sr).channels[0];
    let maxStep = 0;
    for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i] - out[i - 1]));
    // maximaler Schritt eines 330-Hz-Sinus bei 0.5 Amplitude: 2π·330/8000·0.5 ≈ 0.13
    expect(maxStep).toBeLessThan(0.2);
    let peak = 0;
    for (const v of out) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThan(0.75); // equal power, keine Übersteuerung
  });

  it('harte Schnitte ohne Material bekommen Mikro-Fades', () => {
    const sources = new Map([['a', { channels: [new Float32Array(3 * sr).fill(0.8)], sampleRate: sr, length: 3 * sr }], ['b', { channels: [new Float32Array(3 * sr).fill(-0.8)], sampleRate: sr, length: 3 * sr }]]);
    const clips = [
      { id: '1', versionId: 'a', refStart: 0, refEnd: 3, srcStart: 0, srcEnd: 3, crossfade: 0, gainDb: 0, score: 1, flags: {} },
      { id: '2', versionId: 'b', refStart: 3, refEnd: 6, srcStart: 0, srcEnd: 3, crossfade: 0.1, gainDb: 0, score: 1, flags: {} },
    ];
    const out = renderFinal(clips, sources, sr).channels[0];
    let maxStep = 0;
    for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i] - out[i - 1]));
    expect(maxStep).toBeLessThan(0.1);
  });
});

import { zipStore, crc32 } from '../src/lib/zip';
describe('ZIP-Writer', () => {
  it('erzeugt gültiges ZIP mit korrekter CRC', async () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const z = new Uint8Array(await (await zipStore('a.wav', new Blob([new Uint8Array([1, 2, 3])]))).arrayBuffer());
    expect(z.length).toBe(30 + 5 + 3 + 46 + 5 + 22);
    expect(new DataView(z.buffer).getUint32(0, true)).toBe(0x04034b50);
  });
});

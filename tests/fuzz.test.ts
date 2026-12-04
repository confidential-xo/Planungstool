import { describe, it, expect } from 'vitest';
import { composeBest } from '../src/lib/compose';
import { refToLocal } from '../src/lib/timemap';
import { randomProject } from './fuzzgen';

describe('Zufallstest Komposition (3000 Projekte)', () => {
  for (const snap of [true, false]) {
    it(`jede Note-5/6-Stelle im Song ist ersetzt oder markiert (Beat-Einrasten ${snap ? 'an' : 'aus'})`, () => {
      let unflagged = 0, badKept = 0, micro = 0;
      for (let seed = 1; seed <= 1500; seed++) {
        const p = randomProject(seed * 7 + (snap ? 1 : 0), snap);
        const res = composeBest(p, { switchPenalty: 1.5, minClipSec: 1, crossfadeSec: 0.08, snapToBeats: snap, autoGain: false });
        for (const c of res.clips) {
          if (c.refEnd - c.refStart < 0.1 && !c.flags.noAlternative && !(c.score != null && c.score < 4.5)) micro++;
          if (c.flags.badKept) badKept++;
          const v = p.versions.find((x) => x.id === c.versionId)!;
          const la = refToLocal(v, c.refStart), lb = refToLocal(v, c.refEnd);
          const hasBad = v.ratings.some((rt) => rt.grade >= 5 && Math.min(rt.end, lb) - Math.max(rt.start, la) >= 0.02);
          if (hasBad && !c.flags.noAlternative && !c.flags.badKept) unflagged++;
        }
      }
      expect(unflagged).toBe(0);
      expect(badKept).toBe(0);
      expect(micro).toBe(0);
      console.log(`snap=${snap}: badKept ${badKept}`);
    });
  }
});

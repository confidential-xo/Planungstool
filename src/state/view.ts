import { create } from 'zustand';
import { useStore } from './store';
import type { Project } from '../types';
import { localToRef } from '../lib/timemap';

interface View {
  scrollLeft: number;
  viewport: number;
  follow: boolean;
  /** Berührungsmodus (Handy): normal, Bereich wählen, Spur ausrichten */
  mode: 'normal' | 'range' | 'align';
  /** geöffnetes Handy-Blatt */
  sheet: null | 'versions' | 'panel';
}
export const useView = create<View>(() => ({ scrollLeft: 0, viewport: 1000, follow: true, mode: 'normal', sheet: null }));

export const LABEL_W = 0; // Spurbeschriftung liegt als Overlay über der Spur

export function geometryOf(p: Project | null) {
  if (!p || !p.versions.length) return { t0: -1, tEnd: 60, pps: p?.settings.pxPerSec ?? 40, width: 61 * (p?.settings.pxPerSec ?? 40) };
  let t0 = 0, tEnd = 10;
  for (const v of p.versions) {
    t0 = Math.min(t0, localToRef(v, 0));
    tEnd = Math.max(tEnd, localToRef(v, v.duration));
  }
  if (p.final) {
    const fd = p.final.clips.reduce((s, c) => s + (c.srcEnd - c.srcStart), 0);
    tEnd = Math.max(tEnd, fd);
  }
  t0 -= 1;
  tEnd += 3;
  const pps = p.settings.pxPerSec;
  return { t0, tEnd, pps, width: (tEnd - t0) * pps };
}

export function useGeometry() {
  const p = useStore((s) => s.project);
  return geometryOf(p);
}

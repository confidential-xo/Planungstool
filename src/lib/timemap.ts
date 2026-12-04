import type { TimeMap, Version } from '../types';

/** Lineare Interpolation auf einer monotonen Stützstellenliste (x -> y), mit Extrapolation Steigung 1. */
function interp(pairs: TimeMap, x: number, xi: 0 | 1, yi: 0 | 1): number {
  const n = pairs.length;
  if (n === 0) return x;
  if (n === 1) return pairs[0][yi] + (x - pairs[0][xi]);
  if (x <= pairs[0][xi]) return pairs[0][yi] + (x - pairs[0][xi]);
  if (x >= pairs[n - 1][xi]) return pairs[n - 1][yi] + (x - pairs[n - 1][xi]);
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pairs[mid][xi] <= x) lo = mid; else hi = mid;
  }
  const x0 = pairs[lo][xi], x1 = pairs[hi][xi];
  const y0 = pairs[lo][yi], y1 = pairs[hi][yi];
  if (x1 - x0 < 1e-9) return y0;
  return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
}

/** Referenzzeit -> lokale Zeit der Version */
export function refToLocal(v: Version, ref: number): number {
  const a = v.alignment;
  if (a.mode === 'auto' && a.map && a.map.length > 1) return interp(a.map, ref, 0, 1);
  return ref - a.offset;
}

/** Lokale Zeit der Version -> Referenzzeit */
export function localToRef(v: Version, local: number): number {
  const a = v.alignment;
  if (a.mode === 'auto' && a.map && a.map.length > 1) return interp(a.map, local, 1, 0);
  return local + a.offset;
}

/** Anzeigeposition (globale Timeline) einer lokalen Zeit */
export function localToDisplay(v: Version, local: number): number {
  return local + v.alignment.offset;
}

export function displayToLocal(v: Version, t: number): number {
  return t - v.alignment.offset;
}

/** Glättet/monotonisiert eine Ankerliste und dünnt sie aus. */
export function cleanMap(map: TimeMap, minStep = 0.5): TimeMap {
  const out: TimeMap = [];
  for (const [r, l] of map) {
    const last = out[out.length - 1];
    if (!last) { out.push([r, l]); continue; }
    if (r - last[0] < minStep) continue;
    if (l <= last[1]) continue;
    out.push([r, l]);
  }
  return out;
}

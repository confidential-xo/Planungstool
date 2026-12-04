import { useEffect, useRef } from 'react';
import { buffers, peaks } from '../audio/registry';
import { useView } from '../state/view';
import { useStore } from '../state/store';

interface Props {
  versionId: string;
  /** Anzeigezeit (Sekunden), an der Sample 0 liegt (wenn toLocal fehlt) */
  origin: number;
  /** optionale Abbildung Anzeigezeit -> Zeit in der Quelle (z. B. DTW-Zuordnung) */
  toLocal?: (t: number) => number;
  /** ändert sich, wenn sich toLocal ändert */
  mapKey?: unknown;
  t0: number;
  pps: number;
  height: number;
  color: string;
  /** optional eigene Quelle (finaler Song) */
  buffer?: AudioBuffer | null;
}

/** Virtualisierte Wellenform: zeichnet nur den sichtbaren Ausschnitt. */
export function Waveform({ versionId, origin, toLocal, mapKey, t0, pps, height, color, buffer }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const scrollLeft = useView((s) => s.scrollLeft);
  const viewport = useView((s) => s.viewport);
  const tick = useStore((s) => s.bufferTick);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const buf = buffer ?? buffers.get(versionId);
    const pk = buffer ? null : peaks.get(versionId);
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.ceil(viewport));
    cv.width = w * dpr;
    cv.height = height * dpr;
    cv.style.width = w + 'px';
    cv.style.height = height + 'px';
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, height);
    if (!buf) return;
    const sr = buf.sampleRate;
    const mid = height / 2;
    const amp = height * 0.46;
    const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    const sppx = sr / pps; // Samples pro Pixel
    g.fillStyle = color;
    g.globalAlpha = 0.9;
    // Mittellinie
    g.fillRect(0, mid - 0.25, w, 0.5);
    const grad = g.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, color);
    grad.addColorStop(0.5, '#e6e9f1');
    grad.addColorStop(1, color);
    g.fillStyle = grad;
    for (let x = 0; x < w; x++) {
      const td = t0 + (scrollLeft + x) / pps;
      const t = toLocal ? toLocal(td) : td - origin;
      const tn = toLocal ? toLocal(td + 1 / pps) : td + 1 / pps - origin;
      const s0 = Math.floor(Math.min(t, tn) * sr), s1 = Math.floor(Math.max(t, tn) * sr);
      if (s1 <= 0 || s0 >= buf.length) continue;
      let lo = 0, hi = 0;
      if (pk && sppx >= pk.spb * 2) {
        const b0 = Math.max(0, Math.floor(s0 / pk.spb)), b1 = Math.min(pk.min.length, Math.ceil(s1 / pk.spb));
        for (let b = b0; b < b1; b++) { if (pk.min[b] < lo) lo = pk.min[b]; if (pk.max[b] > hi) hi = pk.max[b]; }
      } else {
        const a = Math.max(0, s0), e = Math.min(buf.length, Math.max(s1, a + 1));
        const step = Math.max(1, Math.floor((e - a) / 400));
        for (const ch of chs) for (let s = a; s < e; s += step) { const v = ch[s]; if (v < lo) lo = v; if (v > hi) hi = v; }
      }
      const y0 = mid - hi * amp, y1 = mid - lo * amp;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionId, origin, mapKey, t0, pps, height, color, scrollLeft, viewport, tick, buffer]);

  return <canvas ref={ref} className="pointer-events-none absolute top-0" style={{ left: scrollLeft }} />;
}

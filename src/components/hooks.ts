import { useEffect, useState, useSyncExternalStore } from 'react';
import { engine } from '../audio/engine';

let snap = { playing: engine.playing, source: engine.source };
function getSnap() {
  if (snap.playing !== engine.playing || snap.source !== engine.source) snap = { playing: engine.playing, source: engine.source };
  return snap;
}

export function useEngine() {
  return useSyncExternalStore((cb) => engine.subscribe(cb), getSnap);
}

/** Position der Wiedergabe (aktualisiert per rAF, gedrosselt) */
export function usePosition(fps = 20) {
  const [pos, setPos] = useState(engine.position());
  useEffect(() => {
    let raf = 0, last = 0;
    const loop = (t: number) => {
      if (t - last > 1000 / fps) { last = t; setPos(engine.position()); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [fps]);
  return pos;
}

/** Handy: schmal (Hochformat) oder niedrig mit Touch (Querformat) */
export const MQ = '(max-width: 767px), (max-height: 500px) and (pointer: coarse)';
/** true auf schmalen Bildschirmen (Handy) */
export function useIsMobile() {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(MQ); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => window.matchMedia(MQ).matches,
  );
}

/**
 * Tipp-Erkennung für Touch: ruft cb nur auf, wenn der Finger ohne nennenswerte
 * Bewegung losgelassen wird (Wischen/Scrollen löst nichts aus).
 */
export function onTap(e: { clientX: number; clientY: number; pointerId: number }, cb: () => void) {
  const x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
  const done = () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); };
  const up = (ev: PointerEvent) => { if (ev.pointerId !== id) return; done(); if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 10) cb(); };
  const cancel = (ev: PointerEvent) => { if (ev.pointerId === id) done(); };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

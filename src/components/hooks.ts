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

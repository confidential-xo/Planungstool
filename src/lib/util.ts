export const uid = (p = '') =>
  p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function fmtTime(sec: number, ms = false): string {
  if (!isFinite(sec)) return '--:--';
  const neg = sec < 0;
  const s = Math.abs(sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  const ss = ms ? r.toFixed(2).padStart(5, '0') : Math.floor(r).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${m}:${ss}`;
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);
export const gainToDb = (g: number) => 20 * Math.log10(Math.max(g, 1e-9));

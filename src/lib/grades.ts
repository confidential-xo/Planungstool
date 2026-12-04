import type { Grade, SectionKind } from '../types';

export const GRADES: Grade[] = [1, 2, 3, 4, 5, 6];

export const GRADE_INFO: Record<Grade, { label: string; color: string; text: string }> = {
  1: { label: 'Perfekt – unbedingt verwenden', color: '#0f8a3c', text: '#ffffff' },
  2: { label: 'Sehr gut', color: '#6fd15a', text: '#0b1a07' },
  3: { label: 'In Ordnung', color: '#f2d22e', text: '#231d00' },
  4: { label: 'Verbesserungswürdig', color: '#f28c1c', text: '#251300' },
  5: { label: 'Schlecht', color: '#e53935', text: '#ffffff' },
  6: { label: 'Unbrauchbar – ersetzen', color: '#8b0f16', text: '#ffffff' },
};

export function gradeColor(g: number | null | undefined): string {
  if (g == null || !isFinite(g)) return '#4a5470';
  const r = Math.min(6, Math.max(1, Math.round(g))) as Grade;
  return GRADE_INFO[r].color;
}

export const SECTION_INFO: Record<SectionKind, { label: string; color: string }> = {
  intro: { label: 'Intro', color: '#3b82f6' },
  verse: { label: 'Part', color: '#22c55e' },
  prehook: { label: 'Pre-Hook', color: '#14b8a6' },
  hook: { label: 'Hook', color: '#eab308' },
  bridge: { label: 'Bridge', color: '#a855f7' },
  outro: { label: 'Outro', color: '#ef4444' },
  other: { label: 'Abschnitt', color: '#64748b' },
};

export const VERSION_COLORS = ['#38bdf8', '#f472b6', '#a3e635', '#fb923c', '#c084fc', '#2dd4bf', '#facc15', '#f87171'];

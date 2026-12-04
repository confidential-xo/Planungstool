import { ListMusic, SlidersHorizontal, Table2, MessageSquare, HelpCircle, X, Trash2 } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import { useView } from '../state/view';
import { Sidebar } from './Sidebar';
import { RightPanel } from './RightPanel';
import { fmtTime } from '../lib/util';
import { GRADE_INFO } from '../lib/grades';

type Tab = 'inspector' | 'summary' | 'comments' | 'help';
const NAV: { key: 'versions' | Tab; label: string; Icon: typeof ListMusic }[] = [
  { key: 'versions', label: 'Versionen', Icon: ListMusic },
  { key: 'inspector', label: 'Details', Icon: SlidersHorizontal },
  { key: 'summary', label: 'Übersicht', Icon: Table2 },
  { key: 'comments', label: 'Kommentare', Icon: MessageSquare },
  { key: 'help', label: 'Hilfe', Icon: HelpCircle },
];
const TITLES: Record<'versions' | Tab, string> = { versions: 'Songversionen', inspector: 'Details', summary: 'Übersicht', comments: 'Kommentare', help: 'Hilfe' };

function open(key: 'versions' | Tab) {
  const v = useView.getState();
  const cur = v.sheet === 'versions' ? 'versions' : v.sheet === 'panel' ? useStore.getState().rightTab : null;
  if (cur === key) { useView.setState({ sheet: null }); return; }
  if (key === 'versions') useView.setState({ sheet: 'versions' });
  else { useStore.setState({ rightTab: key }); useView.setState({ sheet: 'panel' }); }
}

/** Untere Navigationsleiste (nur Handy) */
export function MobileNav() {
  const sheet = useView((s) => s.sheet);
  const tab = useStore((s) => s.rightTab);
  const hasSel = useStore((s) => !!s.selection);
  const current = sheet === 'versions' ? 'versions' : sheet === 'panel' ? tab : null;
  return (
    <nav className="relative z-[95] flex shrink-0 border-t border-ink-700 bg-ink-950" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} data-testid="mobile-nav">
      {NAV.map(({ key, label, Icon }) => (
        <button key={key} onClick={() => open(key)} data-testid={`nav-${key}`} aria-pressed={current === key}
          className={`relative flex h-14 flex-1 flex-col landscape:h-11 items-center justify-center gap-0.5 text-[10px] ${current === key ? 'text-accent-400' : 'text-ink-400'}`}>
          <Icon size={19} />
          <span className="landscape:hidden">{label}</span>
          {key === 'inspector' && hasSel && <span className="absolute right-[calc(50%-16px)] top-2 h-2 w-2 rounded-full bg-accent-400" />}
        </button>
      ))}
    </nav>
  );
}

/** Ausklappbares Blatt über der Navigationsleiste (nur Handy) */
export function MobileSheet() {
  const sheet = useView((s) => s.sheet);
  const tab = useStore((s) => s.rightTab);
  if (!sheet) return null;
  const key = sheet === 'versions' ? 'versions' : tab;
  const close = () => useView.setState({ sheet: null });
  return (
    <>
      <div className="fixed inset-0 z-[80] bg-black/50" onClick={close} />
      <div className="fixed inset-x-0 z-[90] flex max-h-[68dvh] min-h-[40dvh] landscape:max-h-[80dvh] flex-col rounded-t-2xl border-t border-ink-600 bg-ink-950 shadow-2xl"
        style={{ bottom: 'calc(var(--nav-h, 56px) + env(safe-area-inset-bottom))' }} role="dialog" aria-label={TITLES[key]} data-testid="mobile-sheet">
        <div className="flex items-center justify-between border-b border-ink-700 px-4 py-2">
          <div className="text-sm font-bold">{TITLES[key]}</div>
          <button className="icon-btn" onClick={close} aria-label="Schließen"><X size={18} /></button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          {sheet === 'versions' ? <Sidebar embedded /> : <RightPanel embedded />}
        </div>
      </div>
    </>
  );
}

/** Leiste mit der aktuellen Auswahl (nur Handy, wenn kein Blatt offen ist) */
export function SelectionBar() {
  const sel = useStore((s) => s.selection);
  const range = useStore((s) => s.rangeSel);
  const p = useStore((s) => s.project);
  const sheet = useView((s) => s.sheet);
  if (sheet || !p || (!sel && !range)) return null;
  let label = '';
  if (range) label = `Bereich ${fmtTime(range.start)}–${fmtTime(range.end)} · Note antippen`;
  else if (sel?.kind === 'rating') {
    const r = p.versions.find((v) => v.id === sel.versionId)?.ratings.find((x) => x.id === sel.id);
    if (r) label = `Note ${r.grade} (${GRADE_INFO[r.grade].label}) · ${fmtTime(r.start)}–${fmtTime(r.end)}`;
  } else if (sel?.kind === 'section') label = `Abschnitt „${p.sections.find((s) => s.id === sel.id)?.label ?? ''}“`;
  else if (sel?.kind === 'clip') {
    const c = p.final?.clips.find((x) => x.id === sel.id);
    label = `Passage aus „${p.versions.find((v) => v.id === c?.versionId)?.name ?? '?'}“`;
  } else if (sel?.kind === 'comment') label = 'Kommentar';
  else if (sel?.kind === 'version') label = `Version „${p.versions.find((v) => v.id === sel.id)?.name ?? ''}“`;
  if (!label) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-t border-accent/40 bg-accent/15 px-3 py-1.5 text-xs" data-testid="selection-bar">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {range ? (
        <button className="btn-sm" onClick={() => { S.clearRange(range.versionId, range.start, range.end); useStore.setState({ rangeSel: null }); }}><Trash2 size={13} /> Löschen</button>
      ) : (
        <button className="btn-sm" onClick={() => { useStore.setState({ rightTab: 'inspector' }); useView.setState({ sheet: 'panel' }); }} data-testid="selection-edit">Bearbeiten</button>
      )}
      <button className="icon-btn-sm" aria-label="Auswahl aufheben" onClick={() => useStore.setState({ selection: null, rangeSel: null })}><X size={14} /></button>
    </div>
  );
}

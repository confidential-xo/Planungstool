import { Eye, EyeOff, Star, Trash2, RefreshCw, ChevronUp, ChevronDown, Loader2, AlertTriangle } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import { fmtTime } from '../lib/util';
import { GRADE_INFO } from '../lib/grades';
import { taskLabel } from './Timeline';
import type { Grade, Version } from '../types';
import { useRef } from 'react';
import { Upload } from 'lucide-react';

function UploadSmall() {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="btn-sm" onClick={() => ref.current?.click()}><Upload size={13} /> Hinzufügen</button>
      <input ref={ref} type="file" accept="audio/*,.mp3" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void S.addFiles(f); }} />
    </>
  );
}

export function Sidebar({ embedded = false }: { embedded?: boolean }) {
  const project = useStore((s) => s.project)!;
  return (
    <aside className={embedded ? 'flex min-h-0 flex-1 flex-col' : 'flex w-[260px] shrink-0 flex-col border-r border-ink-700 bg-ink-950'}>
      <div className="flex items-center justify-between px-3 pb-2 pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-400">Songversionen ({project.versions.length})</div>
        {embedded && <UploadSmall />}
      </div>
      <div className="sf-scroll flex-1 space-y-1.5 overflow-y-auto px-2 pb-3" data-testid="version-list">
        {project.versions.map((v, i) => <VersionCard key={v.id} v={v} index={i} />)}
        {!project.versions.length && (
          <div className="rounded-lg border border-dashed border-ink-600 p-4 text-center text-xs text-ink-400">
            Noch keine Dateien.<br />MP3s hierher ziehen oder oben hochladen.
          </div>
        )}
      </div>
      {embedded ? (
        <div className="border-t border-ink-800 p-3 text-[11px] leading-relaxed text-ink-500">
          <b className="text-ink-400">Tipps:</b> Tippen in Spur = springen · Wischen = scrollen · zwei Finger = zoomen · „Bereich“ und „Ausrichten“ in der Player-Leiste
        </div>
      ) : (
        <div className="border-t border-ink-800 p-3 text-[10px] leading-relaxed text-ink-500">
          <b className="text-ink-400">Tipps:</b> Klick in Spur = springen · <kbd>Alt</kbd>+Ziehen = Spur manuell ausrichten · <kbd>Shift</kbd>+Ziehen = Bereich wählen · <kbd>Tab</kbd> = A/B
        </div>
      )}
    </aside>
  );
}

function VersionCard({ v, index }: { v: Version; index: number }) {
  const project = useStore((s) => s.project)!;
  const active = useStore((s) => s.activeVersionId === v.id);
  const task = useStore((s) => s.tasks[v.id]);
  const isRef = project.referenceId === v.id;
  const rated = v.ratings.reduce((s, r) => s + r.end - r.start, 0);
  const pct = v.duration ? Math.min(100, (rated / v.duration) * 100) : 0;
  const busy = task && task !== 'ready' && task !== 'error';
  const warn = !isRef && v.alignment.mode === 'auto' && v.alignment.confidence < 0.45 && v.alignment.map;
  return (
    <div
      className={`group cursor-pointer rounded-lg border p-2 transition ${active ? 'border-accent bg-ink-800' : 'border-ink-700 bg-ink-900 hover:border-ink-500'}`}
      onClick={() => { S.setActiveVersion(v.id); useStore.setState({ selection: { kind: 'version', id: v.id }, rightTab: 'inspector' }); }}
      data-testid="version-card"
    >
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: v.color }} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold" title={v.name}>{v.name}</div>
          <div className="truncate text-[10px] text-ink-400" title={v.fileName}>{v.fileName}</div>
        </div>
        <button className="icon-btn-sm" title={v.visible ? 'Ausblenden' : 'Einblenden'} onClick={(e) => { e.stopPropagation(); S.updateVersion(v.id, { visible: !v.visible }); }}>
          {v.visible ? <Eye size={14} /> : <EyeOff size={14} className="text-ink-500" />}
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px] text-ink-300">
        <span className="chip font-mono">{fmtTime(v.duration)}</span>
        {v.analysis && <span className="chip">{v.analysis.tempo.toFixed(0)} BPM</span>}
        {v.analysis && <span className="chip">{v.analysis.key}</span>}
        {isRef && <span className="chip border-yellow-500/50 text-yellow-300"><Star size={9} className="mr-0.5 inline fill-yellow-400" />Referenz</span>}
        {busy && <span className="chip text-accent-400"><Loader2 size={9} className="mr-0.5 inline animate-spin" />{taskLabel(task)}</span>}
        {warn && <span className="chip border-orange-500/50 text-orange-300" title={v.alignment.note}><AlertTriangle size={9} className="mr-0.5 inline" />Sync prüfen</span>}
      </div>
      {/* Bewertungsverteilung */}
      <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-ink-700" title={`${pct.toFixed(0)} % bewertet`}>
        {([1, 2, 3, 4, 5, 6] as Grade[]).map((g) => {
          const sec = v.ratings.filter((r) => r.grade === g).reduce((s, r) => s + r.end - r.start, 0);
          return <div key={g} style={{ width: `${(sec / v.duration) * 100}%`, background: GRADE_INFO[g].color }} />;
        })}
      </div>
      <div className="hover-actions mt-1.5 items-center gap-0.5">
        {!isRef && <button className="icon-btn-sm" title="Als Referenz festlegen" onClick={(e) => { e.stopPropagation(); void S.setReference(v.id); }}><Star size={13} /></button>}
        {!isRef && <button className="icon-btn-sm" title="Automatisch synchronisieren" onClick={(e) => { e.stopPropagation(); void S.autoAlign(v.id); }}><RefreshCw size={13} /></button>}
        <button className="icon-btn-sm" title="Nach oben" disabled={index === 0} onClick={(e) => { e.stopPropagation(); S.moveVersion(v.id, -1); }}><ChevronUp size={13} /></button>
        <button className="icon-btn-sm" title="Nach unten" onClick={(e) => { e.stopPropagation(); S.moveVersion(v.id, 1); }}><ChevronDown size={13} /></button>
        <div className="flex-1" />
        <button className="icon-btn-sm hover:text-red-400" title="Version entfernen" onClick={(e) => { e.stopPropagation(); void S.ask(`"${v.name}" aus dem Projekt entfernen?`, 'Entfernen').then((ok) => { if (ok) void S.removeVersion(v.id); }); }}><Trash2 size={13} /></button>
      </div>
    </div>
  );
}

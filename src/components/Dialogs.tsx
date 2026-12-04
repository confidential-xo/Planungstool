import { useEffect, useState, type ReactNode } from 'react';
import { X, Play, Scale, Ban, HelpCircle, AlertTriangle, Trash2, Plus, Loader2, CheckCircle2 } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import * as db from '../state/db';
import { clipLayout, finalDuration } from '../audio/render';
import { fmtTime } from '../lib/util';
import { gradeColor } from '../lib/grades';
import { versionScore } from '../lib/compose';
import type { ProjectMeta } from '../types';

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-6" onMouseDown={onClose}>
      <div className={`flex max-h-[92dvh] w-full rounded-b-none sm:max-h-[85vh] sm:rounded-b-2xl ${wide ? 'max-w-3xl' : 'max-w-lg'} flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-850 shadow-2xl`} onMouseDown={(e) => e.stopPropagation()} role="dialog">
        <div className="flex items-center justify-between border-b border-ink-700 px-5 py-3">
          <div className="text-base font-bold">{title}</div>
          <button className="icon-btn" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="sf-scroll overflow-y-auto p-4 sm:p-5" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>{children}</div>
      </div>
    </div>
  );
}

export function ResultDialog() {
  const open = useStore((s) => s.resultOpen);
  const p = useStore((s) => s.project);
  const warnings = useStore((s) => s.warnings);
  if (!open || !p?.final) return null;
  const clips = p.final.clips;
  const lay = clipLayout(clips);
  const close = () => useStore.setState({ resultOpen: false });
  const ties = lay.filter((l) => l.clip.flags.tie && !l.clip.flags.tieResolved);
  const noAlt = lay.filter((l) => l.clip.flags.noAlternative);
  const badKept = lay.filter((l) => l.clip.flags.badKept);
  const unrated = lay.filter((l) => l.clip.flags.unrated);
  const warn = warnings.filter((w) => w.severity === 'warn');
  const secName = (a: number, b: number) => p.sections.filter((s) => s.end > a + 0.5 && s.start < b - 0.5).map((s) => s.label).join(', ');
  const vName = (id: string) => p.versions.find((v) => v.id === id)?.name ?? '?';
  const select = (id: string) => { useStore.setState({ selection: { kind: 'clip', id }, rightTab: 'inspector' }); };
  return (
    <Modal title="Bester Song erstellt" onClose={close} wide>
      <div className="space-y-5 text-sm" data-testid="result-dialog">
        <div className="flex items-center gap-3 rounded-xl border border-green-500/30 bg-green-500/10 p-3">
          <CheckCircle2 className="text-green-400" />
          <div>
            <div className="font-semibold">{clips.length} Passagen aus {new Set(clips.map((c) => c.versionId)).size} Version(en) · Länge {fmtTime(finalDuration(clips), true)}</div>
            <div className="text-xs text-ink-300">Übergänge mit Crossfades ({p.settings.defaultCrossfadeMs} ms) und automatischem Pegelausgleich.</div>
          </div>
          <button className="btn ml-auto" onClick={() => { close(); void S.playFinal(0); }}><Play size={14} /> Abspielen</button>
        </div>
        <div>
          <div className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-400">Zusammensetzung</div>
          <div className="flex h-8 w-full overflow-hidden rounded-md">
            {lay.map((l) => {
              const v = p.versions.find((x) => x.id === l.clip.versionId);
              return <button key={l.clip.id} title={`${v?.name} ${fmtTime(l.start)}–${fmtTime(l.end)}`} onClick={() => { select(l.clip.id); close(); }}
                className="h-full border-r border-black/40 text-[10px] font-semibold text-black/80" style={{ width: `${(l.duration / finalDuration(clips)) * 100}%`, background: v?.color }}>{l.duration > finalDuration(clips) / 14 ? v?.name : ''}</button>;
            })}
          </div>
          <div className="overflow-x-auto"><table className="mt-2 w-full min-w-[420px] text-xs">
            <tbody>
              {lay.map((l, i) => (
                <tr key={l.clip.id} className="border-t border-ink-800">
                  <td className="py-1 font-mono text-ink-400">{fmtTime(l.start)}–{fmtTime(l.end)}</td>
                  <td>{secName(l.clip.refStart, l.clip.refEnd) || '—'}</td>
                  <td className="font-semibold">{vName(l.clip.versionId)}</td>
                  <td><span className="rounded px-1 font-bold text-white" style={{ background: gradeColor(l.clip.score) }}>{l.clip.score?.toFixed(1) ?? '–'}</span></td>
                  <td className="text-right text-ink-400">{i > 0 ? `${Math.round(l.clip.crossfade * 1000)} ms` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
        {ties.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-sky-300"><Scale size={14} /> Gleichstand – bitte entscheiden ({ties.length})</div>
            <div className="space-y-2">
              {ties.map((l) => (
                <div key={l.clip.id} className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-2" data-testid="tie">
                  <div className="text-xs text-ink-300">{secName(l.clip.refStart, l.clip.refEnd) || 'Passage'} · {fmtTime(l.start)}–{fmtTime(l.end)}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {l.clip.flags.tie!.map((vid) => {
                      const v = p.versions.find((x) => x.id === vid)!;
                      return (
                        <div key={vid} className="flex items-center gap-1 rounded-md border border-ink-600 bg-ink-900 px-1.5 py-1 text-xs">
                          <span className="h-2 w-2 rounded-full" style={{ background: v.color }} /> {v.name}
                          <span className="rounded px-1 text-white" style={{ background: gradeColor(versionScore(v, l.clip.refStart, l.clip.refEnd).mean) }}>{versionScore(v, l.clip.refStart, l.clip.refEnd).mean?.toFixed(1)}</span>
                          <button className="icon-btn-sm" title="Vorhören" onClick={() => S.previewAlternative(l.clip.id, vid)}><Play size={11} /></button>
                          <button className="btn-xs" onClick={() => S.resolveTie(l.clip.id, vid)} data-testid="tie-choose">Verwenden</button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        {noAlt.length > 0 && (
          <Issue icon={<Ban size={14} />} color="text-red-300" title={`Schlechte Passagen ohne bessere Alternative (${noAlt.length})`}
            text="Diese Stellen haben in allen Versionen Note 5 oder 6 (bzw. keine bessere Bewertung). Sie wurden NICHT entfernt."
            items={noAlt.map((l) => ({ id: l.clip.id, label: `${vName(l.clip.versionId)} · ${fmtTime(l.start)}–${fmtTime(l.end)} · ${secName(l.clip.refStart, l.clip.refEnd)}` }))} onPick={(id) => { select(id); close(); }} />
        )}
        {badKept.length > 0 && (
          <Issue icon={<AlertTriangle size={14} />} color="text-red-300" title={`Note 5/6 trotz besserer Alternative (${badKept.length})`}
            text="Diese Passagen enthalten schlecht bewertete Stellen, obwohl eine andere Version dort besser bewertet ist."
            items={badKept.map((l) => ({ id: l.clip.id, label: `${vName(l.clip.versionId)} · ${fmtTime(l.start)}–${fmtTime(l.end)}` }))} onPick={(id) => { select(id); close(); }} />
        )}
        {unrated.length > 0 && (
          <Issue icon={<HelpCircle size={14} />} color="text-ink-300" title={`Überwiegend unbewertete Passagen (${unrated.length})`}
            text="Hier lagen kaum Bewertungen vor – die Auswahl folgt der Referenz bzw. den Nachbarn."
            items={unrated.map((l) => ({ id: l.clip.id, label: `${vName(l.clip.versionId)} · ${fmtTime(l.start)}–${fmtTime(l.end)}` }))} onPick={(id) => { select(id); close(); }} />
        )}
        {warn.length > 0 && (
          <Issue icon={<AlertTriangle size={14} />} color="text-orange-300" title={`Problematische Übergänge (${warn.length})`}
            text="Bitte anhören und ggf. Schnittpunkt verschieben, Crossfade verlängern oder andere Version wählen."
            items={warn.map((w) => ({ id: clips[w.index].id, label: `${fmtTime(lay[w.index].start)} · ${vName(clips[w.index - 1].versionId)} → ${vName(clips[w.index].versionId)}: ${w.message}` }))} onPick={(id) => { select(id); close(); }} />
        )}
      </div>
    </Modal>
  );
}

function Issue({ icon, color, title, text, items, onPick }: { icon: ReactNode; color: string; title: string; text: string; items: { id: string; label: string }[]; onPick: (id: string) => void }) {
  return (
    <div>
      <div className={`mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider ${color}`}>{icon} {title}</div>
      <div className="mb-1.5 text-xs text-ink-400">{text}</div>
      <div className="space-y-1">
        {items.map((it, i) => <button key={i} className="block w-full rounded-md border border-ink-700 px-2 py-1 text-left text-xs hover:bg-ink-800" onClick={() => onPick(it.id)}>{it.label}</button>)}
      </div>
    </div>
  );
}

export function ProjectsDialog() {
  const open = useStore((s) => s.projectsOpen);
  const current = useStore((s) => s.project?.id);
  const [list, setList] = useState<ProjectMeta[] | null>(null);
  const [name, setName] = useState('');
  useEffect(() => { if (open) { void S.save().then(() => db.listProjects().then(setList)); } }, [open]);
  if (!open) return null;
  const close = () => useStore.setState({ projectsOpen: false });
  return (
    <Modal title="Projekte" onClose={close}>
      <div className="space-y-3" data-testid="projects-dialog">
        <div className="flex gap-2">
          <input className="input flex-1" placeholder="Name des neuen Projekts" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" onClick={() => void S.newProject(name || 'Neues Projekt')}><Plus size={14} /> Neu</button>
        </div>
        {!list && <Loader2 className="animate-spin" />}
        <div className="space-y-1.5">
          {list?.map((p) => (
            <div key={p.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${p.id === current ? 'border-accent bg-accent/10' : 'border-ink-700 hover:bg-ink-800'}`}>
              <button className="flex-1 text-left" onClick={() => void S.openProject(p.id)}>
                <div className="text-sm font-semibold">{p.name}</div>
                <div className="text-[11px] text-ink-400">{p.versionCount} Version(en) · zuletzt geändert {new Date(p.updatedAt).toLocaleString('de-DE')}</div>
              </button>
              <button className="icon-btn hover:text-red-400" title="Projekt löschen" onClick={async () => {
                if (!(await S.ask(`Projekt "${p.name}" inklusive Audiodateien löschen?`))) return;
                await S.deleteProjectById(p.id);
                setList(await db.listProjects());
                if (!useStore.getState().project) await S.newProject('Mein Song');
              }}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
        <div className="text-[11px] text-ink-500">{db.persistent
          ? 'Projekte werden lokal im Browser gespeichert (inkl. Audiodateien, Bewertungen, Kommentare, Struktur und finalem Song).'
          : 'Dauerhafte Speicherung ist in dieser Ansicht nicht verfügbar: Projekte bleiben nur bis zum Schließen der Seite erhalten. Exportiere den finalen Song vorher.'}</div>
      </div>
    </Modal>
  );
}

export function CommentDialog() {
  const draft = useStore((s) => s.commentDraft);
  const [text, setText] = useState('');
  useEffect(() => setText(''), [draft]);
  if (!draft) return null;
  const v = S.versionById(draft.versionId);
  const close = () => useStore.setState({ commentDraft: null });
  const submit = () => {
    if (text.trim()) {
      const id = S.addComment(draft.versionId, draft.time, text.trim());
      useStore.setState({ selection: { kind: 'comment', id }, rightTab: 'comments' });
    }
    close();
  };
  return (
    <Modal title={`Kommentar · ${v?.name ?? 'Finaler Song'} @ ${fmtTime(draft.time, true)}`} onClose={close}>
      <textarea autoFocus className="input h-28 w-full" placeholder="z. B. „Hook klingt hier deutlich besser.“" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} data-testid="comment-input" />
      <div className="mt-3 flex justify-end gap-2">
        <button className="btn" onClick={close}>Abbrechen</button>
        <button className="btn bg-accent text-white hover:bg-accent-400" onClick={submit} data-testid="comment-save">Speichern</button>
      </div>
    </Modal>
  );
}

export function Toast() {
  const t = useStore((s) => s.toast);
  useEffect(() => {
    if (!t) return;
    const h = window.setTimeout(() => { if (useStore.getState().toast === t) useStore.setState({ toast: null }); }, t.kind === 'error' ? 6000 : 3200);
    return () => window.clearTimeout(h);
  }, [t]);
  if (!t) return null;
  const cls = t.kind === 'error' ? 'border-red-500/50 bg-red-950' : t.kind === 'warn' ? 'border-orange-500/50 bg-orange-950' : 'border-ink-600 bg-ink-800';
  return <div className={`fixed bottom-6 left-1/2 z-[200] -translate-x-1/2 rounded-xl max-md:bottom-auto max-md:top-14 max-md:w-[92vw] max-md:text-center border px-4 py-2.5 text-sm shadow-2xl ${cls}`} data-testid="toast">{t.text}</div>;
}

export function ConfirmDialog() {
  const req = useStore((s) => s.confirmReq);
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); req.resolve(false); }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); req.resolve(true); }
      else e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [req]);
  if (!req) return null;
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onMouseDown={() => req.resolve(false)} data-testid="confirm-dialog">
      <div className="w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-850 p-5 shadow-2xl" role="alertdialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="mb-4 text-sm text-ink-100">{req.message}</div>
        <div className="flex justify-end gap-2">
          <button className="btn-sm" onClick={() => req.resolve(false)} data-testid="confirm-cancel">Abbrechen</button>
          <button className="btn-sm border-red-500/60 bg-red-600/80 text-white hover:bg-red-600" autoFocus onClick={() => req.resolve(true)} data-testid="confirm-ok">{req.okLabel}</button>
        </div>
      </div>
    </div>
  );
}

export function Busy() {
  const busy = useStore((s) => s.busy);
  if (!busy) return null;
  return (
    <div className="fixed right-4 top-16 z-[150] flex max-md:left-1/2 max-md:right-auto max-md:top-28 max-md:-translate-x-1/2 max-md:whitespace-nowrap items-center gap-2 rounded-xl border border-ink-600 bg-ink-850/95 px-4 py-2.5 text-sm shadow-2xl" data-testid="busy">
      <Loader2 size={16} className="animate-spin text-accent-400" /> {busy}
    </div>
  );
}

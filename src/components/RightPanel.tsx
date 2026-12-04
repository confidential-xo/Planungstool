import { useState, type ReactNode } from 'react';
import { Play, Scissors, Trash2, Merge, Check, RefreshCw, Wand2, Plus, AlertTriangle, Ban, Scale, HelpCircle } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import { MQ } from './hooks';
import { engine } from '../audio/engine';
import { GRADES, GRADE_INFO, SECTION_INFO, gradeColor } from '../lib/grades';
import { fmtTime } from '../lib/util';
import { localToRef, refToLocal } from '../lib/timemap';
import { scoreRange } from '../lib/ratings';
import { versionScore } from '../lib/compose';
import { clipLayout } from '../audio/render';
import type { Grade, Project, SectionKind, Version } from '../types';

export function RightPanel({ embedded = false }: { embedded?: boolean }) {
  const tab = useStore((s) => s.rightTab);
  const tabs: [typeof tab, string][] = [['inspector', 'Inspektor'], ['summary', 'Übersicht'], ['comments', 'Kommentare'], ['help', 'Hilfe']];
  return (
    <aside className={embedded ? 'flex min-h-0 flex-1 flex-col' : 'flex w-[340px] shrink-0 flex-col border-l border-ink-700 bg-ink-950'}>
      <div className={`flex border-b border-ink-700 ${embedded ? 'hidden' : ''}`}>
        {tabs.map(([k, l]) => (
          <button key={k} data-testid={`tab-${k}`} onClick={() => useStore.setState({ rightTab: k })}
            className={`flex-1 px-2 py-2.5 text-xs font-semibold ${tab === k ? 'border-b-2 border-accent text-white' : 'text-ink-400 hover:text-ink-200'}`}>{l}</button>
        ))}
      </div>
      <div className="sf-scroll flex-1 overflow-y-auto p-3 text-sm">
        {tab === 'inspector' && <Inspector />}
        {tab === 'summary' && <Summary />}
        {tab === 'comments' && <Comments />}
        {tab === 'help' && <Help />}
      </div>
    </aside>
  );
}

function H({ children }: { children: ReactNode }) {
  return <div className="mb-2 mt-1 text-[11px] font-semibold uppercase tracking-wider text-ink-400">{children}</div>;
}

function NumField({ label, value, onChange, step = 0.01, suffix = 's' }: { label: string; value: number; onChange: (v: number) => void; step?: number; suffix?: string }) {
  const [txt, setTxt] = useState<string | null>(null);
  return (
    <label className="flex flex-col gap-1 text-[11px] text-ink-400">
      {label}
      <div className="flex items-center gap-1">
        <input type="number" step={step} className="input w-full font-mono" value={txt ?? value.toFixed(2)}
          onChange={(e) => setTxt(e.target.value)}
          onBlur={() => { if (txt != null && txt !== '' && isFinite(Number(txt))) onChange(Number(txt)); setTxt(null); }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <span>{suffix}</span>
      </div>
    </label>
  );
}

/** aktuelle Playhead-Position in Referenzzeit */
function playheadRef(p: Project): number | null {
  const src = engine.source;
  if (src?.kind !== 'version') return null;
  const v = p.versions.find((x) => x.id === src.id);
  return v ? localToRef(v, engine.position()) : null;
}

function Inspector() {
  const sel = useStore((s) => s.selection);
  const p = useStore((s) => s.project)!;
  if (sel?.kind === 'rating') return <RatingInspector versionId={sel.versionId} id={sel.id} />;
  if (sel?.kind === 'section') return <SectionInspector id={sel.id} />;
  if (sel?.kind === 'clip') return <ClipInspector id={sel.id} />;
  if (sel?.kind === 'version') { const v = p.versions.find((x) => x.id === sel.id); if (v) return <VersionInspector v={v} />; }
  return <ProjectInspector />;
}

function RatingInspector({ versionId, id }: { versionId: string; id: string }) {
  const v = useStore((s) => s.project?.versions.find((x) => x.id === versionId));
  const r = v?.ratings.find((x) => x.id === id);
  if (!v || !r) return null;
  return (
    <div className="space-y-3" data-testid="rating-inspector">
      <H>Bewertung · {v.name}</H>
      <div className="grid grid-cols-6 gap-1">
        {GRADES.map((g) => (
          <button key={g} onClick={() => S.editRating(v.id, r.id, { grade: g as Grade })} className={`h-9 rounded-md font-bold ${r.grade === g ? 'ring-2 ring-white' : 'opacity-70 hover:opacity-100'}`}
            style={{ background: GRADE_INFO[g].color, color: GRADE_INFO[g].text }}>{g}</button>
        ))}
      </div>
      <div className="text-xs text-ink-300">{GRADE_INFO[r.grade].label}</div>
      <div className="grid grid-cols-2 gap-2">
        <NumField label="Beginn" value={r.start} onChange={(x) => S.editRating(v.id, r.id, { start: x })} />
        <NumField label="Ende" value={r.end} onChange={(x) => S.editRating(v.id, r.id, { end: x })} />
      </div>
      <div className="text-xs text-ink-400">Länge {(r.end - r.start).toFixed(2)} s · Ziehen in der Spur verschiebt, Ränder ändern die Länge.</div>
      <div className="flex flex-wrap gap-1.5">
        <button className="btn-sm" onClick={() => S.seekLocal(v.id, r.start, true)}><Play size={13} /> Abspielen</button>
        <button className="btn-sm" onClick={() => {
          const pos = engine.source?.kind === 'version' && engine.source.id === v.id ? engine.position() : (r.start + r.end) / 2;
          S.splitRatingAt(v.id, r.id, pos);
        }}><Scissors size={13} /> Teilen am Playhead</button>
        <button className="btn-sm hover:text-red-300" onClick={() => S.deleteRating(v.id, r.id)}><Trash2 size={13} /> Löschen</button>
      </div>
    </div>
  );
}

function SectionInspector({ id }: { id: string }) {
  const p = useStore((s) => s.project)!;
  const s = p.sections.find((x) => x.id === id);
  if (!s) return null;
  return (
    <div className="space-y-3" data-testid="section-inspector">
      <H>Songabschnitt</H>
      {s.suggested && <div className="rounded-md border border-sky-500/40 bg-sky-500/10 p-2 text-xs text-sky-200">Automatischer Vorschlag (Sicherheit {Math.round(s.confidence * 100)} %). Bitte prüfen und bestätigen.</div>}
      <label className="flex flex-col gap-1 text-[11px] text-ink-400">Name
        <input className="input" defaultValue={s.label} key={s.id + s.label} onBlur={(e) => e.target.value !== s.label && S.updateSection(s.id, { label: e.target.value })} data-testid="section-name" />
      </label>
      <label className="flex flex-col gap-1 text-[11px] text-ink-400">Typ
        <select className="input" value={s.kind} onChange={(e) => S.updateSection(s.id, { kind: e.target.value as SectionKind })}>
          {(Object.keys(SECTION_INFO) as SectionKind[]).map((k) => <option key={k} value={k}>{SECTION_INFO[k].label}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <NumField label="Beginn (Referenz)" value={s.start} onChange={(x) => S.updateSection(s.id, { start: x })} />
        <NumField label="Ende (Referenz)" value={s.end} onChange={(x) => S.updateSection(s.id, { end: x })} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {s.suggested && <button className="btn-sm text-green-300" onClick={() => S.updateSection(s.id, { suggested: false })}><Check size={13} /> Bestätigen</button>}
        <button className="btn-sm" onClick={() => S.seekDisplay(s.start, p.referenceId ?? undefined)}><Play size={13} /> Ab hier</button>
        <button className="btn-sm" onClick={() => { const t = playheadRef(p); S.splitSection(s.id, t != null && t > s.start && t < s.end ? t : (s.start + s.end) / 2); }}><Scissors size={13} /> Teilen</button>
        <button className="btn-sm" onClick={() => S.mergeSectionWithNext(s.id)}><Merge size={13} /> Mit nächstem verbinden</button>
        <button className="btn-sm hover:text-red-300" onClick={() => S.deleteSection(s.id)}><Trash2 size={13} /> Löschen</button>
      </div>
      <H>Bewertungen in diesem Abschnitt</H>
      <div className="space-y-1">
        {p.versions.map((v) => {
          const sc = versionScore(v, s.start, s.end);
          return (
            <div key={v.id} className="flex items-center gap-2 text-xs">
              <span className="h-2 w-2 rounded-full" style={{ background: v.color }} />
              <span className="flex-1 truncate">{v.name}</span>
              <span className="text-ink-400">{Math.round(sc.coverage * 100)} %</span>
              <span className="w-10 rounded px-1 text-center font-bold" style={{ background: gradeColor(sc.mean), color: '#fff' }}>{sc.mean?.toFixed(1) ?? '–'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ClipInspector({ id }: { id: string }) {
  const p = useStore((s) => s.project)!;
  const warnings = useStore((s) => s.warnings);
  const clips = p.final?.clips ?? [];
  const idx = clips.findIndex((c) => c.id === id);
  const c = clips[idx];
  if (!c) return null;
  const v = p.versions.find((x) => x.id === c.versionId);
  const lay = clipLayout(clips)[idx];
  const sec = p.sections.filter((s) => s.end > c.refStart && s.start < c.refEnd).map((s) => s.label).join(', ');
  const myWarn = warnings.filter((w) => w.index === idx || w.index === idx + 1);
  return (
    <div className="space-y-3" data-testid="clip-inspector">
      <H>Passage {idx + 1} im finalen Song</H>
      <div className="rounded-lg border border-ink-700 bg-ink-900 p-2 text-xs">
        <div className="flex items-center gap-2 font-semibold"><span className="h-2.5 w-2.5 rounded-full" style={{ background: v?.color }} />Quelle: {v?.name}</div>
        <div className="mt-1 text-ink-400">Final {fmtTime(lay.start, true)}–{fmtTime(lay.end, true)} · Quelle {fmtTime(c.srcStart, true)}–{fmtTime(c.srcEnd, true)}</div>
        {sec && <div className="text-ink-400">Abschnitte: {sec}</div>}
        <div className="mt-1">Note: <b style={{ color: gradeColor(c.score) }}>{c.score?.toFixed(2) ?? 'unbewertet'}</b></div>
      </div>
      {c.flags.tie && !c.flags.tieResolved && <div className="flex gap-2 rounded-md border border-sky-500/40 bg-sky-500/10 p-2 text-xs text-sky-200"><Scale size={14} className="shrink-0" />Gleichstand: mehrere Versionen sind hier gleich bewertet. Bitte unten auswählen.</div>}
      {c.flags.noAlternative && <div className="flex gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-200"><Ban size={14} className="shrink-0" />Enthält schlecht bewertete Stellen (5/6) ohne bessere Alternative. Die Passage wurde beibehalten.</div>}
      {c.flags.badKept && <div className="flex gap-2 rounded-md border border-red-500/40 bg-red-500/10 p-2 text-xs text-red-200"><AlertTriangle size={14} className="shrink-0" />Enthält Stellen mit Note 5/6, obwohl eine besser bewertete Version verfügbar ist – Schnittpunkt verschieben oder Version wechseln.</div>}
      {c.flags.unrated && <div className="flex gap-2 rounded-md border border-ink-500 bg-ink-800 p-2 text-xs text-ink-200"><HelpCircle size={14} className="shrink-0" />Überwiegend unbewertet.</div>}
      {myWarn.map((w, i) => <div key={i} className={`flex gap-2 rounded-md border p-2 text-xs ${w.severity === 'warn' ? 'border-orange-500/40 bg-orange-500/10 text-orange-200' : 'border-ink-600 text-ink-300'}`}><AlertTriangle size={14} className="shrink-0" />{w.index === idx ? 'Übergang davor' : 'Übergang danach'}: {w.message}</div>)}
      <H>Version für diese Passage</H>
      <div className="space-y-1" data-testid="clip-alternatives">
        {p.versions.map((o) => {
          const la = refToLocal(o, c.refStart), lb = refToLocal(o, c.refEnd);
          // verwendbar, wenn die Version den Großteil der Passage abdeckt (Rand wird beim Wechsel gekürzt)
          const avail = Math.min(lb, o.duration) - Math.max(la, 0) >= 0.5 * (lb - la);
          const sc = scoreRange(o.ratings, la, lb);
          const isCur = o.id === c.versionId;
          return (
            <div key={o.id} className={`flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs ${isCur ? 'border-accent bg-accent/10' : 'border-ink-700'}`}>
              <span className="h-2 w-2 rounded-full" style={{ background: o.color }} />
              <span className="flex-1 truncate">{o.name}</span>
              <span className="w-9 rounded px-1 text-center font-bold text-white" style={{ background: gradeColor(sc.mean) }}>{sc.mean?.toFixed(1) ?? '–'}</span>
              <button className="icon-btn-sm" title="Vorhören" disabled={!avail} onClick={() => S.previewAlternative(c.id, o.id)}><Play size={12} /></button>
              {isCur ? <span className="w-[62px] text-center text-[10px] text-accent-400">aktiv</span>
                : <button className="btn-xs w-[62px]" disabled={!avail} onClick={() => (c.flags.tie ? S.resolveTie(c.id, o.id) : S.setClipVersion(c.id, o.id))}>Verwenden</button>}
            </div>
          );
        })}
        {c.flags.tie && !c.flags.tieResolved && <button className="btn-xs mt-1" onClick={() => S.resolveTie(c.id, c.versionId)}>Aktuelle Version beibehalten</button>}
      </div>
      <H>Übergang & Pegel</H>
      {idx > 0 ? (
        <label className="block text-[11px] text-ink-400">Crossfade zum vorherigen Clip: <b className="text-ink-100">{Math.round(c.crossfade * 1000)} ms</b>
          <input type="range" min={0} max={2000} step={5} value={Math.round(c.crossfade * 1000)} className="w-full accent-accent"
            onChange={(e) => S.updateClip(c.id, { crossfade: Number(e.target.value) / 1000 }, false)}
            onPointerUp={(e) => S.updateClip(c.id, { crossfade: Number((e.target as HTMLInputElement).value) / 1000 })} data-testid="crossfade" />
        </label>
      ) : <div className="text-xs text-ink-400">Erster Clip – kein Crossfade.</div>}
      <label className="block text-[11px] text-ink-400">Lautstärke: <b className="text-ink-100">{c.gainDb > 0 ? '+' : ''}{c.gainDb.toFixed(1)} dB</b>
        <input type="range" min={-12} max={12} step={0.1} value={c.gainDb} className="w-full accent-accent"
          onChange={(e) => S.updateClip(c.id, { gainDb: Number(e.target.value) }, false)}
          onPointerUp={(e) => S.updateClip(c.id, { gainDb: Number((e.target as HTMLInputElement).value) })} />
      </label>
      {idx > 0 && (
        <NumField label="Schnittpunkt davor (Referenzzeit)" value={c.refStart} onChange={(t) => S.moveCutTo(idx, t)} />
      )}
      <div className="flex flex-wrap gap-1.5">
        <button className="btn-sm" onClick={() => void S.previewClip(c.id)}><Play size={13} /> Vorhören</button>
        <button className="btn-sm" onClick={() => {
          const pos = engine.source?.kind === 'final' ? engine.position() : (lay.start + lay.end) / 2;
          S.splitClipAtFinal(c.id, pos > lay.start && pos < lay.end ? pos : (lay.start + lay.end) / 2);
        }}><Scissors size={13} /> Teilen</button>
        {clips[idx + 1]?.versionId === c.versionId && <button className="btn-sm" onClick={() => S.mergeClipWithNext(c.id)}><Merge size={13} /> Mit nächstem verbinden</button>}
        <button className="btn-sm hover:text-red-300" onClick={() => void S.ask('Diese Passage aus dem finalen Song entfernen?', 'Entfernen').then((ok) => ok && S.deleteClip(c.id))}><Trash2 size={13} /> Entfernen</button>
      </div>
    </div>
  );
}

function VersionInspector({ v }: { v: Version }) {
  const p = useStore((s) => s.project)!;
  const isRef = p.referenceId === v.id;
  const a = v.alignment;
  return (
    <div className="space-y-3" data-testid="version-inspector">
      <H>Songversion</H>
      <label className="flex flex-col gap-1 text-[11px] text-ink-400">Name
        <input className="input" defaultValue={v.name} key={v.id + v.name} onBlur={(e) => e.target.value && e.target.value !== v.name && S.updateVersion(v.id, { name: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <Info k="Datei" v={v.fileName} />
        <Info k="Dauer" v={fmtTime(v.duration, true)} />
        <Info k="Tempo" v={v.analysis ? `${v.analysis.tempo.toFixed(1)} BPM` : '…'} />
        <Info k="Tonart" v={v.analysis ? `${v.analysis.key} (${Math.round(v.analysis.keyConfidence * 100)} %)` : '…'} />
        <Info k="Lautheit" v={v.analysis ? `${v.analysis.loudnessDb.toFixed(1)} dBFS RMS` : '…'} />
        <Info k="Samplerate" v={`${v.sampleRate} Hz`} />
      </div>
      <H>Synchronisierung</H>
      {isRef ? <div className="text-xs text-ink-300">Dies ist die Referenzversion. Alle anderen Versionen werden auf sie ausgerichtet; die Songstruktur bezieht sich auf ihre Zeitachse.</div> : (
        <>
          <div className="text-xs text-ink-300">
            Modus: <b>{a.mode === 'auto' ? 'Automatisch (DTW)' : 'Manuell'}</b>
            {a.mode === 'auto' && a.map && <> · Sicherheit <b className={a.confidence < 0.45 ? 'text-orange-300' : 'text-green-300'}>{Math.round(a.confidence * 100)} %</b> · Tempo-Verhältnis {(a.rate * 100).toFixed(1)} %</>}
          </div>
          {a.note && <div className="rounded-md border border-orange-500/30 bg-orange-500/10 p-2 text-xs text-orange-200">{a.note}</div>}
          <NumField label="Versatz zur Referenz (Anzeige / manuell)" value={a.offset} onChange={(x) => S.setManualOffset(v.id, x)} />
          <div className="flex flex-wrap gap-1">
            {[-1, -0.1, -0.01, 0.01, 0.1, 1].map((d) => <button key={d} className="btn-xs" onClick={() => S.setManualOffset(v.id, a.offset + d)}>{d > 0 ? '+' : ''}{d}s</button>)}
          </div>
          <div className="text-[11px] text-ink-400">Tipp: <kbd>Alt</kbd> gedrückt halten und die Spur ziehen, um sie manuell auszurichten. Eine automatische Tempozuordnung bleibt dabei erhalten und wird nur verschoben.</div>
          {a.mode === 'auto' && a.map && <button className="btn-xs" onClick={() => S.fixedOffsetOnly(v.id)}>Nur festen Versatz verwenden</button>}
          <div className="flex gap-1.5">
            <button className="btn-sm" onClick={() => void S.autoAlign(v.id)}><RefreshCw size={13} /> Automatisch synchronisieren</button>
            <button className="btn-sm" onClick={() => void S.setReference(v.id)}>Als Referenz</button>
          </div>
        </>
      )}
      <H>Bewertungen</H>
      <RatedCount versionId={v.id} n={v.ratings.length} />
      <button className="btn-sm hover:text-red-300" disabled={!v.ratings.length} onClick={() => void S.ask('Alle Bewertungen dieser Version löschen?').then((ok) => ok && S.clearAllRatings(v.id))}><Trash2 size={13} /> Alle Bewertungen löschen</button>
    </div>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return <div className="min-w-0"><div className="text-[10px] text-ink-500">{k}</div><div className="truncate text-ink-200" title={v}>{v}</div></div>;
}

function ProjectInspector() {
  const p = useStore((s) => s.project)!;
  const st = p.settings;
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-ink-700 bg-ink-900 p-3 text-xs text-ink-300">Wähle eine Bewertung, einen Abschnitt, eine Version oder eine Passage des finalen Songs, um sie hier zu bearbeiten.</div>
      <H>Songstruktur</H>
      <div className="flex flex-wrap gap-1.5">
        <button className="btn-sm" disabled={!p.referenceId} onClick={() => void S.detectStructure()}><Wand2 size={13} /> Neu erkennen</button>
        <button className="btn-sm" disabled={!p.sections.some((s) => s.suggested)} onClick={S.confirmAllSections}><Check size={13} /> Alle bestätigen</button>
        <button className="btn-sm" disabled={!p.referenceId} onClick={() => S.addSection(playheadRef(p) ?? 0)}><Plus size={13} /> Abschnitt am Playhead</button>
      </div>
      <H>Zusammenstellung</H>
      <label className="block text-[11px] text-ink-400">Wechsel-Strafe (verhindert Mikroschnitte): <b className="text-ink-100">{st.switchPenalty.toFixed(1)}</b>
        <input type="range" min={0} max={10} step={0.5} value={st.switchPenalty} className="w-full accent-accent" onChange={(e) => S.updateSettings({ switchPenalty: Number(e.target.value) })} />
      </label>
      <label className="block text-[11px] text-ink-400">Minimale Passagenlänge: <b className="text-ink-100">{st.minClipSec.toFixed(1)} s</b>
        <input type="range" min={0} max={8} step={0.5} value={st.minClipSec} className="w-full accent-accent" onChange={(e) => S.updateSettings({ minClipSec: Number(e.target.value) })} />
      </label>
      <label className="block text-[11px] text-ink-400">Standard-Crossfade: <b className="text-ink-100">{st.defaultCrossfadeMs} ms</b>
        <input type="range" min={0} max={1000} step={10} value={st.defaultCrossfadeMs} className="w-full accent-accent" onChange={(e) => S.updateSettings({ defaultCrossfadeMs: Number(e.target.value) })} />
      </label>
      <label className="flex items-center gap-2 text-xs text-ink-300"><input type="checkbox" checked={st.snapToBeats} onChange={(e) => S.updateSettings({ snapToBeats: e.target.checked })} /> Schnittpunkte auf Beats einrasten</label>
    </div>
  );
}

// ---------------------------------------------------------------- Übersicht

function Summary() {
  const p = useStore((s) => s.project)!;
  const crit = p.versions.flatMap((v) => v.ratings.filter((r) => r.grade >= 5).map((r) => ({ v, r })));
  return (
    <div className="space-y-4" data-testid="summary">
      <div>
        <H>Bewertete Zeit je Note</H>
        <table className="w-full text-xs">
          <thead><tr className="text-ink-400"><th className="text-left font-normal">Version</th>{GRADES.map((g) => <th key={g} className="font-bold" style={{ color: GRADE_INFO[g].color }}>{g}</th>)}<th className="font-normal">∅</th></tr></thead>
          <tbody>
            {p.versions.map((v) => {
              const sc = scoreRange(v.ratings, 0, v.duration);
              return (
                <tr key={v.id} className="border-t border-ink-800">
                  <td className="max-w-[80px] truncate py-1" title={v.name}>{v.name}</td>
                  {GRADES.map((g) => <td key={g} className="text-center font-mono text-ink-300" data-testid={`sec-${v.name}-${g}`}>{Math.round(sc.perGrade[g] ?? 0)}s</td>)}
                  <td className="text-center"><span className="rounded px-1 font-bold text-white" style={{ background: gradeColor(sc.mean) }}>{sc.mean?.toFixed(1) ?? '–'}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Comparison p={p} />
      <div>
        <H>Passagen mit Note 5 oder 6 ({crit.length})</H>
        {!crit.length && <div className="text-xs text-ink-500">Keine.</div>}
        <div className="space-y-1">
          {crit.map(({ v, r }) => (
            <button key={r.id} className="flex w-full items-center gap-2 rounded-md border border-ink-800 px-2 py-1 text-left text-xs hover:bg-ink-800"
              onClick={() => { S.seekLocal(v.id, r.start); useStore.setState({ selection: { kind: 'rating', versionId: v.id, id: r.id } }); }}>
              <span className="w-5 rounded text-center font-bold" style={{ background: GRADE_INFO[r.grade].color, color: GRADE_INFO[r.grade].text }}>{r.grade}</span>
              <span className="flex-1 truncate">{v.name}</span>
              <span className="font-mono text-ink-400">{fmtTime(r.start)}–{fmtTime(r.end)}</span>
            </button>
          ))}
        </div>
      </div>
      <Unrated p={p} />
    </div>
  );
}

/** Kurzbezeichnungen: gemeinsamen Präfix entfernen (z. B. „Song Version 1/2/3“ -> „1/2/3“) */
export function shortNames(names: string[]): string[] {
  if (names.length < 2) return names.map((n) => n.slice(0, 10));
  let k = 0;
  while (names.every((n) => n.length > k && n[k] === names[0][k])) k++;
  while (k > 0 && names[0][k - 1] !== ' ' && names[0][k - 1] !== '_' && names[0][k - 1] !== '-') k--;
  const out = names.map((n) => (n.slice(k) || n).slice(0, 10));
  // nicht eindeutig -> nummerieren (voller Name im Tooltip)
  return new Set(out).size === out.length ? out : names.map((_, i) => `V${i + 1}`);
}

function Comparison({ p }: { p: Project }) {
  if (!p.sections.length || !p.versions.length) return null;
  const short = shortNames(p.versions.map((v) => v.name));
  return (
    <div>
      <H>Vergleich je Songabschnitt</H>
      <div className="overflow-x-auto">
        <table className="w-full text-xs" data-testid="comparison">
          <thead><tr className="text-ink-400"><th className="text-left font-normal">Abschnitt</th>{p.versions.map((v, i) => <th key={v.id} className="px-1 font-normal" title={v.name}><span className="inline-block h-2 w-2 rounded-full" style={{ background: v.color }} /> {short[i]}</th>)}<th className="font-normal">Beste</th></tr></thead>
          <tbody>
            {p.sections.map((s) => {
              const scores = p.versions.map((v) => {
                const la = refToLocal(v, s.start), lb = refToLocal(v, s.end);
                const avail = lb > 0 && la < v.duration;
                return avail ? versionScore(v, s.start, s.end) : null;
              });
              let best = -1;
              scores.forEach((sc, i) => { if (sc?.mean != null && (best < 0 || sc.mean < scores[best]!.mean!)) best = i; });
              return (
                <tr key={s.id} className="border-t border-ink-800">
                  <td className="py-1"><span className="mr-1 inline-block h-2 w-2 rounded-sm" style={{ background: SECTION_INFO[s.kind].color }} />{s.label}</td>
                  {scores.map((sc, i) => (
                    <td key={i} className="px-1 text-center">
                      <span className={`inline-block w-8 rounded font-bold ${i === best ? 'ring-1 ring-white' : ''}`} style={{ background: gradeColor(sc?.mean), color: '#fff', opacity: sc?.mean == null ? 0.4 : 1 }}>{sc?.mean != null ? sc.mean.toFixed(1) : '–'}</span>
                    </td>
                  ))}
                  <td className="truncate text-ink-300">{best >= 0 ? p.versions[best].name : '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Unrated({ p }: { p: Project }) {
  const items: { v: Version; label: string; start: number; cov: number }[] = [];
  for (const v of p.versions) {
    if (p.sections.length) {
      for (const s of p.sections) {
        const la = Math.max(0, refToLocal(v, s.start)), lb = Math.min(v.duration, refToLocal(v, s.end));
        if (lb - la < 1) continue;
        const sc = scoreRange(v.ratings, la, lb);
        if (sc.coverage < 0.5) items.push({ v, label: s.label, start: la, cov: sc.coverage });
      }
    } else if (scoreRange(v.ratings, 0, v.duration).coverage < 0.5) items.push({ v, label: 'Gesamter Song', start: 0, cov: scoreRange(v.ratings, 0, v.duration).coverage });
  }
  return (
    <div>
      <H>Noch unbewertet ({items.length})</H>
      {!items.length && <div className="text-xs text-ink-500">Alles bewertet. 🎉</div>}
      <div className="space-y-1">
        {items.map((it, i) => (
          <button key={i} className="flex w-full items-center gap-2 rounded-md border border-ink-800 px-2 py-1 text-left text-xs hover:bg-ink-800" onClick={() => S.seekLocal(it.v.id, it.start)}>
            <span className="h-2 w-2 rounded-full" style={{ background: it.v.color }} />
            <span className="flex-1 truncate">{it.v.name} · {it.label}</span>
            <span className="text-ink-500">{Math.round(it.cov * 100)} %</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Kommentare

function Comments() {
  const p = useStore((s) => s.project)!;
  const sel = useStore((s) => s.selection);
  const list = [...p.comments].sort((a, b) => (a.versionId ?? '').localeCompare(b.versionId ?? '') || a.time - b.time);
  return (
    <div className="space-y-2" data-testid="comments">
      <button className="btn-sm" onClick={() => S.startComment()}><Plus size={13} /> Kommentar an Playhead (K)</button>
      {!list.length && <div className="text-xs text-ink-500">Noch keine Kommentare.</div>}
      {list.map((c) => {
        const v = p.versions.find((x) => x.id === c.versionId);
        const active = sel?.kind === 'comment' && sel.id === c.id;
        return (
          <div key={c.id} className={`rounded-lg border p-2 ${active ? 'border-accent bg-ink-800' : 'border-ink-700 bg-ink-900'}`} data-testid="comment">
            <button className="flex w-full items-center gap-2 text-left text-[11px] text-ink-400" onClick={() => {
              useStore.setState({ selection: { kind: 'comment', id: c.id } });
              if (v) S.seekLocal(v.id, c.time); else void S.seekFinal(c.time);
            }}>
              <span className="h-2 w-2 rounded-full" style={{ background: v?.color ?? '#c4b5fd' }} />
              <span className="flex-1 truncate">{v?.name ?? 'Finaler Song'}</span>
              <span className="font-mono">{fmtTime(c.time, true)}</span>
            </button>
            <textarea className="input mt-1 h-14 w-full resize-none text-xs" defaultValue={c.text} key={c.id + c.text}
              onBlur={(e) => e.target.value !== c.text && S.updateComment(c.id, { text: e.target.value })} />
            <div className="mt-1 flex justify-end"><button className="icon-btn-sm hover:text-red-400" onClick={() => S.deleteComment(c.id)} title="Löschen"><Trash2 size={12} /></button></div>
          </div>
        );
      })}
    </div>
  );
}

function Help() {
  const touch = typeof window !== 'undefined' && window.matchMedia(MQ).matches;
  const touchRows: [string, string][] = [
    ['Tippen in Spur', 'An diese Stelle springen'], ['Wischen', 'Zeitleiste scrollen'], ['Zwei Finger', 'Zoomen'],
    ['1 – 6 antippen', 'Bewertung ab aktueller Position starten'], ['Ende', 'Laufende Bewertung beenden'],
    ['A⇄B', 'A/B-Wechsel an gleicher Songstelle'],
    ['Fläche antippen', 'Bewertung/Abschnitt/Passage auswählen, dann ziehen (Ränder = Länge)'],
    ['„Bereich“', 'Mit dem Finger einen Bereich wählen, dann Note antippen'],
    ['„Ausrichten“', 'Spur mit dem Finger verschieben'], ['⋮ Menü', 'Hochladen, Projekte, Speichern, Export'],
  ];
  if (touch) return (
    <div className="space-y-3">
      <H>Bedienung am Handy</H>
      <table className="w-full text-xs">
        <tbody>{touchRows.map(([k, d]) => <tr key={k} className="border-t border-ink-800"><td className="whitespace-nowrap py-2 pr-2 font-semibold text-ink-100">{k}</td><td className="text-ink-300">{d}</td></tr>)}</tbody>
      </table>
      <div className="text-[11px] text-ink-500">Tipp: Das Handy nicht stumm schalten bzw. Lautstärke prüfen. Viele lange Versionen brauchen viel Arbeitsspeicher; am Handy sind 2–4 Versionen ideal.</div>
    </div>
  );
  const rows: [string, string][] = [
    ['Leertaste', 'Play / Pause'], ['1 – 6', 'Bewertung ab aktueller Position starten'], ['0', 'Laufende Bewertung beenden'],
    ['Tab', 'A/B-Wechsel an gleicher Songstelle'], ['← / →', '5 s zurück / vor (mit Shift: 1 s)'], ['↑ / ↓', 'Vorherige / nächste Version'],
    ['Pos1', 'Zum Anfang'], ['K', 'Kommentar hinzufügen'], ['F', 'Finalen Song abspielen'], ['+ / −', 'Zoom'],
    ['Entf', 'Auswahl löschen'], ['Strg+Z / Strg+Umschalt+Z', 'Rückgängig / Wiederholen'], ['Strg+S', 'Speichern'],
    ['Alt + Ziehen', 'Spur manuell ausrichten'], ['Shift + Ziehen', 'Bereich wählen (dann 1–6)'], ['Strg + Mausrad', 'Zoom an Mausposition'],
  ];
  return (
    <div className="space-y-3">
      <H>Tastenkürzel</H>
      <table className="w-full text-xs">
        <tbody>{rows.map(([k, d]) => <tr key={k} className="border-t border-ink-800"><td className="py-1.5 pr-2"><kbd>{k}</kbd></td><td className="text-ink-300">{d}</td></tr>)}</tbody>
      </table>
      <H>So funktioniert es</H>
      <ol className="list-decimal space-y-1 pl-4 text-xs text-ink-300">
        <li>Mehrere MP3-Versionen desselben Songs hochladen.</li>
        <li>SongFusion erkennt Tempo, Tonart und Struktur und synchronisiert alle Versionen auf die Referenz.</li>
        <li>Version abspielen und mit 1–6 bewerten. Eine Note gilt bis zur nächsten Taste bzw. bis Pause/Ende.</li>
        <li>„Besten Song erstellen“ kombiniert die am besten bewerteten Passagen mit Crossfades und Pegelausgleich.</li>
        <li>Im finalen Song Passagen ersetzen, Schnitte verschieben, Crossfades einstellen und als MP3/WAV exportieren.</li>
      </ol>
      <div className="text-[11px] text-ink-500">Alle Daten bleiben lokal im Browser (IndexedDB). Es werden keine Audiodateien übertragen.</div>
    </div>
  );
}

function RatedCount({ versionId, n }: { versionId: string; n: number }) {
  const liveHere = useStore((s) => s.live?.versionId === versionId);
  const c = n + (liveHere ? 1 : 0);
  return <div className="text-xs text-ink-300">{c} {c === 1 ? 'Passage' : 'Passagen'} bewertet{liveHere ? ' (eine läuft noch)' : ''}</div>;
}

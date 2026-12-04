import { Pause, Play, Square, SkipBack, Rewind, FastForward, ZoomIn, ZoomOut, ArrowLeftRight, MessageSquarePlus, Maximize2, Crosshair } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import { useView, geometryOf } from '../state/view';
import { useEngine, usePosition } from './hooks';
import { engine } from '../audio/engine';
import { GRADES, GRADE_INFO } from '../lib/grades';
import { fmtTime, clamp } from '../lib/util';
import type { Grade } from '../types';

export function PlayerBar() {
  const project = useStore((s) => s.project)!;
  const activeId = useStore((s) => s.activeVersionId);
  const live = useStore((s) => s.live);
  const follow = useView((s) => s.follow);
  const eng = useEngine();
  const pos = usePosition();
  const dur = engine.duration();
  const pps = project.settings.pxPerSec;
  const [a, b] = project.settings.abPair;
  const sourceLabel = eng.source?.kind === 'final' ? 'Finaler Song' : S.versionById(eng.source?.kind === 'version' ? eng.source.id : activeId)?.name ?? '—';

  const zoom = (f: number) => {
    const view = useView.getState();
    const center = (view.scrollLeft + view.viewport / 2) / pps;
    const next = clamp(pps * f, 2, 600);
    S.updateSettings({ pxPerSec: next });
    requestAnimationFrame(() => useView.setState({ scrollLeft: Math.max(0, center * next - view.viewport / 2) }));
  };
  const fit = () => {
    const p = useStore.getState().project!;
    const g = geometryOf(p);
    const next = clamp(useView.getState().viewport / (g.tEnd - g.t0), 2, 600);
    S.updateSettings({ pxPerSec: next });
    useView.setState({ scrollLeft: 0 });
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-ink-700 bg-ink-850 px-3 py-2" data-testid="player">
      {/* Transport */}
      <div className="flex items-center gap-1">
        <button className="icon-btn" title="Zum Anfang (Pos1)" onClick={() => { S.closeLive(); engine.seek(0); }}><SkipBack size={16} /></button>
        <button className="icon-btn" title="5 s zurück (←)" onClick={() => S.nudge(-5)}><Rewind size={16} /></button>
        <button className="flex h-11 w-11 items-center justify-center rounded-full bg-accent text-white shadow-lg shadow-accent/30 transition hover:bg-accent-400 active:scale-95" title="Play/Pause (Leertaste)" data-testid="play" onClick={() => S.togglePlay()}>
          {eng.playing ? <Pause size={20} /> : <Play size={20} className="ml-0.5" />}
        </button>
        <button className="icon-btn" title="Stopp" onClick={() => S.stop()}><Square size={14} /></button>
        <button className="icon-btn" title="5 s vor (→)" onClick={() => S.nudge(5)}><FastForward size={16} /></button>
      </div>
      <div className="min-w-[150px]">
        <div className="font-mono text-lg leading-none text-ink-100" data-testid="time">{fmtTime(pos, true)} <span className="text-sm text-ink-400">/ {fmtTime(dur, true)}</span></div>
        <div className="mt-0.5 truncate text-[11px] text-ink-400">▶ {sourceLabel}</div>
      </div>
      {/* Version & A/B */}
      <div className="flex items-center gap-1.5 text-xs">
        <select className="input-sm max-w-[150px]" value={activeId ?? ''} onChange={(e) => S.setActiveVersion(e.target.value)} title="Aktive Version">
          {project.versions.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <div className="flex items-center gap-1 rounded-lg border border-ink-600 bg-ink-900 px-1.5 py-1">
          <span className="font-bold text-ink-300">A</span>
          <select className="input-xs" value={a ?? ''} onChange={(e) => S.setAbPair(0, e.target.value || null)}>
            <option value="">auto</option>
            {project.versions.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <button className="rounded-md bg-ink-700 px-2 py-1 font-semibold text-white hover:bg-accent" title="A/B wechseln an gleicher Songstelle (Tab)" onClick={() => S.abToggle()} data-testid="ab">
            <ArrowLeftRight size={13} />
          </button>
          <span className="font-bold text-ink-300">B</span>
          <select className="input-xs" value={b ?? ''} onChange={(e) => S.setAbPair(1, e.target.value || null)}>
            <option value="">auto</option>
            {project.versions.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </div>
      </div>
      {/* Bewertung */}
      <div className="flex items-center gap-1.5" data-testid="rating-buttons">
        {GRADES.map((g) => (
          <button key={g} onClick={() => S.rate(g as Grade)} title={`${g} – ${GRADE_INFO[g].label} (Taste ${g})`}
            className={`relative h-11 w-12 rounded-lg text-lg font-black shadow-md transition hover:-translate-y-0.5 hover:brightness-110 active:translate-y-0 ${live?.grade === g ? 'ring-2 ring-white ring-offset-2 ring-offset-ink-850' : ''}`}
            style={{ background: GRADE_INFO[g].color, color: GRADE_INFO[g].text }}>
            {g}
          </button>
        ))}
        <button className="h-11 rounded-lg border border-ink-600 px-2 text-[11px] leading-tight text-ink-300 hover:bg-ink-700" title="Laufende Bewertung beenden (Taste 0)" onClick={() => S.closeLive()}>
          Ende<br /><span className="text-ink-500">0</span>
        </button>
        <div className="ml-1 hidden w-[120px] text-[11px] leading-tight text-ink-400 xl:block">
          {live ? <span style={{ color: GRADE_INFO[live.grade].color }}>● Note {live.grade} läuft seit {fmtTime(live.start, true)}</span> : 'Während der Wiedergabe 1–6 drücken'}
        </div>
      </div>
      <button className="btn-sm" onClick={() => S.startComment()} title="Kommentar an aktueller Position (K)"><MessageSquarePlus size={14} /> Kommentar</button>
      {/* Zoom */}
      <div className="ml-auto flex items-center gap-1">
        <button className={`icon-btn ${follow ? 'text-accent-400' : ''}`} title="Playhead folgen" onClick={() => useView.setState({ follow: !follow })}><Crosshair size={15} /></button>
        <button className="icon-btn" title="Verkleinern (−)" onClick={() => zoom(1 / 1.5)}><ZoomOut size={16} /></button>
        <input type="range" min={0} max={100} value={Math.round((Math.log(pps / 2) / Math.log(300)) * 100)} className="w-24 accent-accent"
          onChange={(e) => { const next = 2 * Math.pow(300, Number(e.target.value) / 100); S.updateSettings({ pxPerSec: next }); }} title="Zoom" />
        <button className="icon-btn" title="Vergrößern (+)" onClick={() => zoom(1.5)}><ZoomIn size={16} /></button>
        <button className="icon-btn" title="Alles anzeigen" onClick={fit}><Maximize2 size={14} /></button>
      </div>
    </div>
  );
}

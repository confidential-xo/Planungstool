import { Pause, Play, Square, SkipBack, Rewind, FastForward, ZoomIn, ZoomOut, ArrowLeftRight, MessageSquarePlus, Maximize2, Crosshair, BoxSelect, MoveHorizontal } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import { useView, geometryOf } from '../state/view';
import { useEngine, usePosition, useIsMobile } from './hooks';
import { engine } from '../audio/engine';
import { GRADES, GRADE_INFO } from '../lib/grades';
import { fmtTime, clamp } from '../lib/util';
import type { Grade } from '../types';

export function PlayerBar() {
  return useIsMobile() ? <MobilePlayerBar /> : <DesktopPlayerBar />;
}

function fitAll() {
  const p = useStore.getState().project!;
  const g = geometryOf(p);
  const next = clamp(useView.getState().viewport / (g.tEnd - g.t0), 2, 600);
  S.updateSettings({ pxPerSec: next });
  useView.setState({ scrollLeft: 0 });
}

/** Handy-Variante: große Transport- und Notenknöpfe, Modi statt Tastenkürzel */
function MobilePlayerBar() {
  const project = useStore((s) => s.project)!;
  const activeId = useStore((s) => s.activeVersionId);
  const live = useStore((s) => s.live);
  const mode = useView((s) => s.mode);
  const eng = useEngine();
  const pos = usePosition();
  const dur = engine.duration();
  const sourceLabel = eng.source?.kind === 'final' ? 'Finaler Song' : S.versionById(eng.source?.kind === 'version' ? eng.source.id : activeId)?.name ?? '—';
  const setMode = (m: 'range' | 'align') => useView.setState({ mode: mode === m ? 'normal' : m });
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-ink-700 bg-ink-850 px-2 py-2" data-testid="player">
      <div className="flex w-full items-center gap-1 sm:w-auto sm:min-w-[300px] sm:flex-1">
        <button className="icon-btn landscape:hidden" aria-label="Zum Anfang" onClick={() => { S.closeLive(); engine.seek(0); }}><SkipBack size={18} /></button>
        <button className="icon-btn" aria-label="5 s zurück" onClick={() => S.nudge(-5)}><Rewind size={18} /></button>
        <button className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-accent text-white shadow-lg shadow-accent/30 active:scale-95" aria-label="Play/Pause" data-testid="play"
          onClick={() => { if (engine.source?.kind === 'final') void S.toggleFinal(); else S.togglePlay(); }}>
          {eng.playing ? <Pause size={22} /> : <Play size={22} className="ml-0.5" />}
        </button>
        <button className="icon-btn" aria-label="5 s vor" onClick={() => S.nudge(5)}><FastForward size={18} /></button>
        <div className="min-w-0 flex-1 overflow-hidden pl-1">
          <div className="whitespace-nowrap font-mono text-sm leading-none text-ink-100" data-testid="time">{fmtTime(pos, true)} <span className="text-xs text-ink-400">/ {fmtTime(dur)}</span></div>
          <div className="mt-0.5 truncate text-[11px] text-ink-400">▶ {sourceLabel}</div>
        </div>
        <button className="flex h-10 items-center gap-1 rounded-lg bg-ink-700 px-3 text-xs font-bold text-white active:bg-accent" aria-label="A/B wechseln" onClick={() => S.abToggle()} data-testid="ab">
          A<ArrowLeftRight size={13} />B
        </button>
      </div>
      <div className="order-3 flex w-full items-center gap-1.5">
        <select className="input-sm h-10 min-w-0 flex-1 landscape:h-9" value={activeId ?? ''} onChange={(e) => S.setActiveVersion(e.target.value)} aria-label="Aktive Version">
          {!project.versions.length && <option value="">Keine Version</option>}
          {project.versions.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <button className={`flex h-10 items-center gap-1 rounded-lg border px-2 text-xs landscape:h-9 ${mode === 'range' ? 'border-accent bg-accent text-white' : 'border-ink-600 text-ink-200'}`} onClick={() => setMode('range')} aria-pressed={mode === 'range'} data-testid="mode-range">
          <BoxSelect size={15} /> <span className="landscape:hidden">Bereich</span>
        </button>
        <button className={`flex h-10 items-center gap-1 rounded-lg border px-2 text-xs landscape:h-9 ${mode === 'align' ? 'border-accent bg-accent text-white' : 'border-ink-600 text-ink-200'}`} onClick={() => setMode('align')} aria-pressed={mode === 'align'} data-testid="mode-align">
          <MoveHorizontal size={15} /> <span className="landscape:hidden">Ausrichten</span>
        </button>
        <button className="icon-btn border border-ink-600" aria-label="Kommentar" onClick={() => S.startComment()}><MessageSquarePlus size={16} /></button>
        <button className="icon-btn border border-ink-600" aria-label="Alles anzeigen" onClick={fitAll}><Maximize2 size={15} /></button>
      </div>
      <div className="order-2 grid w-full grid-cols-7 gap-1.5 sm:w-[380px]" data-testid="rating-buttons">
        {GRADES.map((g) => (
          <button key={g} onClick={() => S.rate(g as Grade)} aria-label={`Note ${g} – ${GRADE_INFO[g].label}`}
            className={`h-12 rounded-lg text-xl landscape:h-11 font-black shadow-md active:scale-95 ${live?.grade === g ? 'ring-2 ring-white ring-offset-2 ring-offset-ink-850' : ''}`}
            style={{ background: GRADE_INFO[g].color, color: GRADE_INFO[g].text }}>
            {g}
          </button>
        ))}
        <button className="h-12 rounded-lg border border-ink-600 text-xs landscape:h-11 text-ink-200 active:bg-ink-700" aria-label="Laufende Bewertung beenden" onClick={() => S.closeLive()}>Ende</button>
      </div>
      {mode !== 'normal' && (
        <div className="order-4 w-full text-center text-[11px] text-accent-400">
          {mode === 'range' ? 'Bereich: in einer Spur mit dem Finger ziehen, dann Note antippen.' : 'Ausrichten: Spur mit dem Finger verschieben (Referenz bleibt fest).'}
        </div>
      )}
    </div>
  );
}

function DesktopPlayerBar() {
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
  const fit = fitAll;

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

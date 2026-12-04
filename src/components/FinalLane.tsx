import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPE } from 'react';
import { AlertTriangle, HelpCircle, Pause, Play, Scale, Sparkles, Ban, ChevronDown, ChevronUp } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import { useView, useGeometry } from '../state/view';
import { engine } from '../audio/engine';
import { clipLayout, finalDuration } from '../audio/render';
import { Waveform } from './Waveform';
import { startDrag } from './Timeline';
import { fmtTime } from '../lib/util';
import { gradeColor } from '../lib/grades';
import { useEngine, useIsMobile, onTap } from './hooks';

const LANE_H = 84;
const LANE_H_MOBILE = 64;

export function FinalLane() {
  const project = useStore((s) => s.project)!;
  const finalBuffer = useStore((s) => s.finalBuffer);
  const warnings = useStore((s) => s.warnings);
  const selection = useStore((s) => s.selection);
  const { t0, pps, width } = useGeometry();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [cutDrag, setCutDrag] = useState<{ i: number; dt: number } | null>(null);
  const eng = useEngine();
  const tick = useStore((s) => s.bufferTick);
  const clips = project.final?.clips ?? [];
  const lay = clipLayout(clips);
  const total = finalDuration(clips);
  const isFinalPlaying = eng.playing && eng.source?.kind === 'final';
  const mobile = useIsMobile();
  // Querformat am Handy: finalen Song zunächst eingeklappt, damit die Spuren Platz haben
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches);
  const LH = mobile ? LANE_H_MOBILE : LANE_H;

  // Render bei Änderungen (entprellt)
  useEffect(() => {
    if (!clips.length) return;
    const t = window.setTimeout(() => void S.ensureFinalBuffer(), 250);
    return () => window.clearTimeout(t);
  }, [project.final, tick]);

  useLayoutEffect(() => {
    const el = scrollRef.current!;
    el.scrollLeft = useView.getState().scrollLeft;
    const onScroll = () => { if (Math.abs(useView.getState().scrollLeft - el.scrollLeft) > 1) useView.setState({ scrollLeft: el.scrollLeft }); };
    el.addEventListener('scroll', onScroll, { passive: true });
    const unsub = useView.subscribe((s) => { if (Math.abs(el.scrollLeft - s.scrollLeft) > 1) el.scrollLeft = s.scrollLeft; });
    return () => { el.removeEventListener('scroll', onScroll); unsub(); };
  }, []);

  const x = (t: number) => (t - t0) * pps;

  const onBgDown = (e: RPE<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = t0 + (e.clientX - rect.left) / pps;
    if (t < 0 || t > total) return;
    if (e.pointerType === 'touch') onTap(e, () => void S.seekFinal(t));
    else void S.seekFinal(t);
  };

  const beginCut = (e: RPE, i: number) => {
    e.stopPropagation();
    startDrag(e, (dx) => setCutDrag({ i, dt: dx / pps }), (dx, _ev, cancelled) => {
      setCutDrag(null);
      if (!cancelled && Math.abs(dx) > 1) S.moveCutTo(i, clips[i].refStart + dx / pps);
    });
  };

  const warnByIndex = new Map<number, typeof warnings>();
  for (const w of warnings) warnByIndex.set(w.index, [...(warnByIndex.get(w.index) ?? []), w]);

  return (
    <div className="flex shrink-0 flex-col border-t border-ink-700 bg-ink-950" data-testid="final-lane">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-xs">
        {mobile && clips.length > 0 ? (
          <button className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-ink-200" onClick={() => setCollapsed((c) => !c)} aria-expanded={!collapsed} data-testid="final-toggle">
            <Sparkles size={14} className="text-accent-400" /> Finaler Song {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        ) : (
          <span className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-ink-200"><Sparkles size={14} className="text-accent-400" /> Finaler Song</span>
        )}
        {clips.length > 0 ? (
          <>
            <button className="btn-sm" onClick={() => void S.toggleFinal()} data-testid="play-final">
              {isFinalPlaying ? <Pause size={13} /> : <Play size={13} />} {isFinalPlaying ? 'Pause' : 'Final abspielen'}
            </button>
            <span className="font-mono text-ink-300">{fmtTime(total, true)} · {clips.length} {clips.length === 1 ? 'Passage' : 'Passagen'}</span>
            {warnings.filter((w) => w.severity === 'warn').length > 0 && (
              <button className="flex items-center gap-1 text-orange-300 hover:underline" onClick={() => useStore.setState({ resultOpen: true })}>
                <AlertTriangle size={13} /> {warnings.filter((w) => w.severity === 'warn').length}{mobile ? '' : ' Übergangswarnung(en)'}
              </button>
            )}
            <button className="text-ink-300 hover:text-white hover:underline" onClick={() => useStore.setState({ resultOpen: true })}>{mobile ? 'Bericht' : 'Ergebnisbericht'}</button>
            <span className="ml-auto flex items-center gap-2 text-ink-400">
              {mobile ? 'Fade' : 'Crossfade alle'}
              <select className="input-sm" value={project.settings.defaultCrossfadeMs} onChange={(e) => S.setAllCrossfades(Number(e.target.value) / 1000)}>
                {[0, 10, 30, 60, 80, 120, 200, 400, 800].map((ms) => <option key={ms} value={ms}>{ms} ms</option>)}
              </select>
            </span>
          </>
        ) : (
          <span className="text-ink-400">{mobile ? 'Noch nicht erstellt – bewerten, dann „Erstellen“.' : 'Noch nicht erstellt – bewerte die Versionen und klicke auf „Besten Song erstellen“.'}</span>
        )}
      </div>
      <div ref={scrollRef} className={`sf-scroll relative overflow-x-auto overflow-y-hidden overscroll-contain ${mobile && (!clips.length || collapsed) ? 'hidden' : ''}`} style={{ height: LH + 14, touchAction: 'pan-x' }}>
        <div className="relative" style={{ width, height: LH }}>
          <div className="absolute inset-0" onPointerDown={onBgDown} />
          {lay.map((it, i) => {
            const v = S.versionById(it.clip.versionId);
            const sel = selection?.kind === 'clip' && selection.id === it.clip.id;
            let start = it.start, dur = it.duration;
            if (cutDrag) {
              if (cutDrag.i === i) { start += cutDrag.dt; dur -= cutDrag.dt; }
              if (cutDrag.i === i + 1) dur += cutDrag.dt;
            }
            const f = it.clip.flags;
            return (
              <div key={it.clip.id} data-testid="final-clip" data-version={v?.name}
                className={`absolute top-1 bottom-1 cursor-pointer overflow-hidden rounded-md border ${sel ? 'border-white ring-2 ring-white/70 z-[2]' : 'border-black/40'}`}
                style={{ left: x(start), width: Math.max(2, dur * pps - 1), background: `${v?.color ?? '#666'}33` }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  const pick = () => useStore.setState({ selection: { kind: 'clip', id: it.clip.id }, rightTab: 'inspector' });
                  if (e.pointerType === 'touch') onTap(e, pick); else pick();
                }}
                onDoubleClick={() => void S.previewClip(it.clip.id)}
                title={`${v?.name} · ${fmtTime(it.clip.srcStart, true)}–${fmtTime(it.clip.srcEnd, true)} (Quelle)\nDoppelklick: vorhören`}>
                <div className="absolute left-0 right-0 top-0 h-1" style={{ background: v?.color }} />
                <div className="absolute bottom-0 left-0 right-0 h-1" style={{ background: gradeColor(it.clip.score) }} />
                {it.clip.crossfade > 0 && i > 0 && (
                  <div className="pointer-events-none absolute top-0 h-full" style={{ left: 0, width: Math.max(2, (it.clip.crossfade / 2) * pps), background: 'linear-gradient(90deg, rgba(255,255,255,0.35), transparent)' }} />
                )}
                <div className="relative z-[1] flex items-center gap-1 px-1.5 pt-1.5 text-[10px] font-semibold text-white drop-shadow">
                  <span className="truncate">{v?.name ?? '?'}</span>
                  {it.clip.score != null && <span className="rounded px-1" style={{ background: gradeColor(it.clip.score) }}>{it.clip.score.toFixed(1)}</span>}
                  {f.tie && !f.tieResolved && <Scale size={11} className="text-sky-300" aria-label="Gleichstand" />}
                  {f.noAlternative && <Ban size={11} className="text-red-400" aria-label="keine bessere Alternative" />}
                  {f.badKept && <AlertTriangle size={11} className="text-red-300" aria-label="Note 5/6 trotz Alternative" />}
                  {f.unrated && <HelpCircle size={11} className="text-ink-300" aria-label="unbewertet" />}
                </div>
              </div>
            );
          })}
          {finalBuffer && <div className="pointer-events-none absolute inset-0 opacity-80"><Waveform versionId="__final" origin={0} t0={t0} pps={pps} height={LH} color="#c4b5fd" buffer={finalBuffer} /></div>}
          {/* Schnittpunkte */}
          {lay.slice(1).map((it, k) => {
            const i = k + 1;
            const ws = warnByIndex.get(i);
            const hasWarn = ws?.some((w) => w.severity === 'warn');
            const xx = x(it.start + (cutDrag?.i === i ? cutDrag.dt : 0));
            return (
              <div key={'cut' + it.clip.id} className={`group absolute top-0 z-[3] h-full ${mobile ? 'w-6' : 'w-3'} -translate-x-1/2 cursor-ew-resize`} style={{ left: xx, touchAction: 'none' }} onPointerDown={(e) => beginCut(e, i)}
                title={`Schnittpunkt verschieben${ws ? '\n' + ws.map((w) => '• ' + w.message).join('\n') : ''}`}>
                <div className={`mx-auto h-full w-0.5 ${hasWarn ? 'bg-orange-400' : 'bg-white/60'} group-hover:bg-white`} />
                {ws && (
                  <AlertTriangle size={13} className={`absolute -top-0.5 left-1/2 -translate-x-1/2 ${hasWarn ? 'text-orange-400' : 'text-sky-300'}`} />
                )}
              </div>
            );
          })}
          <FinalPlayhead t0={t0} pps={pps} />
        </div>
      </div>
    </div>
  );
}

function FinalPlayhead({ t0, pps }: { t0: number; pps: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = ref.current;
      if (el) {
        if (engine.source?.kind === 'final') {
          el.style.display = 'block';
          const xx = (engine.position() - t0) * pps;
          el.style.transform = `translateX(${xx}px)`;
          const view = useView.getState();
          if (engine.playing && view.follow && (xx < view.scrollLeft || xx > view.scrollLeft + view.viewport - 40)) useView.setState({ scrollLeft: Math.max(0, xx - view.viewport * 0.15) });
        } else el.style.display = 'none';
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [t0, pps]);
  return <div ref={ref} className="pointer-events-none absolute bottom-0 left-0 top-0 z-[4] w-px bg-white shadow-[0_0_6px_white]" />;
}


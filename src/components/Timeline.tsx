import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPE } from 'react';
import { MessageSquare, Star } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';
import { useView, useGeometry, geometryOf } from '../state/view';
import { engine } from '../audio/engine';
import { Waveform } from './Waveform';
import { useIsMobile, onTap } from './hooks';
import { Upload } from 'lucide-react';
import { GRADE_INFO, SECTION_INFO, gradeColor } from '../lib/grades';
import { fmtTime, clamp } from '../lib/util';
import { localToRef, refToLocal } from '../lib/timemap';
import { clipLayout } from '../audio/render';
import type { Rating, Section, Version } from '../types';

export const RULER_H = 26;
export const SECTION_H = 34;
export const TRACK_H = 92;

/** Startet eine Zeiger-Drag-Operation; onMove erhält die Pixel-Differenz */
export function startDrag(e: RPE, onMove: (dx: number, ev: PointerEvent) => void, onUp?: (dx: number, ev: PointerEvent, cancelled: boolean) => void) {
  const x0 = e.clientX, id = e.pointerId;
  const move = (ev: PointerEvent) => { if (ev.pointerId === id) onMove(ev.clientX - x0, ev); };
  const finish = (ev: PointerEvent, cancelled: boolean) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    onUp?.(cancelled ? 0 : ev.clientX - x0, ev, cancelled);
  };
  const up = (ev: PointerEvent) => finish(ev, false);
  const cancel = (ev: PointerEvent) => finish(ev, true);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
}

/** Touch-Aktion: ausgewählte/aktive Elemente sind ziehbar, sonst scrollt die Zeitleiste */
const ta = (draggable: boolean) => ({ touchAction: draggable ? 'none' : 'pan-x pan-y' } as const);

export function Timeline() {
  const project = useStore((s) => s.project)!;
  const geo = useGeometry();
  const scrollRef = useRef<HTMLDivElement>(null);
  const visible = project.versions.filter((v) => v.visible);

  // Scroll/Viewport mit View-Store synchronisieren
  useLayoutEffect(() => {
    const el = scrollRef.current!;
    const onScroll = () => useView.setState({ scrollLeft: el.scrollLeft });
    const ro = new ResizeObserver(() => useView.setState({ viewport: el.clientWidth }));
    ro.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    useView.setState({ viewport: el.clientWidth });
    const unsub = useView.subscribe((s) => { if (Math.abs(el.scrollLeft - s.scrollLeft) > 1) el.scrollLeft = s.scrollLeft; });
    return () => { ro.disconnect(); el.removeEventListener('scroll', onScroll); unsub(); };
  }, []);

  // Zoom mit Strg/Cmd + Mausrad um die Mausposition
  useEffect(() => {
    const el = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const p = useStore.getState().project!;
      const pps = p.settings.pxPerSec;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const tAtMouse = (el.scrollLeft + mx) / pps;
      const next = clamp(pps * Math.pow(1.0015, -e.deltaY), 2, 600);
      S.updateSettings({ pxPerSec: next });
      requestAnimationFrame(() => { el.scrollLeft = tAtMouse * next - mx; });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    // Pinch-Zoom mit zwei Fingern
    let pinch: { d0: number; pps0: number; mx: number; tMid: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onTs = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const pps0 = useStore.getState().project!.settings.pxPerSec;
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - el.getBoundingClientRect().left;
      pinch = { d0: Math.max(10, dist(e.touches)), pps0, mx, tMid: (el.scrollLeft + mx) / pps0 };
    };
    const onTm = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const next = clamp(pinch.pps0 * dist(e.touches) / pinch.d0, 2, 600);
      const pin = pinch;
      S.updateSettings({ pxPerSec: next });
      requestAnimationFrame(() => { el.scrollLeft = pin.tMid * next - pin.mx; });
    };
    const onTe = (e: TouchEvent) => { if (e.touches.length < 2) pinch = null; };
    el.addEventListener('touchstart', onTs, { passive: true });
    el.addEventListener('touchmove', onTm, { passive: false });
    el.addEventListener('touchend', onTe);
    el.addEventListener('touchcancel', onTe);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTs);
      el.removeEventListener('touchmove', onTm);
      el.removeEventListener('touchend', onTe);
      el.removeEventListener('touchcancel', onTe);
    };
  }, []);

  return (
    <div ref={scrollRef} className="sf-scroll relative h-full overflow-auto overscroll-contain bg-ink-900" style={{ touchAction: 'pan-x pan-y' }} data-testid="timeline">
      <div className="relative" style={{ width: geo.width, minHeight: '100%' }}>
        <div className="sticky top-0 z-20 bg-ink-900/95 backdrop-blur">
          <Ruler />
          <SectionLane />
        </div>
        {visible.map((v) => <TrackLane key={v.id} v={v} />)}
        {!project.versions.length && <EmptyHint />}
        {project.versions.length > 0 && !visible.length && (
          <div className="p-8 text-sm text-ink-400">Alle Spuren ausgeblendet – über das Auge in der linken Liste einblenden.</div>
        )}
        <MainPlayhead />
      </div>
    </div>
  );
}

function EmptyHint() {
  const mobile = useIsMobile();
  const fileRef = useRef<HTMLInputElement>(null);
  const vp = useView((s) => s.viewport);
  return (
    <div className="sticky left-0 flex h-[280px] flex-col items-center justify-center gap-3 px-4 text-center text-ink-300" style={{ width: Math.min(vp, 900) }}>
      <div className="text-lg font-semibold text-ink-100">Lade mehrere Versionen desselben Songs hoch</div>
      <div className="max-w-md text-sm">{mobile
        ? <>MP3-Dateien auswählen. Danach abspielen und mit den Notenknöpfen <b>1–6</b> bewerten.</>
        : <>MP3-Dateien hierher ziehen oder oben „MP3 hochladen“ klicken. Danach abspielen und mit den Tasten <b>1–6</b> bewerten.</>}</div>
      <button className="btn mt-1 px-5 py-2.5" onClick={() => fileRef.current?.click()}><Upload size={16} /> MP3-Dateien auswählen</button>
      <input ref={fileRef} type="file" accept="audio/*,.mp3" multiple hidden
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void S.addFiles(f); }} />
    </div>
  );
}

function Ruler() {
  const { t0, pps, width } = useGeometry();
  const scrollLeft = useView((s) => s.scrollLeft);
  const viewport = useView((s) => s.viewport);
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120];
  const major = steps.find((s) => s * pps >= 70) ?? 120;
  const minor = major / 5;
  const ticks: JSX.Element[] = [];
  const tA = t0 + scrollLeft / pps, tB = t0 + (scrollLeft + viewport) / pps;
  for (let t = Math.floor(tA / minor) * minor; t <= tB; t += minor) {
    const x = (t - t0) * pps;
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
    ticks.push(
      <div key={t.toFixed(3)} className="absolute bottom-0" style={{ left: x }}>
        <div className={isMajor ? 'h-3 w-px bg-ink-400' : 'h-1.5 w-px bg-ink-600'} />
        {isMajor && <div className="absolute -top-[13px] left-1 whitespace-nowrap font-mono text-[10px] text-ink-300">{fmtTime(Math.round(t * 100) / 100)}</div>}
      </div>,
    );
  }
  const onDown = (e: RPE<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = t0 + (e.clientX - rect.left) / pps;
    if (e.pointerType === 'touch') onTap(e, () => S.seekDisplay(t));
    else S.seekDisplay(t);
  };
  return (
    <div className="relative cursor-pointer border-b border-ink-700 bg-ink-850" style={{ height: RULER_H, width }} onPointerDown={onDown} title="Klicken zum Springen">
      {ticks}
    </div>
  );
}

function SectionLane() {
  const project = useStore((s) => s.project)!;
  const selection = useStore((s) => s.selection);
  const { t0, pps, width } = useGeometry();
  const [drag, setDrag] = useState<{ id: string; start: number; end: number } | null>(null);
  const mobile = useIsMobile();
  const refOffset = 0; // Struktur liegt auf der Referenzachse = Anzeigeachse
  const sections = project.sections;

  const beginDrag = (e: RPE, s: Section, mode: 'start' | 'end' | 'move') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const isSel = selection?.kind === 'section' && selection.id === s.id;
    // Touch: erst antippen (auswählen), dann ziehen – so bleibt Wischen zum Scrollen frei
    if (e.pointerType === 'touch' && !isSel) {
      onTap(e, () => useStore.setState({ selection: { kind: 'section', id: s.id }, rightTab: 'inspector' }));
      return;
    }
    useStore.setState({ selection: { kind: 'section', id: s.id }, rightTab: 'inspector' });
    const idx = sections.findIndex((x) => x.id === s.id);
    const prev = sections[idx - 1], next = sections[idx + 1];
    const lo = prev ? prev.start + 0.5 : -1e9, hi = next ? next.end - 0.5 : 1e9;
    let cur = { id: s.id, start: s.start, end: s.end };
    startDrag(e, (dx) => {
      const dt = dx / pps;
      if (mode === 'start') cur = { ...cur, start: clamp(s.start + dt, lo, s.end - 0.5) };
      else if (mode === 'end') cur = { ...cur, end: clamp(s.end + dt, s.start + 0.5, hi) };
      else {
        const len = s.end - s.start;
        const st = clamp(s.start + dt, prev ? prev.end : -1e9, (next ? next.start : 1e9) - len);
        cur = { ...cur, start: st, end: st + len };
      }
      setDrag(cur);
    }, (dx, _ev, cancelled) => {
      setDrag(null);
      if (cancelled || Math.abs(dx) < 2) return;
      S.mutate((d) => {
        const i = d.sections.findIndex((x) => x.id === s.id);
        const sec = d.sections[i];
        if (!sec) return;
        // angrenzende Abschnitte mitziehen, wenn sie direkt anschlossen
        if (mode === 'start' && d.sections[i - 1] && Math.abs(d.sections[i - 1].end - s.start) < 0.05) d.sections[i - 1].end = cur.start;
        if (mode === 'end' && d.sections[i + 1] && Math.abs(d.sections[i + 1].start - s.end) < 0.05) d.sections[i + 1].start = cur.end;
        sec.start = cur.start;
        sec.end = cur.end;
        sec.suggested = false;
      });
    });
  };

  return (
    <div className="relative border-b border-ink-700" style={{ height: SECTION_H, width }} data-testid="section-lane"
      onDoubleClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        S.addSection(t0 + (e.clientX - rect.left) / pps);
      }}>
      {sections.map((s) => {
        const d = drag?.id === s.id ? drag : s;
        const info = SECTION_INFO[s.kind];
        const left = (d.start + refOffset - t0) * pps, w = (d.end - d.start) * pps;
        const sel = selection?.kind === 'section' && selection.id === s.id;
        return (
          <div key={s.id} data-testid="section" data-label={s.label}
            className={`group absolute top-1 bottom-1 flex cursor-grab items-center overflow-hidden rounded-md px-2 text-[11px] font-semibold text-white shadow-sm ${sel ? 'ring-2 ring-white' : ''}`}
            style={{ ...ta(sel), left, width: Math.max(2, w - 1), background: s.suggested && s.confidence < 0.6 ? `repeating-linear-gradient(135deg, ${info.color}cc 0 8px, ${info.color}99 8px 16px)` : info.color }}
            title={`${s.label} · ${fmtTime(s.start)}–${fmtTime(s.end)}${s.suggested ? ` · Vorschlag (Sicherheit ${Math.round(s.confidence * 100)} %)` : ''}`}
            onPointerDown={(e) => beginDrag(e, s, 'move')}
            onDoubleClick={(e) => { e.stopPropagation(); S.seekDisplay(s.start); }}>
            <span className="truncate drop-shadow">{s.label}</span>
            {s.suggested && (s.confidence < 0.6
              ? <span className="ml-1 rounded bg-black/40 px-1 text-[9px] font-normal" title="Unsicherer Vorschlag – bitte prüfen">? unsicher</span>
              : <span className="ml-1 rounded bg-black/25 px-1 text-[9px] font-normal" title="Automatisch erkannt – noch nicht bestätigt">auto</span>)}
            <div className={`absolute left-0 top-0 h-full ${mobile ? 'w-4' : 'w-1.5'} cursor-ew-resize bg-white/40 ${sel && mobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} style={ta(sel)} onPointerDown={(e) => beginDrag(e, s, 'start')} />
            <div className={`absolute right-0 top-0 h-full ${mobile ? 'w-4' : 'w-1.5'} cursor-ew-resize bg-white/40 ${sel && mobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} style={ta(sel)} onPointerDown={(e) => beginDrag(e, s, 'end')} />
          </div>
        );
      })}
      {!sections.length && project.versions.length > 0 && (
        <div className="sticky left-2 top-0 flex h-full items-center text-xs text-ink-400">Songstruktur wird analysiert …{mobile ? '' : ' (Doppelklick fügt Abschnitt hinzu)'}</div>
      )}
    </div>
  );
}

function TrackLane({ v }: { v: Version }) {
  const project = useStore((s) => s.project)!;
  const active = useStore((s) => s.activeVersionId === v.id);
  const selection = useStore((s) => s.selection);
  const rangeSel = useStore((s) => s.rangeSel);
  const task = useStore((s) => s.tasks[v.id]);
  const { t0, pps, width } = useGeometry();
  const [shiftDrag, setShiftDrag] = useState<number | null>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const [rDrag, setRDrag] = useState<{ id: string; start: number; end: number } | null>(null);
  const mobile = useIsMobile();
  const mode = useView((s) => s.mode);
  const H = mobile ? 72 : TRACK_H;
  const isRef = project.referenceId === v.id;
  // Anzeige auf der Referenzachse: automatische Zuordnung (DTW) oder fester Versatz
  // Alt-Ziehen verschiebt die Zuordnung als Ganzes (DTW-Tempozuordnung bleibt erhalten)
  const sh = shiftDrag ?? 0;
  const disp = (local: number) => localToRef(v, local) + sh;
  const toLocal = (t: number) => refToLocal(v, t - sh);
  /** Pixel-Delta in der Anzeige -> neue lokale Zeit (berücksichtigt Tempoverhältnis) */
  const movedLocal = (local: number, dx: number) => refToLocal(v, localToRef(v, local) + dx / pps);
  const x = (local: number) => (disp(local) - t0) * pps;
  const comments = project.comments.filter((c) => c.versionId === v.id);

  const onBgDown = (e: RPE) => {
    if (e.button !== 0) return;
    const rect = laneRef.current!.getBoundingClientRect();
    const local = refToLocal(v, t0 + (e.clientX - rect.left) / pps);
    const m = useView.getState().mode;
    if ((e.altKey || m === 'align') && !isRef) {
      // manuelle Ausrichtung
      startDrag(e, (dx) => setShiftDrag(dx / pps), (dx, _ev, cancelled) => { setShiftDrag(null); if (!cancelled && Math.abs(dx) > 1) S.shiftAlignment(v.id, dx / pps); });
      return;
    }
    if (e.shiftKey || m === 'range') {
      useStore.setState({ rangeSel: { versionId: v.id, start: local, end: local }, selection: null });
      startDrag(e, (dx) => {
        const l2 = refToLocal(v, t0 + (e.clientX - rect.left + dx) / pps);
        useStore.setState({ rangeSel: { versionId: v.id, start: Math.min(local, l2), end: Math.max(local, l2) } });
      }, (dx, _ev, cancelled) => {
        if (cancelled || Math.abs(dx) < 3) useStore.setState({ rangeSel: null });
        else S.toast(e.pointerType === 'touch' ? 'Bereich gewählt – Note 1–6 antippen' : 'Bereich gewählt – Taste 1–6 vergibt Note, Entf löscht Bewertungen darin');
      });
      return;
    }
    const go = () => { useStore.setState({ selection: null, rangeSel: null }); S.seekLocal(v.id, local); };
    if (e.pointerType === 'touch') onTap(e, go);
    else go();
  };

  const beginRatingDrag = (e: RPE, r: Rating, mode: 'start' | 'end' | 'move') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    // Alt (Ausrichten) und Shift (Bereich) wirken auf die Spur, nicht auf die Bewertung
    if (e.altKey || e.shiftKey || useView.getState().mode !== 'normal') { onBgDown(e); return; }
    const isSel = selection?.kind === 'rating' && selection.id === r.id;
    if (e.pointerType === 'touch' && !isSel) {
      // Touch: erst antippen (auswählen), dann ziehen
      const rect0 = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const tapLocal = refToLocal(v, localToRef(v, r.start) + (e.clientX - rect0.left) / pps);
      onTap(e, () => {
        useStore.setState({ selection: { kind: 'rating', versionId: v.id, id: r.id }, rightTab: 'inspector', rangeSel: null });
        if (!engine.playing) S.seekLocal(v.id, tapLocal);
      });
      return;
    }
    useStore.setState({ selection: { kind: 'rating', versionId: v.id, id: r.id }, rightTab: 'inspector', rangeSel: null });
    let cur = { id: r.id, start: r.start, end: r.end };
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const clickLocal = refToLocal(v, localToRef(v, r.start) + (e.clientX - rect.left) / pps);
    startDrag(e, (dx) => {
      if (mode === 'start') cur = { ...cur, start: clamp(movedLocal(r.start, dx), 0, r.end - 0.1) };
      else if (mode === 'end') cur = { ...cur, end: clamp(movedLocal(r.end, dx), r.start + 0.1, v.duration) };
      else { const len = r.end - r.start; const st = clamp(movedLocal(r.start, dx), 0, v.duration - len); cur = { ...cur, start: st, end: st + len }; }
      setRDrag(cur);
    }, (dx, _ev, cancelled) => {
      setRDrag(null);
      if (cancelled) return;
      if (Math.abs(dx) >= 2) S.editRating(v.id, r.id, { start: cur.start, end: cur.end });
      else if (mode === 'move' && !engine.playing) S.seekLocal(v.id, clickLocal);
    });
  };

  const syncLabel = isRef ? 'Referenz' : v.alignment.mode === 'manual' ? 'Manuell' : v.alignment.map ? `Sync ${Math.round(v.alignment.confidence * 100)} %` : 'Nicht synchronisiert';
  const syncWarn = !isRef && v.alignment.mode === 'auto' && v.alignment.confidence < 0.45;

  return (
    <div className={`relative border-b border-ink-700 ${active ? 'bg-ink-800' : 'bg-ink-900'}`} ref={laneRef} style={{ height: H, width }} data-testid={`track-${v.name}`} data-version={v.id}>
      <div className="absolute inset-0 cursor-text" style={ta(mode !== 'normal')} onPointerDown={onBgDown} />
      <Waveform versionId={v.id} origin={0} toLocal={toLocal} mapKey={`${shiftDrag}:${v.alignment.mode}:${v.alignment.offset}:${v.alignment.map?.length}:${v.alignment.map?.[0]?.[1]}`} t0={t0} pps={pps} height={H} color="#8b93a8" />
      {/* Bewertungen */}
      {v.ratings.map((r) => {
        const d = rDrag?.id === r.id ? rDrag : r;
        const sel = selection?.kind === 'rating' && selection.id === r.id;
        return (
          <div key={r.id} data-testid="rating" data-grade={r.grade} data-start={r.start.toFixed(3)} data-end={r.end.toFixed(3)}
            className={`group absolute top-0 h-full cursor-pointer ${sel ? 'outline outline-2 outline-white z-[2]' : ''}`}
            style={{ ...ta(sel || mode !== 'normal'), left: x(d.start), width: Math.max(1, x(d.end) - x(d.start)), background: `${GRADE_INFO[r.grade].color}66`, borderLeft: `2px solid ${GRADE_INFO[r.grade].color}` }}
            title={`Note ${r.grade} – ${GRADE_INFO[r.grade].label} · ${fmtTime(r.start, true)}–${fmtTime(r.end, true)}`}
            onPointerDown={(e) => beginRatingDrag(e, r, 'move')}>
            <div className="absolute left-1 top-1 rounded px-1 text-[10px] font-bold" style={{ background: GRADE_INFO[r.grade].color, color: GRADE_INFO[r.grade].text }}>{r.grade}</div>
            <div className={`absolute left-0 top-0 h-full ${mobile ? 'w-4' : 'w-1.5'} cursor-ew-resize bg-white/50 ${sel && mobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} onPointerDown={(e) => beginRatingDrag(e, r, 'start')} />
            <div className={`absolute right-0 top-0 h-full ${mobile ? 'w-4' : 'w-1.5'} cursor-ew-resize bg-white/50 ${sel && mobile ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`} onPointerDown={(e) => beginRatingDrag(e, r, 'end')} />
          </div>
        );
      })}
      <LiveRating v={v} x={x} />
      {rangeSel?.versionId === v.id && (
        <div className="pointer-events-none absolute top-0 h-full border-x border-white/80 bg-white/15" style={{ left: x(rangeSel.start), width: x(rangeSel.end) - x(rangeSel.start) }} />
      )}
      {/* Kommentare */}
      {comments.map((c) => (
        <button key={c.id} className="absolute bottom-1 z-[3] -translate-x-1/2 rounded-full bg-white p-1 text-ink-900 max-md:p-1.5 shadow hover:scale-110" style={{ left: x(c.time) }} title={c.text}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => { useStore.setState({ selection: { kind: 'comment', id: c.id }, rightTab: 'comments' }); S.seekLocal(v.id, c.time); }}>
          <MessageSquare size={10} />
        </button>
      ))}
      {/* Beschriftung */}
      <div className="pointer-events-none sticky left-0 top-0 z-[4] inline-flex max-w-[200px] flex-col md:max-w-[260px] gap-0.5 rounded-br-md bg-ink-950/80 px-2 py-1 text-[11px] backdrop-blur" style={{ borderLeft: `3px solid ${v.color}` }}>
        <div className="flex items-center gap-1.5 font-semibold text-ink-100">
          <span className="h-2 w-2 rounded-full" style={{ background: v.color }} />
          <span className="truncate">{v.name}</span>
          {isRef && <Star size={10} className="fill-yellow-400 text-yellow-400" />}
          {active && <span className="rounded bg-accent px-1 text-[9px] text-white">AKTIV</span>}
        </div>
        <div className={`text-[10px] ${syncWarn ? 'text-orange-300' : 'text-ink-400'}`}>
          {task && task !== 'ready' ? taskLabel(task) : syncLabel}
          {shiftDrag != null && ` · Verschiebung ${shiftDrag > 0 ? '+' : ''}${shiftDrag.toFixed(2)} s`}
        </div>
      </div>
    </div>
  );
}

export function taskLabel(t: S.Task) {
  return { decoding: 'Dekodiere …', analyzing: 'Analysiere …', aligning: 'Synchronisiere …', structure: 'Erkenne Struktur …', ready: 'Bereit', error: 'Fehler' }[t];
}

/** Live mitwachsende Bewertung */
function LiveRating({ v, x }: { v: Version; x: (local: number) => number }) {
  const live = useStore((s) => s.live);
  const ref = useRef<HTMLDivElement>(null);
  const xr = useRef(x);
  xr.current = x;
  useEffect(() => {
    if (!live || live.versionId !== v.id) return;
    let raf = 0;
    const loop = () => {
      const el = ref.current;
      if (el) {
        const pos = engine.source?.kind === 'version' && engine.source.id === v.id ? engine.position() : live.start;
        el.style.width = Math.max(1, xr.current(pos) - xr.current(live.start)) + 'px';
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [live, v.id]);
  if (!live || live.versionId !== v.id) return null;
  const c = GRADE_INFO[live.grade].color;
  return (
    <div ref={ref} data-testid="live-rating" className="pointer-events-none absolute top-0 z-[2] h-full animate-pulse-slow"
      style={{ left: x(live.start), background: `${c}77`, borderLeft: `2px solid ${c}`, boxShadow: `inset -2px 0 0 ${c}` }}>
      <div className="absolute left-1 top-1 rounded px-1 text-[10px] font-bold" style={{ background: c, color: GRADE_INFO[live.grade].text }}>{live.grade} ●</div>
    </div>
  );
}

/** Vertikaler Playhead über alle Spuren */
function MainPlayhead() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const el = ref.current;
      const s = useStore.getState();
      const p = s.project;
      if (el && p) {
        const { t0, pps } = geoCache(p);
        let t: number | null = null;
        const src = engine.source;
        if (src?.kind === 'version') {
          const v = p.versions.find((x) => x.id === src.id);
          if (v) t = localToRef(v, engine.position());
        } else if (src?.kind === 'final' && p.final) {
          const pos = engine.position();
          const lay = clipLayout(p.final.clips);
          const it = lay.find((l) => pos >= l.start && pos < l.end) ?? lay[lay.length - 1];
          const v = it && p.versions.find((x) => x.id === it.clip.versionId);
          if (it && v) t = localToRef(v, it.clip.srcStart + (pos - it.start));
        }
        if (t == null) el.style.display = 'none';
        else {
          el.style.display = 'block';
          const x = (t - t0) * pps;
          el.style.transform = `translateX(${x}px)`;
          // Mitlaufen
          const view = useView.getState();
          if (engine.playing && view.follow && src?.kind === 'version' && (x < view.scrollLeft || x > view.scrollLeft + view.viewport - 40)) {
            useView.setState({ scrollLeft: Math.max(0, x - view.viewport * 0.15) });
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div ref={ref} className="pointer-events-none absolute bottom-0 left-0 top-0 z-30 w-px bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)]" data-testid="playhead">
      <div className="absolute -left-[5px] top-0 h-0 w-0 border-x-[5px] border-t-[7px] border-x-transparent border-t-white" />
    </div>
  );
}

let geoKey: unknown = null;
let geoVal = { t0: 0, pps: 40 };
function geoCache(p: NonNullable<ReturnType<typeof useStore.getState>['project']>) {
  if (geoKey !== p) { geoKey = p; geoVal = geometryOf(p); }
  return geoVal;
}

export { gradeColor };

import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type { Comment, FinalClip, Grade, Project, Rating, Section, SectionKind, Version } from '../types';
import { uid, clamp } from '../lib/util';
import { VERSION_COLORS, SECTION_INFO } from '../lib/grades';
import { paintRating, updateRating, splitRating, eraseRange } from '../lib/ratings';
import { refToLocal, localToRef } from '../lib/timemap';
import * as db from './db';
import { buffers, peaks, computePeaks } from '../audio/registry';
import { engine } from '../audio/engine';
import { analyzeBuffer, alignVersions, detectStructure as detectStructureW, isInWorker, forget } from '../analysis/client';
import { composeBest, refreshFlags, retargetClip, moveCut as moveCutFn, splitClip as splitClipFn, mergeWithNext, analyzeTransitions, type TransitionWarning } from '../lib/compose';
import { renderFinal, rmsDb, clipLayout, type SourceAudio } from '../audio/render';
import { encodeWav } from '../audio/wav';
import { zipStore } from '../lib/zip';

export type Selection =
  | { kind: 'rating'; versionId: string; id: string }
  | { kind: 'section'; id: string }
  | { kind: 'clip'; id: string }
  | { kind: 'comment'; id: string }
  | { kind: 'version'; id: string }
  | null;

export interface LiveRating { versionId: string; start: number; grade: Grade }
export interface RangeSel { versionId: string; start: number; end: number }
export type Task = 'decoding' | 'analyzing' | 'aligning' | 'structure' | 'ready' | 'error';

interface State {
  project: Project | null;
  past: Project[];
  future: Project[];
  saveState: 'saved' | 'dirty' | 'saving';
  busy: string | null;
  confirmReq: { message: string; okLabel: string; resolve: (ok: boolean) => void } | null;
  tasks: Record<string, Task>;
  toast: { text: string; kind: 'info' | 'warn' | 'error'; at: number } | null;
  selection: Selection;
  activeVersionId: string | null;
  lastActiveId: string | null;
  live: LiveRating | null;
  rangeSel: RangeSel | null;
  bufferTick: number;
  finalBuffer: AudioBuffer | null;
  finalKey: string;
  warnings: TransitionWarning[];
  resultOpen: boolean;
  rightTab: 'inspector' | 'summary' | 'comments' | 'help';
  projectsOpen: boolean;
  commentDraft: { versionId: string | null; time: number } | null;
}

export const useStore = create<State>(() => ({
  project: null,
  past: [],
  future: [],
  saveState: 'saved',
  busy: null,
  confirmReq: null,
  tasks: {},
  toast: null,
  selection: null,
  activeVersionId: null,
  lastActiveId: null,
  live: null,
  rangeSel: null,
  bufferTick: 0,
  finalBuffer: null,
  finalKey: '',
  warnings: [],
  resultOpen: false,
  rightTab: 'inspector',
  projectsOpen: false,
  commentDraft: null,
}));

const get = useStore.getState;
const set = useStore.setState;

/** Eigener Bestätigungsdialog (window.confirm ist in eingebetteten Ansichten gesperrt). */
export function ask(message: string, okLabel = 'Löschen'): Promise<boolean> {
  return new Promise((resolve) => {
    get().confirmReq?.resolve(false);
    set({ toast: null, confirmReq: { message, okLabel, resolve: (ok) => { set({ confirmReq: null }); resolve(ok); } } });
  });
}

export function toast(text: string, kind: 'info' | 'warn' | 'error' = 'info') {
  set({ toast: { text, kind, at: Date.now() } });
}

// ---------------------------------------------------------------- Projekt & Historie

export function defaultProject(name = 'Neues Projekt'): Project {
  return {
    id: uid('p'),
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    referenceId: null,
    versions: [],
    sections: [],
    comments: [],
    final: null,
    settings: { pxPerSec: 40, defaultCrossfadeMs: 80, switchPenalty: 1.5, minClipSec: 1, snapToBeats: true, abPair: [null, null] },
  };
}

let saveTimer: number | null = null;
function scheduleSave() {
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void save(), 700);
}

export async function save(explicit = false) {
  const p = get().project;
  if (!p) return;
  if (saveTimer) { window.clearTimeout(saveTimer); saveTimer = null; }
  set({ saveState: 'saving' });
  try {
    await db.saveProject(p);
    db.ls.set('songfusion:last', p.id);
    if (get().project === p) set({ saveState: 'saved' });
    else set({ saveState: 'dirty' });
    if (explicit) toast('Projekt gespeichert');
  } catch (e) {
    set({ saveState: 'dirty' });
    toast('Speichern fehlgeschlagen: ' + (e as Error).message, 'error');
  }
}

/** Ändert das Projekt (mit Undo-Historie). */
export function mutate(recipe: (d: Draft<Project>) => void, history: boolean | 'derived' = true) {
  const p = get().project;
  if (!p) return;
  if (history === 'derived') {
    // Analyse-/Sync-Ergebnisse gelten für alle Zustände: auch in Undo-/Redo-Snapshots eintragen
    const patch = (x: Project) => produce(x, (d) => { recipe(d); });
    set((s) => ({ past: s.past.map(patch), future: s.future.map(patch) }));
    history = false;
  }
  const next = produce(p, (d) => { recipe(d); d.updatedAt = Date.now(); });
  if (next === p) return;
  set((s) => ({
    project: next,
    past: history ? [...s.past.slice(-199), p] : s.past,
    future: history ? [] : s.future,
    saveState: 'dirty',
  }));
  scheduleSave();
}

export function undo() {
  const { past, project, future } = get();
  if (!past.length || !project) return;
  closeLive();
  const prev = past[past.length - 1];
  set({ project: prev, past: past.slice(0, -1), future: [project, ...future], saveState: 'dirty' });
  scheduleSave();
  validateSelection();
}

export function redo() {
  const { past, project, future } = get();
  if (!future.length || !project) return;
  const next = future[0];
  set({ project: next, past: [...past, project], future: future.slice(1), saveState: 'dirty' });
  scheduleSave();
  validateSelection();
}

function validateSelection() {
  const { selection, project } = get();
  if (!selection || !project) return;
  const exists =
    (selection.kind === 'rating' && project.versions.find((v) => v.id === selection.versionId)?.ratings.some((r) => r.id === selection.id)) ||
    (selection.kind === 'section' && project.sections.some((s) => s.id === selection.id)) ||
    (selection.kind === 'clip' && project.final?.clips.some((c) => c.id === selection.id)) ||
    (selection.kind === 'comment' && project.comments.some((c) => c.id === selection.id)) ||
    (selection.kind === 'version' && project.versions.some((v) => v.id === selection.id));
  if (!exists) set({ selection: null });
}

function resetRuntime() {
  engine.clear();
  buffers.clear();
  peaks.clear();
  set({ past: [], future: [], selection: null, live: null, rangeSel: null, finalBuffer: null, finalKey: '', warnings: [], tasks: {}, activeVersionId: null, lastActiveId: null });
}

export async function newProject(name = 'Neues Projekt') {
  if (get().project) await save();
  resetRuntime();
  const p = defaultProject(name);
  set({ project: p, saveState: 'dirty', projectsOpen: false });
  await save();
}

export async function openProject(id: string) {
  if (get().project) await save();
  resetRuntime();
  const p = await db.loadProject(id);
  if (!p) { toast('Projekt nicht gefunden', 'error'); return; }
  // Migration fehlender Felder
  p.settings = { ...defaultProject().settings, ...p.settings };
  set({ project: p, saveState: 'saved', projectsOpen: false, busy: 'Lade Audiodateien …', activeVersionId: p.versions[0]?.id ?? null });
  db.ls.set('songfusion:last', p.id);
  try {
    await Promise.all(
      p.versions.map(async (v) => {
        setTask(v.id, 'decoding');
        const rec = await db.loadAudio(v.id);
        if (!rec) { setTask(v.id, 'error'); toast(`Audio für "${v.name}" fehlt`, 'error'); return; }
        await decodeInto(v.id, rec.blob);
        setTask(v.id, 'ready');
      }),
    );
  } finally {
    set({ busy: null });
  }
  const first = get().activeVersionId;
  if (first && buffers.has(first)) engine.load({ kind: 'version', id: first }, buffers.get(first)!, 0);
  restorePendingLive(p.id);
  // fehlende Analysen nachholen
  const missing = p.versions.filter((v) => !v.analysis && buffers.has(v.id));
  if (missing.length) await runAnalysis(missing.map((v) => v.id));
}

export function renameProject(name: string) {
  mutate((d) => { d.name = name || 'Unbenannt'; });
}

export async function deleteProjectById(id: string) {
  await db.deleteProject(id);
  if (get().project?.id === id) {
    resetRuntime();
    set({ project: null });
    db.ls.remove('songfusion:last');
  }
}

let booted = false;
export async function boot() {
  if (booted) return;
  booted = true;
  await db.requestPersistence();
  const last = db.ls.get('songfusion:last');
  const list = await db.listProjects();
  const target = list.find((x) => x.id === last) ?? list[0];
  if (target) await openProject(target.id);
  else await newProject('Mein Song');
}

// ---------------------------------------------------------------- Audio laden & analysieren

function setTask(id: string, t: Task) {
  set((s) => ({ tasks: { ...s.tasks, [id]: t } }));
}

async function decodeInto(id: string, blob: Blob) {
  const ctx = engine.context();
  const ab = await blob.arrayBuffer();
  const buf = await ctx.decodeAudioData(ab);
  buffers.set(id, buf);
  peaks.set(id, computePeaks(buf));
  set((s) => ({ bufferTick: s.bufferTick + 1 }));
  return buf;
}

export async function addFiles(files: File[]) {
  const p = get().project;
  if (!p) return;
  const audio = files.filter((f) => /audio\//.test(f.type) || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(f.name));
  if (!audio.length) { toast('Bitte MP3-Dateien auswählen', 'warn'); return; }
  set({ busy: `Importiere ${audio.length} Datei(en) …` });
  const added: string[] = [];
  try {
    for (const f of audio) {
      const id = uid('v');
      setTask(id, 'decoding');
      let buf: AudioBuffer;
      try {
        buf = await decodeInto(id, f);
      } catch {
        toast(`"${f.name}" konnte nicht dekodiert werden`, 'error');
        setTask(id, 'error');
        continue;
      }
      await db.saveAudio({ id, projectId: p.id, blob: f, fileName: f.name });
      const cur = get().project!;
      const idx = cur.versions.length;
      const v: Version = {
        id,
        name: f.name.replace(/\.[^.]+$/, ''),
        fileName: f.name,
        duration: buf.duration,
        sampleRate: buf.sampleRate,
        channels: buf.numberOfChannels,
        color: VERSION_COLORS[idx % VERSION_COLORS.length],
        visible: true,
        ratings: [],
        alignment: cur.referenceId ? { mode: 'auto', offset: 0, map: null, confidence: 0, rate: 1, note: 'Noch nicht synchronisiert' } : { mode: 'reference', offset: 0, map: null, confidence: 1, rate: 1 },
        analysis: null,
      };
      mutate((d) => {
        d.versions.push(v);
        if (!d.referenceId) d.referenceId = id;
      });
      added.push(id);
      if (!get().activeVersionId) set({ activeVersionId: id });
      setTask(id, 'ready');
    }
  } finally {
    set({ busy: null });
  }
  await save();
  if (added.length) await runAnalysis(added);
}

/** Analysiert Versionen, erkennt Struktur (falls nötig) und synchronisiert. */
export async function runAnalysis(ids: string[]) {
  for (const id of ids) {
    const buf = buffers.get(id);
    if (!buf) continue;
    setTask(id, 'analyzing');
    try {
      const a = await analyzeBuffer(id, buf);
      mutate((d) => { const v = d.versions.find((x) => x.id === id); if (v) v.analysis = a; }, 'derived');
      setTask(id, 'ready');
    } catch (e) {
      setTask(id, 'error');
      toast('Analyse fehlgeschlagen: ' + (e as Error).message, 'error');
    }
  }
  const p = get().project!;
  if (!p.referenceId) return;
  if (!p.sections.length || p.sections.every((s) => s.suggested)) await detectStructure(false);
  const targets = get().project!.versions.filter((v) => v.id !== p.referenceId && v.alignment.mode === 'auto' && (ids.includes(v.id) || ids.includes(p.referenceId!) || !v.alignment.map));
  for (const v of targets) await autoAlign(v.id, false);
}

async function ensureInWorker(id: string) {
  if (isInWorker(id)) return;
  const buf = buffers.get(id);
  if (!buf) throw new Error('Audio nicht geladen');
  const a = await analyzeBuffer(id, buf);
  mutate((d) => { const v = d.versions.find((x) => x.id === id); if (v) v.analysis = a; }, 'derived');
}

export async function detectStructure(history = true) {
  const p = get().project;
  if (!p?.referenceId) return;
  const ref = p.referenceId;
  setTask(ref, 'structure');
  try {
    await ensureInWorker(ref);
    const secs = await detectStructureW(ref);
    mutate((d) => {
      if (!history && d.sections.length && !d.sections.every((x) => x.suggested)) return;
      d.sections = secs.map((s) => ({ id: uid('s'), kind: s.kind, label: s.label, start: s.start, end: s.end, confidence: s.confidence, suggested: true }));
    }, history ? true : 'derived');
    if (history) toast(`${secs.length} Abschnitte erkannt (Vorschlag)`);
  } catch (e) {
    toast('Strukturerkennung fehlgeschlagen: ' + (e as Error).message, 'error');
  } finally {
    setTask(ref, 'ready');
  }
}

/** Anzeige-Offset so wählen, dass der erste Hook übereinanderliegt */
function displayOffsetFor(v: Version, sections: Section[]): number {
  const hook = sections.find((s) => s.kind === 'hook');
  const t = hook ? hook.start + Math.min(2, (hook.end - hook.start) / 2) : null;
  if (t != null) return t - refToLocal(v, t);
  return v.alignment.offset;
}

export async function autoAlign(id: string, history = true) {
  const p = get().project;
  if (!p?.referenceId || id === p.referenceId) return;
  setTask(id, 'aligning');
  try {
    await ensureInWorker(p.referenceId);
    await ensureInWorker(id);
    const r = await alignVersions(p.referenceId, id);
    mutate((d) => {
      const v = d.versions.find((x) => x.id === id);
      if (!v) return;
      if (!history && v.alignment.mode === 'manual') return;
      v.alignment = { mode: 'auto', offset: r.offset, map: r.map, confidence: r.confidence, rate: r.rate, note: r.note };
      v.alignment.offset = displayOffsetFor(v as Version, d.sections as Section[]);
    }, history ? true : 'derived');
    if (r.confidence < 0.45) toast(`Synchronisierung von "${p.versions.find((v) => v.id === id)?.name}" unsicher – bitte manuell prüfen`, 'warn');
  } catch (e) {
    toast('Synchronisierung fehlgeschlagen: ' + (e as Error).message, 'error');
  } finally {
    setTask(id, 'ready');
  }
}

/** Verschiebt eine Spur manuell um dt Sekunden. Eine automatische (Tempo-)Zuordnung bleibt erhalten und wird mitverschoben. */
export function shiftAlignment(id: string, dt: number) {
  mutate((d) => {
    const v = d.versions.find((x) => x.id === id);
    if (!v || d.referenceId === id || !dt) return;
    if (v.alignment.mode === 'auto' && v.alignment.map && v.alignment.map.length > 1) {
      v.alignment.map = v.alignment.map.map(([r, l]) => [r + dt, l] as [number, number]);
      v.alignment.offset += dt;
      v.alignment.note = 'Automatisch synchronisiert, manuell nachjustiert';
    } else {
      v.alignment = { mode: 'manual', offset: v.alignment.offset + dt, map: null, confidence: 1, rate: 1, note: 'Manuell ausgerichtet' };
    }
  });
}

/** Setzt den Anzeige-Versatz (bei automatischer Zuordnung: verschiebt die Zuordnung entsprechend). */
export function setManualOffset(id: string, offset: number) {
  const v = versionById(id);
  if (v) shiftAlignment(id, offset - v.alignment.offset);
}

/** Verwirft die automatische Zuordnung und nutzt nur einen festen Versatz */
export function fixedOffsetOnly(id: string) {
  mutate((d) => {
    const v = d.versions.find((x) => x.id === id);
    if (v && d.referenceId !== id) v.alignment = { mode: 'manual', offset: v.alignment.offset, map: null, confidence: 1, rate: 1, note: 'Manuell ausgerichtet (fester Versatz)' };
  });
}

export async function setReference(id: string) {
  const p = get().project;
  if (!p || p.referenceId === id) return;
  const newRef = p.versions.find((v) => v.id === id)!;
  const conv = (t: number) => refToLocal(newRef, t);
  mutate((d) => {
    d.sections.forEach((s) => { s.start = conv(s.start); s.end = conv(s.end); });
    d.final?.clips.forEach((c) => { c.refStart = conv(c.refStart); c.refEnd = conv(c.refEnd); });
    const shift = newRef.alignment.offset;
    for (const v of d.versions) {
      if (v.id === id) v.alignment = { mode: 'reference', offset: 0, map: null, confidence: 1, rate: 1 };
      // bisherige Referenz wird neu automatisch synchronisiert (sonst ginge eine Tempozuordnung verloren)
      else if (v.alignment.mode === 'reference') v.alignment = { mode: 'auto', offset: -shift, map: null, confidence: 0, rate: 1, note: 'Wird synchronisiert …' };
      else if (v.alignment.mode !== 'auto') v.alignment = { ...v.alignment, mode: 'manual', offset: v.alignment.offset - shift };
      else v.alignment = { ...v.alignment, offset: v.alignment.offset - shift, map: v.alignment.map ? v.alignment.map.map(([r, l]) => [conv(r), l] as [number, number]) : null };
    }
    d.referenceId = id;
  });
  for (const v of get().project!.versions) if (v.id !== id && v.alignment.mode === 'auto') await autoAlign(v.id, false);
}

export async function removeVersion(id: string) {
  const p = get().project;
  if (!p) return;
  if (engine.source?.kind === 'version' && engine.source.id === id) engine.clear();
  mutate((d) => {
    d.versions = d.versions.filter((v) => v.id !== id);
    d.comments = d.comments.filter((c) => c.versionId !== id);
    if (d.final) d.final.clips = d.final.clips.filter((c) => c.versionId !== id);
    if (d.referenceId === id) {
      d.referenceId = d.versions[0]?.id ?? null;
      const nr = d.versions[0];
      if (nr) nr.alignment = { mode: 'reference', offset: 0, map: null, confidence: 1, rate: 1 };
    }
  });
  buffers.delete(id);
  peaks.delete(id);
  forget(id);
  await db.deleteAudio(id);
  if (get().activeVersionId === id) set({ activeVersionId: get().project!.versions[0]?.id ?? null });
  validateSelection();
}

export function updateVersion(id: string, patch: Partial<Pick<Version, 'name' | 'visible' | 'color'>>) {
  mutate((d) => { const v = d.versions.find((x) => x.id === id); if (v) Object.assign(v, patch); });
}

export function moveVersion(id: string, dir: -1 | 1) {
  mutate((d) => {
    const i = d.versions.findIndex((v) => v.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= d.versions.length) return;
    [d.versions[i], d.versions[j]] = [d.versions[j], d.versions[i]];
  });
}

// ---------------------------------------------------------------- Wiedergabe

export function versionById(id: string | null | undefined) {
  return get().project?.versions.find((v) => v.id === id);
}

export function setActiveVersion(id: string, keepMusicalPosition = true) {
  const { activeVersionId } = get();
  if (id === activeVersionId && engine.source?.kind === 'version') return;
  const buf = buffers.get(id);
  const target = versionById(id);
  if (!buf || !target) { set({ activeVersionId: id }); return; }
  let pos = 0;
  const cur = versionById(activeVersionId);
  if (engine.source?.kind === 'version' && cur) {
    const p = engine.position();
    closeLive(p);
    pos = keepMusicalPosition ? clamp(refToLocal(target, localToRef(cur, p)), 0, target.duration) : 0;
  } else if (engine.source?.kind === 'final') {
    closeLive();
    pos = 0;
  }
  set({ activeVersionId: id, lastActiveId: activeVersionId && activeVersionId !== id ? activeVersionId : get().lastActiveId });
  if (engine.playing) engine.switchTo({ kind: 'version', id }, buf, pos);
  else engine.load({ kind: 'version', id }, buf, pos);
}

function ensureVersionLoaded() {
  const { activeVersionId, project } = get();
  const id = activeVersionId ?? project?.versions[0]?.id;
  if (!id) return false;
  if (engine.source?.kind === 'version' && engine.source.id === id) return true;
  const buf = buffers.get(id);
  if (!buf) return false;
  engine.load({ kind: 'version', id }, buf, engine.source?.kind === 'version' ? engine.position() : 0);
  set({ activeVersionId: id });
  return true;
}

export function togglePlay() {
  if (engine.playing) { pause(); return; }
  if (!engine.source || engine.source.kind === 'version') {
    if (!ensureVersionLoaded()) { toast('Bitte zuerst MP3-Dateien hochladen', 'warn'); return; }
  }
  engine.play();
}

export function pause() {
  const pos = engine.position();
  engine.pause();
  closeLive(pos);
}

export function stop() {
  const pos = engine.position();
  engine.pause();
  closeLive(pos);
  engine.seek(0);
}

/** Springt auf eine globale Anzeigezeit (Haupttimeline) in der aktiven bzw. angegebenen Version */
export function seekDisplay(t: number, versionId?: string) {
  const id = versionId ?? get().activeVersionId;
  const v = versionById(id);
  if (!v) return;
  if (id !== get().activeVersionId || engine.source?.kind !== 'version') setActiveVersion(v.id, false);
  ensureVersionLoaded();
  closeLive(engine.position());
  engine.seek(clamp(refToLocal(v, t), 0, v.duration));
}

export function seekLocal(versionId: string, local: number, play = false) {
  const v = versionById(versionId);
  if (!v) return;
  if (versionId !== get().activeVersionId || engine.source?.kind !== 'version') setActiveVersion(versionId, false);
  ensureVersionLoaded();
  closeLive(engine.position());
  engine.seek(clamp(local, 0, v.duration));
  if (play && !engine.playing) engine.play();
}

export function nudge(sec: number) {
  if (!engine.source) return;
  closeLive(engine.position());
  engine.seek(engine.position() + sec);
}

/** A/B-Vergleich: wechselt an derselben musikalischen Stelle zur anderen Version */
export function abToggle() {
  const { project, activeVersionId, lastActiveId } = get();
  if (!project || project.versions.length < 2) return;
  const [a, b] = project.settings.abPair;
  let target: string | null = null;
  if (a && b) target = activeVersionId === a ? b : a;
  else target = lastActiveId && lastActiveId !== activeVersionId ? lastActiveId : project.versions.find((v) => v.id !== activeVersionId)?.id ?? null;
  if (target) {
    if (engine.source?.kind !== 'version') ensureVersionLoaded();
    setActiveVersion(target, true);
  }
}

export function setAbPair(i: 0 | 1, id: string | null) {
  mutate((d) => { d.settings.abPair[i] = id; }, false);
}

engine.onEnded = (pos) => closeLive(pos);

// ---------------------------------------------------------------- Bewertung

/** Zifferntaste 1–6: schließt laufende Bewertung und startet neue ab der aktuellen Position */
export function rate(grade: Grade) {
  const s = get();
  if (!s.project) return;
  // Bereichsauswahl hat Vorrang
  if (s.rangeSel) {
    const r = s.rangeSel;
    const v = versionById(r.versionId);
    if (v) mutate((d) => { const dv = d.versions.find((x) => x.id === r.versionId)!; dv.ratings = paintRating(dv.ratings as Rating[], Math.max(0, r.start), Math.min(v.duration, r.end), grade); });
    set({ rangeSel: null });
    return;
  }
  if (engine.source?.kind === 'final') { toast('Bewertungen gelten für die Songversionen – bitte eine Version abspielen', 'warn'); return; }
  // Pausiert + Bewertung ausgewählt: Note ändern
  if (!engine.playing && s.selection?.kind === 'rating') {
    const sel = s.selection;
    mutate((d) => { const v = d.versions.find((x) => x.id === sel.versionId); if (v) v.ratings = updateRating(v.ratings as Rating[], sel.id, { grade }); });
    return;
  }
  if (!ensureVersionLoaded()) return;
  const id = (engine.source as { id: string }).id;
  const pos = engine.position();
  closeLive(pos);
  set({ live: { versionId: id, start: pos, grade } });
}

/** Beendet die laufende Live-Bewertung an Position pos (Standard: aktuelle Position) */
export function closeLive(pos?: number) {
  const live = get().live;
  if (!live) return;
  const v = versionById(live.versionId);
  set({ live: null });
  if (!v) return;
  let end = pos ?? (engine.source?.kind === 'version' && engine.source.id === live.versionId ? engine.position() : live.start);
  end = Math.min(end, v.duration);
  if (end - live.start < 0.05) return;
  mutate((d) => {
    const dv = d.versions.find((x) => x.id === live.versionId);
    if (dv) dv.ratings = paintRating(dv.ratings as Rating[], live.start, end, live.grade);
  });
}

/** Beim Schließen/Neuladen: laufende Bewertung synchron sichern (IndexedDB ist beim Entladen nicht garantiert) */
export function flushOnUnload() {
  const { live, project } = get();
  if (live && project) {
    const v = versionById(live.versionId);
    const end = Math.min(v?.duration ?? 0, engine.source?.kind === 'version' && engine.source.id === live.versionId ? engine.position() : live.start);
    if (end - live.start > 0.05) db.ls.set('songfusion:pendingLive', JSON.stringify({ projectId: project.id, versionId: live.versionId, start: live.start, end, grade: live.grade }));
    closeLive(end);
  }
  void save();
}

function restorePendingLive(projectId: string) {
  const raw = db.ls.get('songfusion:pendingLive');
  if (!raw) return;
  db.ls.remove('songfusion:pendingLive');
  try {
    const x = JSON.parse(raw) as { projectId: string; versionId: string; start: number; end: number; grade: Grade };
    if (x.projectId !== projectId) return;
    const v = versionById(x.versionId);
    if (!v) return;
    // nur ergänzen, falls noch nicht gespeichert
    if (v.ratings.some((r) => Math.abs(r.start - x.start) < 1e-6 && Math.abs(r.end - x.end) < 1e-3)) return;
    mutate((d) => { const dv = d.versions.find((y) => y.id === x.versionId); if (dv) dv.ratings = paintRating(dv.ratings as Rating[], x.start, x.end, x.grade); }, false);
  } catch { /* ignorieren */ }
}

export function editRating(versionId: string, id: string, patch: Partial<Pick<Rating, 'start' | 'end' | 'grade'>>, history = true) {
  mutate((d) => { const v = d.versions.find((x) => x.id === versionId); if (v) v.ratings = updateRating(v.ratings as Rating[], id, patch, v.duration); }, history);
}

export function deleteRating(versionId: string, id: string) {
  mutate((d) => { const v = d.versions.find((x) => x.id === versionId); if (v) v.ratings = v.ratings.filter((r) => r.id !== id); });
  validateSelection();
}

export function splitRatingAt(versionId: string, id: string, at: number) {
  mutate((d) => { const v = d.versions.find((x) => x.id === versionId); if (v) v.ratings = splitRating(v.ratings as Rating[], id, at); });
}

export function clearRange(versionId: string, a: number, b: number) {
  mutate((d) => { const v = d.versions.find((x) => x.id === versionId); if (v) v.ratings = eraseRange(v.ratings as Rating[], a, b); });
}

export function clearAllRatings(versionId: string) {
  mutate((d) => { const v = d.versions.find((x) => x.id === versionId); if (v) v.ratings = []; });
}

// ---------------------------------------------------------------- Abschnitte

export function updateSection(id: string, patch: Partial<Section>, history = true) {
  mutate((d) => {
    const s = d.sections.find((x) => x.id === id);
    if (!s) return;
    Object.assign(s, patch);
    if (patch.kind && !patch.label) s.label = SECTION_INFO[patch.kind].label;
    if (s.end < s.start) [s.start, s.end] = [s.end, s.start];
    s.suggested = patch.suggested ?? false;
    d.sections.sort((a, b) => a.start - b.start);
  }, history);
}

export function addSection(at: number, kind: SectionKind = 'other') {
  const p = get().project;
  if (!p) return;
  const ref = versionById(p.referenceId);
  const dur = ref?.duration ?? 60;
  const next = p.sections.find((s) => s.start > at);
  const containing = p.sections.find((s) => at >= s.start && at < s.end);
  if (containing) { splitSection(containing.id, at); return; }
  const id = uid('s');
  mutate((d) => {
    d.sections.push({ id, kind, label: SECTION_INFO[kind].label, start: at, end: Math.min(next?.start ?? dur, at + 10), confidence: 1, suggested: false });
    d.sections.sort((a, b) => a.start - b.start);
  });
  set({ selection: { kind: 'section', id } });
}

export function splitSection(id: string, at: number) {
  const newId = uid('s');
  mutate((d) => {
    const i = d.sections.findIndex((s) => s.id === id);
    const s = d.sections[i];
    if (!s || at <= s.start + 0.2 || at >= s.end - 0.2) return;
    d.sections.splice(i + 1, 0, { ...s, id: newId, start: at, suggested: false });
    s.end = at;
    s.suggested = false;
  });
  set({ selection: { kind: 'section', id: newId } });
}

export function mergeSectionWithNext(id: string) {
  mutate((d) => {
    const i = d.sections.findIndex((s) => s.id === id);
    if (i < 0 || i >= d.sections.length - 1) return;
    d.sections[i].end = d.sections[i + 1].end;
    d.sections[i].suggested = false;
    d.sections.splice(i + 1, 1);
  });
}

export function deleteSection(id: string) {
  mutate((d) => { d.sections = d.sections.filter((s) => s.id !== id); });
  validateSelection();
}

export function confirmAllSections() {
  mutate((d) => d.sections.forEach((s) => { s.suggested = false; }));
}

// ---------------------------------------------------------------- Kommentare

export function addComment(versionId: string | null, time: number, text: string) {
  const id = uid('k');
  mutate((d) => { d.comments.push({ id, versionId, time, text, createdAt: Date.now() }); });
  return id;
}

export function updateComment(id: string, patch: Partial<Pick<Comment, 'text' | 'time'>>) {
  mutate((d) => { const c = d.comments.find((x) => x.id === id); if (c) Object.assign(c, patch); });
}

export function deleteComment(id: string) {
  mutate((d) => { d.comments = d.comments.filter((c) => c.id !== id); });
  validateSelection();
}

/** Öffnet den Kommentar-Dialog an der aktuellen Wiedergabeposition */
export function startComment() {
  const src = engine.source;
  if (src?.kind === 'final') set({ commentDraft: { versionId: null, time: engine.position() } });
  else {
    const id = get().activeVersionId;
    if (!id) { toast('Keine Version aktiv', 'warn'); return; }
    set({ commentDraft: { versionId: id, time: src ? engine.position() : 0 } });
  }
}

// ---------------------------------------------------------------- Finaler Song

export async function generateBest() {
  const p = get().project;
  if (!p || !p.versions.length) { toast('Bitte zuerst Songversionen hochladen', 'warn'); return; }
  const rated = p.versions.some((v) => v.ratings.length);
  if (!rated) toast('Noch keine Bewertungen vorhanden – es wird die Referenzversion verwendet', 'warn');
  closeLive();
  set({ busy: 'Werte Bewertungen aus …' });
  try {
    await new Promise((r) => setTimeout(r, 30));
    // bereits getroffene Gleichstand-Entscheidungen bei erneutem Erstellen beibehalten
    const preferred = [...new Set((p.final?.clips ?? []).filter((c) => c.flags.tie && c.flags.tieResolved).map((c) => c.versionId))];
    const res = composeBest(p, {
      preferred,
      switchPenalty: p.settings.switchPenalty,
      minClipSec: p.settings.minClipSec,
      crossfadeSec: p.settings.defaultCrossfadeMs / 1000,
      snapToBeats: p.settings.snapToBeats,
      autoGain: true,
    });
    if (!res.clips.length) { toast('Es konnte kein Song erstellt werden', 'error'); return; }
    mutate((d) => { d.final = { clips: res.clips, createdAt: Date.now(), autoGain: true }; });
    set({ busy: 'Setze Passagen zusammen …' });
    await new Promise((r) => setTimeout(r, 30));
    await ensureFinalBuffer();
    set({ resultOpen: true });
  } finally {
    set({ busy: null });
  }
}

function finalKeyOf(p: Project) {
  return JSON.stringify(p.final?.clips.map((c) => [c.versionId, c.srcStart, c.srcEnd, c.crossfade, c.gainDb])) + ':' + get().bufferTick;
}

/** Rendert den finalen Song (falls geändert) und berechnet Übergangswarnungen. */
export async function ensureFinalBuffer(): Promise<AudioBuffer | null> {
  const p = get().project;
  if (!p?.final?.clips.length) return null;
  const key = finalKeyOf(p);
  if (get().finalBuffer && get().finalKey === key) return get().finalBuffer;
  const ctx = engine.context();
  const sr = ctx.sampleRate;
  const sources = new Map<string, SourceAudio>();
  for (const v of p.versions) {
    const b = buffers.get(v.id);
    if (!b) continue;
    sources.set(v.id, { channels: Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i)), sampleRate: b.sampleRate, length: b.length });
  }
  const clips = p.final.clips.filter((c) => sources.has(c.versionId));
  const out = renderFinal(clips, sources, sr);
  const buf = ctx.createBuffer(2, out.length, sr);
  buf.copyToChannel(out.channels[0] as Float32Array<ArrayBuffer>, 0);
  buf.copyToChannel(out.channels[1] as Float32Array<ArrayBuffer>, 1);
  // Pegelsprünge messen: tatsächlicher Sprung im Ergebnis minus musikalisch erwarteter Sprung in der Ausgangsversion
  const lay = clipLayout(clips);
  const levelJump = (i: number) => {
    const cut = lay[i].start;
    const actual = rmsDb(out.channels, sr, cut + 0.1, cut + 1) - rmsDb(out.channels, sr, cut - 1, cut - 0.1);
    const prev = clips[i - 1];
    const s = sources.get(prev.versionId)!;
    const t = prev.srcEnd;
    const expected = rmsDb(s.channels, sr, t + 0.1, t + 1) - rmsDb(s.channels, sr, t - 1, t - 0.1);
    return isFinite(expected) && t + 1 < s.length / sr ? actual - expected : 0;
  };
  const warnings = analyzeTransitions(clips, p.versions, levelJump);
  set({ finalBuffer: buf, finalKey: key, warnings });
  if (engine.source?.kind === 'final') engine.load({ kind: 'final' }, buf, engine.position());
  return buf;
}

export async function playFinal(from?: number, until?: number) {
  const buf = await ensureFinalBuffer();
  if (!buf) { toast('Noch kein finaler Song – klicke auf „Besten Song erstellen“', 'warn'); return; }
  closeLive(engine.position());
  if (engine.source?.kind !== 'final') engine.load({ kind: 'final' }, buf, from ?? 0);
  if (from != null) engine.seek(from);
  engine.play(from, until);
}

export async function toggleFinal() {
  if (engine.source?.kind === 'final' && engine.playing) { engine.pause(); return; }
  if (engine.source?.kind === 'final') { await playFinal(engine.position()); return; }
  await playFinal(0);
}

export async function seekFinal(t: number) {
  const buf = await ensureFinalBuffer();
  if (!buf) return;
  closeLive(engine.position());
  if (engine.source?.kind !== 'final') engine.load({ kind: 'final' }, buf, t);
  else engine.seek(t);
}

/** Einzelnen Clip vorhören */
export async function previewClip(id: string) {
  const p = get().project;
  const lay = clipLayout(p?.final?.clips ?? []);
  const it = lay.find((l) => l.clip.id === id);
  if (!it) return;
  await playFinal(Math.max(0, it.start - 0.5), it.end + 0.5);
}

/** Alternative Version für einen Clipbereich vorhören (Quelle direkt) */
export function previewAlternative(clipId: string, versionId: string) {
  const p = get().project;
  const c = p?.final?.clips.find((x) => x.id === clipId);
  const v = versionById(versionId);
  const buf = buffers.get(versionId);
  if (!c || !v || !buf) return;
  closeLive(engine.position());
  const a = clamp(refToLocal(v, c.refStart), 0, v.duration);
  const b = clamp(refToLocal(v, c.refEnd), 0, v.duration);
  set({ activeVersionId: versionId });
  engine.load({ kind: 'version', id: versionId }, buf, a);
  engine.play(a, b);
}

function mutateClips(fn: (clips: FinalClip[], p: Project) => FinalClip[]) {
  mutate((d) => {
    if (!d.final) return;
    d.final.clips = refreshFlags(fn(d.final.clips as FinalClip[], d as Project), d.versions as Version[]);
  });
}

export function setClipVersion(clipId: string, versionId: string) {
  const p = get().project!;
  const v = versionById(versionId);
  const ref = versionById(p.referenceId);
  if (!v) return;
  mutateClips((clips) => clips.map((c) => (c.id === clipId ? retargetClip(c, v, ref?.analysis?.loudnessDb, p.final?.autoGain ?? true) : c)));
}

export function moveCutTo(index: number, refTime: number, history = true) {
  const p = get().project!;
  mutate((d) => { if (d.final) d.final.clips = refreshFlags(moveCutFn(d.final.clips as FinalClip[], index, refTime, p.versions), p.versions); }, history);
}

export function splitClipAtFinal(clipId: string, finalTime: number) {
  const p = get().project!;
  const lay = clipLayout(p.final?.clips ?? []);
  const it = lay.find((l) => l.clip.id === clipId);
  if (!it) return;
  const v = versionById(it.clip.versionId)!;
  const local = it.clip.srcStart + (finalTime - it.start);
  const refT = localToRef(v, local);
  mutateClips((clips) => splitClipFn(clips, clipId, refT, p.versions));
}

export function mergeClipWithNext(clipId: string) {
  const p = get().project!;
  mutateClips((clips) => mergeWithNext(clips, clipId, p.versions));
}

export function deleteClip(clipId: string) {
  mutateClips((clips) => clips.filter((c) => c.id !== clipId));
  validateSelection();
}

export function updateClip(clipId: string, patch: Partial<Pick<FinalClip, 'crossfade' | 'gainDb'>>, history = true) {
  mutate((d) => {
    const c = d.final?.clips.find((x) => x.id === clipId);
    if (c) Object.assign(c, patch);
  }, history);
}

export function setAllCrossfades(sec: number) {
  mutate((d) => {
    d.final?.clips.forEach((c, i) => { if (i > 0) c.crossfade = sec; });
    d.settings.defaultCrossfadeMs = Math.round(sec * 1000);
  });
}

export function resolveTie(clipId: string, versionId: string) {
  const p = get().project!;
  const v = versionById(versionId);
  const ref = versionById(p.referenceId);
  if (!v) return;
  mutateClips((clips) => clips.map((c) => (c.id === clipId ? { ...retargetClip(c, v, ref?.analysis?.loudnessDb, p.final?.autoGain ?? true), flags: { ...retargetClip(c, v, ref?.analysis?.loudnessDb, p.final?.autoGain ?? true).flags, tieResolved: true } } : c)));
}

export function updateSettings(patch: Partial<Project['settings']>) {
  mutate((d) => { Object.assign(d.settings, patch); }, false);
}

// ---------------------------------------------------------------- Export

type DownloadsNs = { save: (r: { filename: string; data: Blob }) => Promise<unknown> };
/** Download-Schnittstelle der Artefakt-Umgebung (claude.ai), sonst null. */
export function hostDownloads(): Promise<DownloadsNs | null> {
  const c = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
  if (!c?.use) return Promise.resolve(null);
  return c.use('downloads').then((d) => (d as DownloadsNs) ?? null, () => null);
}

async function download(blob: Blob, name: string): Promise<boolean> {
  const host = await hostDownloads();
  if (host) {
    try { await host.save({ filename: name, data: blob }); return true; }
    catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === 'declined') toast('Speichern abgebrochen', 'warn');
      else toast('Datei konnte hier nicht gespeichert werden (' + (code ?? 'unbekannt') + ')', 'error');
      return false;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

export async function exportFinal(format: 'mp3' | 'wav', quality: number) {
  const p = get().project;
  const buf = await ensureFinalBuffer();
  if (!p || !buf) { toast('Kein finaler Song zum Exportieren', 'warn'); return; }
  const base = `${p.name} - Final`.replace(/[\\/:*?"<>|]/g, '_');
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  if (format === 'wav') {
    set({ busy: 'Erzeuge WAV …' });
    try {
      await new Promise((r) => setTimeout(r, 20));
      const wav = encodeWav([L, R], buf.sampleRate, quality === 24 ? 24 : 16);
      // In der Artefakt-Ansicht sind .wav-Downloads nicht erlaubt -> WAV unkomprimiert in ein ZIP packen.
      const ok = (await hostDownloads())
        ? await download(await zipStore(base + '.wav', wav), base + ' (WAV).zip')
        : await download(wav, base + '.wav');
      if (ok) toast('WAV exportiert');
    } finally { set({ busy: null }); }
    return;
  }
  set({ busy: 'Kodiere MP3 … 0 %' });
  try {
    const blob = await new Promise<Blob>((resolve, reject) => {
      const w = new Worker(new URL('../workers/mp3.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => {
        if (e.data.progress != null) set({ busy: `Kodiere MP3 … ${Math.round(e.data.progress * 100)} %` });
        if (e.data.blob) { resolve(e.data.blob); w.terminate(); }
      };
      w.onerror = (e) => { reject(new Error(e.message)); w.terminate(); };
      w.postMessage({ left: L.slice(), right: R.slice(), sampleRate: buf.sampleRate, kbps: quality });
    });
    if (await download(blob, base + '.mp3')) toast('MP3 exportiert');
  } catch (e) {
    toast('MP3-Export fehlgeschlagen: ' + (e as Error).message, 'error');
  } finally { set({ busy: null }); }
}

/** Für Tests/E2E: Zugriff auf interne Daten */
if (typeof window !== 'undefined') {
  (window as unknown as { __sf: unknown; __sfStore: unknown }).__sf = { get, engine, buffers, ensureFinalBuffer };
  (window as unknown as { __sfStore: unknown; __sfSetRef: unknown }).__sfStore = useStore;
  (window as unknown as { __sfSetRef: unknown }).__sfSetRef = (id: string) => setReference(id);
}

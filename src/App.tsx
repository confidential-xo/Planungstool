import { useEffect, useState } from 'react';
import * as S from './state/store';
import { useStore } from './state/store';
import { engine } from './audio/engine';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { Timeline } from './components/Timeline';
import { PlayerBar } from './components/PlayerBar';
import { FinalLane } from './components/FinalLane';
import { RightPanel } from './components/RightPanel';
import { MobileNav, MobileSheet, SelectionBar } from './components/Mobile';
import { useIsMobile } from './components/hooks';
import { ResultDialog, ProjectsDialog, CommentDialog, Toast, Busy, ConfirmDialog } from './components/Dialogs';
import type { Grade } from './types';

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
}

function onKey(e: KeyboardEvent) {
  if (isTyping(e)) return;
  const st = useStore.getState();
  if (!st.project) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) S.redo(); else S.undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); S.redo(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); void S.save(true); return; }
  if (mod || e.altKey) return;
  if (st.commentDraft || st.projectsOpen || st.confirmReq) return;
  if (/^[1-6]$/.test(e.key)) { e.preventDefault(); S.rate(Number(e.key) as Grade); return; }
  switch (e.key) {
    case '0': e.preventDefault(); S.closeLive(); break;
    case ' ': e.preventDefault(); if (engine.source?.kind === 'final') void S.toggleFinal(); else S.togglePlay(); break;
    case 'Tab': e.preventDefault(); S.abToggle(); break;
    case 'ArrowLeft': e.preventDefault(); S.nudge(e.shiftKey ? -1 : -5); break;
    case 'ArrowRight': e.preventDefault(); S.nudge(e.shiftKey ? 1 : 5); break;
    case 'ArrowUp':
    case 'ArrowDown': {
      e.preventDefault();
      const vs = st.project.versions;
      const i = vs.findIndex((v) => v.id === st.activeVersionId);
      const j = Math.max(0, Math.min(vs.length - 1, i + (e.key === 'ArrowUp' ? -1 : 1)));
      if (vs[j]) S.setActiveVersion(vs[j].id);
      break;
    }
    case 'Home': e.preventDefault(); S.closeLive(); engine.seek(0); break;
    case 'k': case 'K': e.preventDefault(); S.startComment(); break;
    case 'f': case 'F': e.preventDefault(); void S.toggleFinal(); break;
    case '+': case '=': S.updateSettings({ pxPerSec: Math.min(600, st.project.settings.pxPerSec * 1.4) }); break;
    case '-': S.updateSettings({ pxPerSec: Math.max(2, st.project.settings.pxPerSec / 1.4) }); break;
    case 'Escape': useStore.setState({ selection: null, rangeSel: null, resultOpen: false }); break;
    case 'Delete':
    case 'Backspace': {
      const sel = st.selection;
      if (st.rangeSel) { S.clearRange(st.rangeSel.versionId, st.rangeSel.start, st.rangeSel.end); useStore.setState({ rangeSel: null }); }
      else if (sel?.kind === 'rating') S.deleteRating(sel.versionId, sel.id);
      else if (sel?.kind === 'section') S.deleteSection(sel.id);
      else if (sel?.kind === 'comment') S.deleteComment(sel.id);
      else if (sel?.kind === 'clip') void S.ask('Passage aus dem finalen Song entfernen?', 'Entfernen').then((ok) => ok && S.deleteClip(sel.id));
      break;
    }
  }
}

export default function App() {
  const project = useStore((s) => s.project);
  const mobile = useIsMobile();
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    void S.boot();
    window.addEventListener('keydown', onKey);
    const unlock = () => void engine.resume();
    // iOS: Web Audio auch bei Stummschalter wiedergeben (falls unterstützt)
    try { const as = (navigator as unknown as { audioSession?: { type: string } }).audioSession; if (as) as.type = 'playback'; } catch { /* optional */ }
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('touchend', unlock);
    window.addEventListener('click', unlock);
    const beforeUnload = () => S.flushOnUnload();
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', beforeUnload);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', unlock); window.removeEventListener('touchend', unlock); window.removeEventListener('click', unlock); window.removeEventListener('beforeunload', beforeUnload); window.removeEventListener('pagehide', beforeUnload); };
  }, []);

  if (!project) return <div className="flex h-[100dvh] items-center justify-center text-ink-400">SongFusion wird geladen …</div>;

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-ink-950 text-ink-100"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
      onDrop={(e) => { e.preventDefault(); setDrag(false); void S.addFiles(Array.from(e.dataTransfer.files)); }}>
      <TopBar />
      <div className="flex min-h-0 flex-1">
        {!mobile && <Sidebar />}
        <main className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1"><Timeline /></div>
          {mobile && <SelectionBar />}
          <PlayerBar />
          <FinalLane />
        </main>
        {!mobile && <RightPanel />}
      </div>
      {mobile && <MobileNav />}
      {mobile && <MobileSheet />}
      <ResultDialog />
      <ProjectsDialog />
      <CommentDialog />
      <Toast />
      <Busy />
      <ConfirmDialog />
      {drag && (
        <div className="pointer-events-none fixed inset-0 z-[300] flex items-center justify-center bg-accent/20 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-accent bg-ink-900/90 px-10 py-8 text-lg font-semibold">MP3-Dateien hier ablegen</div>
        </div>
      )}
    </div>
  );
}

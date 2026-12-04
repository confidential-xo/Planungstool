import { useRef, useState } from 'react';
import { Upload, Save, Download, Undo2, Redo2, FolderOpen, Wand2, Check, Loader2, ChevronDown, MoreVertical } from 'lucide-react';
import { useIsMobile } from './hooks';
import * as S from '../state/store';
import { useStore } from '../state/store';

export function TopBar() {
  const project = useStore((s) => s.project)!;
  const saveState = useStore((s) => s.saveState);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const fileRef = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const mobile = useIsMobile();
  const exportItems: [string, 'mp3' | 'wav', number][] = [
    ['MP3 · 320 kbit/s', 'mp3', 320],
    ['MP3 · 192 kbit/s', 'mp3', 192],
    ['WAV · 16 bit', 'wav', 16],
    ['WAV · 24 bit', 'wav', 24],
  ];
  const fileInput = (
    <input ref={fileRef} type="file" accept="audio/*,.mp3" multiple hidden data-testid="file-input"
      onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void S.addFiles(f); }} />
  );

  if (mobile) {
    const canExport = !!project.final?.clips.length;
    const item = 'flex w-full items-center gap-2 px-4 py-3 text-left text-sm hover:bg-ink-700 disabled:opacity-40';
    return (
      <header className="flex shrink-0 items-center gap-1.5 border-b border-ink-700 bg-ink-950 px-2 pb-2 landscape:pb-1" style={{ paddingTop: 'max(6px, env(safe-area-inset-top))', paddingLeft: 'max(8px, env(safe-area-inset-left))', paddingRight: 'max(8px, env(safe-area-inset-right))' }}>
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-fuchsia-500 max-[400px]:hidden">
          <svg viewBox="0 0 32 32" className="h-5 w-5"><path d="M4 17h3l2-7 3 13 3-17 3 12 2-4h4" stroke="white" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <input key={project.id} defaultValue={project.name}
          onBlur={(e) => e.target.value !== project.name && S.renameProject(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-1 font-semibold focus:border-accent focus:bg-ink-900 focus:outline-none"
          aria-label="Projektname" data-testid="project-name" />
        <button className="icon-btn" disabled={!canUndo} onClick={S.undo} aria-label="Rückgängig"><Undo2 size={18} /></button>
        <button className="icon-btn" disabled={!canRedo} onClick={S.redo} aria-label="Wiederholen"><Redo2 size={18} /></button>
        <button className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-accent to-fuchsia-500 px-3 text-sm font-bold text-white shadow-lg shadow-fuchsia-500/25 active:scale-[0.98] disabled:opacity-50"
          onClick={() => void S.generateBest()} disabled={!project.versions.length} data-testid="generate" aria-label="Besten Song erstellen">
          <Wand2 size={16} /> Erstellen
        </button>
        <div className="relative">
          <button className="icon-btn" onClick={() => setMenuOpen((o) => !o)} aria-label="Menü" aria-expanded={menuOpen} data-testid="menu-btn"><MoreVertical size={20} /></button>
          {menuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-full z-50 mt-1 w-64 overflow-hidden rounded-xl border border-ink-600 bg-ink-850 py-1 shadow-2xl" onClick={() => setMenuOpen(false)}>
                <button className={item} onClick={() => fileRef.current?.click()} data-testid="upload-btn"><Upload size={16} /> MP3 hochladen</button>
                <button className={item} onClick={() => useStore.setState({ projectsOpen: true })}><FolderOpen size={16} /> Projekte</button>
                <button className={item} onClick={() => void S.save(true)} data-testid="save">
                  {saveState === 'saved' ? <Check size={16} className="text-green-400" /> : <Save size={16} />} {saveState === 'saved' ? 'Gespeichert' : 'Speichern'}
                </button>
                <div className="mx-4 my-1 border-t border-ink-700" />
                <div className="px-4 pb-1 pt-1.5 text-[11px] text-ink-400">Finalen Song exportieren</div>
                {exportItems.map(([label, f, q]) => (
                  <button key={label} className={item} disabled={!canExport} data-testid={`export-${f}-${q}`} onClick={() => void S.exportFinal(f, q)}>
                    <Download size={16} /> {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        {fileInput}
      </header>
    );
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-ink-700 bg-ink-950 px-3">
      <div className="flex items-center gap-2 pr-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-fuchsia-500 shadow-lg shadow-accent/30">
          <svg viewBox="0 0 32 32" className="h-5 w-5"><path d="M4 17h3l2-7 3 13 3-17 3 12 2-4h4" stroke="white" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <div className="leading-none">
          <div className="text-sm font-bold tracking-tight">SongFusion</div>
          <div className="text-[10px] text-ink-400">MP3-Song-Editor</div>
        </div>
      </div>
      <input
        key={project.id}
        defaultValue={project.name}
        onBlur={(e) => e.target.value !== project.name && S.renameProject(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        className="w-56 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm font-semibold hover:border-ink-600 focus:border-accent focus:bg-ink-900 focus:outline-none"
        title="Projektname"
        data-testid="project-name"
      />
      <button className="btn" onClick={() => useStore.setState({ projectsOpen: true })}><FolderOpen size={15} /> Projekte</button>
      <button className="btn" onClick={() => fileRef.current?.click()} data-testid="upload-btn"><Upload size={15} /> MP3 hochladen</button>
      {fileInput}
      <div className="flex items-center">
        <button className="icon-btn" disabled={!canUndo} onClick={S.undo} title="Rückgängig (Strg+Z)"><Undo2 size={16} /></button>
        <button className="icon-btn" disabled={!canRedo} onClick={S.redo} title="Wiederholen (Strg+Umschalt+Z)"><Redo2 size={16} /></button>
      </div>
      <div className="flex-1" />
      <button
        className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-accent to-fuchsia-500 px-5 py-2 text-sm font-bold text-white shadow-lg shadow-fuchsia-500/25 transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
        onClick={() => void S.generateBest()}
        disabled={!project.versions.length}
        data-testid="generate"
      >
        <Wand2 size={17} /> Besten Song erstellen
      </button>
      <button className="btn" onClick={() => void S.save(true)} data-testid="save" title="Speichern (Strg+S)">
        {saveState === 'saving' ? <Loader2 size={15} className="animate-spin" /> : saveState === 'saved' ? <Check size={15} className="text-green-400" /> : <Save size={15} />}
        {saveState === 'saved' ? 'Gespeichert' : 'Speichern'}
      </button>
      <div className="relative">
        <button className="btn" onClick={() => setExportOpen((o) => !o)} disabled={!project.final?.clips.length} data-testid="export-btn">
          <Download size={15} /> Exportieren <ChevronDown size={13} />
        </button>
        {exportOpen && (
          <div className="absolute right-0 top-full z-50 mt-1 w-56 overflow-hidden rounded-lg border border-ink-600 bg-ink-850 py-1 text-sm shadow-2xl" onMouseLeave={() => setExportOpen(false)}>
            {exportItems.map(([label, f, q]) => (
              <button key={label} className="block w-full px-3 py-2 text-left hover:bg-ink-700" data-testid={`export-${f}-${q}`}
                onClick={() => { setExportOpen(false); void S.exportFinal(f, q); }}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

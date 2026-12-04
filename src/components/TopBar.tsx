import { useRef, useState } from 'react';
import { Upload, Save, Download, Undo2, Redo2, FolderOpen, Wand2, Check, Loader2, ChevronDown } from 'lucide-react';
import * as S from '../state/store';
import { useStore } from '../state/store';

export function TopBar() {
  const project = useStore((s) => s.project)!;
  const saveState = useStore((s) => s.saveState);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const fileRef = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false);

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
      <input ref={fileRef} type="file" accept="audio/*,.mp3" multiple hidden data-testid="file-input"
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; void S.addFiles(f); }} />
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
            {[
              ['MP3 · 320 kbit/s', 'mp3', 320],
              ['MP3 · 192 kbit/s', 'mp3', 192],
              ['WAV · 16 bit', 'wav', 16],
              ['WAV · 24 bit', 'wav', 24],
            ].map(([label, f, q]) => (
              <button key={label as string} className="block w-full px-3 py-2 text-left hover:bg-ink-700" data-testid={`export-${f}-${q}`}
                onClick={() => { setExportOpen(false); void S.exportFinal(f as 'mp3' | 'wav', q as number); }}>
                {label as string}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

import { openDB, type IDBPDatabase } from 'idb';
import type { Project, ProjectMeta } from '../types';

interface AudioRecord { id: string; projectId: string; blob: Blob; fileName: string }

let dbp: Promise<IDBPDatabase | null> | null = null;
/** Ist IndexedDB nicht verfügbar (z. B. in einer eingebetteten Ansicht), wird nur im Arbeitsspeicher gespeichert. */
export let persistent = true;
const memProjects = new Map<string, Project>();
const memAudio = new Map<string, AudioRecord>();
function db(): Promise<IDBPDatabase | null> {
  if (!dbp) {
    dbp = (async () => {
      try {
        if (typeof indexedDB === 'undefined') throw new Error('no idb');
        return await Promise.race([
          openDB('songfusion', 1, {
            upgrade(d) {
              d.createObjectStore('projects', { keyPath: 'id' });
              const a = d.createObjectStore('audio', { keyPath: 'id' });
              a.createIndex('projectId', 'projectId');
            },
          }),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('idb timeout')), 4000)),
        ]);
      } catch {
        persistent = false;
        return null;
      }
    })();
  }
  return dbp;
}

export async function saveProject(p: Project) {
  const d = await db();
  if (!d) { memProjects.set(p.id, structuredClone(p)); return; }
  await d.put('projects', p);
}

export async function loadProject(id: string): Promise<Project | undefined> {
  const d = await db();
  if (!d) { const p = memProjects.get(id); return p && structuredClone(p); }
  return d.get('projects', id);
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const d0 = await db();
  const all: Project[] = d0 ? await d0.getAll('projects') : [...memProjects.values()];
  return all
    .map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, versionCount: p.versions.length }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string) {
  const d = await db();
  if (!d) {
    memProjects.delete(id);
    for (const [k, r] of memAudio) if (r.projectId === id) memAudio.delete(k);
    return;
  }
  const tx = d.transaction(['projects', 'audio'], 'readwrite');
  await tx.objectStore('projects').delete(id);
  const idx = tx.objectStore('audio').index('projectId');
  for (let cur = await idx.openCursor(id); cur; cur = await cur.continue()) await cur.delete();
  await tx.done;
}

export async function saveAudio(rec: AudioRecord) {
  const d = await db();
  if (!d) { memAudio.set(rec.id, rec); return; }
  await d.put('audio', rec);
}

export async function loadAudio(id: string): Promise<AudioRecord | undefined> {
  const d = await db();
  if (!d) return memAudio.get(id);
  return d.get('audio', id);
}

export async function deleteAudio(id: string) {
  const d = await db();
  if (!d) { memAudio.delete(id); return; }
  await d.delete('audio', id);
}

/** localStorage, das in eingeschränkten Umgebungen nicht wirft. */
export const ls = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* nicht verfügbar */ } },
  remove(k: string) { try { localStorage.removeItem(k); } catch { /* nicht verfügbar */ } },
};

export async function requestPersistence() {
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch { /* optional */ }
}

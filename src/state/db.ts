import { openDB, type IDBPDatabase } from 'idb';
import type { Project, ProjectMeta } from '../types';

interface AudioRecord { id: string; projectId: string; blob: Blob; fileName: string }

let dbp: Promise<IDBPDatabase> | null = null;
function db() {
  if (!dbp) {
    dbp = openDB('songfusion', 1, {
      upgrade(d) {
        d.createObjectStore('projects', { keyPath: 'id' });
        const a = d.createObjectStore('audio', { keyPath: 'id' });
        a.createIndex('projectId', 'projectId');
      },
    });
  }
  return dbp;
}

export async function saveProject(p: Project) {
  await (await db()).put('projects', p);
}

export async function loadProject(id: string): Promise<Project | undefined> {
  return (await db()).get('projects', id);
}

export async function listProjects(): Promise<ProjectMeta[]> {
  const all: Project[] = await (await db()).getAll('projects');
  return all
    .map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt, versionCount: p.versions.length }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteProject(id: string) {
  const d = await db();
  const tx = d.transaction(['projects', 'audio'], 'readwrite');
  await tx.objectStore('projects').delete(id);
  const idx = tx.objectStore('audio').index('projectId');
  for (let cur = await idx.openCursor(id); cur; cur = await cur.continue()) await cur.delete();
  await tx.done;
}

export async function saveAudio(rec: AudioRecord) {
  await (await db()).put('audio', rec);
}

export async function loadAudio(id: string): Promise<AudioRecord | undefined> {
  return (await db()).get('audio', id);
}

export async function deleteAudio(id: string) {
  await (await db()).delete('audio', id);
}

export async function requestPersistence() {
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch { /* optional */ }
}

// The computer's export folders, as they're looked through on another device. Paths are "Album/Loops/kick.wav".
import type { FolderRoot } from '@shared/types';

import { joinPath } from './exportFiles';

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean);

/** What to tell the other devices: the songs in Pocket, where they are. `known`: path → song (null: not in Pocket). */
export function mapOf(roots: { path: string; name: string }[], files: { path: string }[], songOf: (path: string) => string | null): FolderRoot[] {
  return roots.map((r) => {
    const inside = joinPath(r.path, '');
    return {
      name: r.name,
      songs: files.flatMap((f): [string, string][] => {
        const id = f.path.startsWith(inside) ? songOf(f.path) : null;
        return id ? [[parts(f.path.slice(inside.length)).join('/'), id]] : [];
      }),
    };
  });
}

/** A folder on some computer. `at`: its path inside the root, "" for the root itself. */
export interface FolderPlace {
  device: string;
  root: string;
  at: string;
}
/** Its page. The names are packed up, since they can have anything in them. */
export const pathTo = (p: FolderPlace) => `/collections/folders/${btoa(encodeURIComponent(JSON.stringify([p.device, p.root, p.at]))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')}` as const;
export function placeIn(packed: string): FolderPlace {
  try {
    const [device, root, at] = JSON.parse(decodeURIComponent(atob(packed.replace(/-/g, '+').replace(/_/g, '/')))) as string[];
    return { device: device ?? '', root: root ?? '', at: at ?? '' };
  } catch {
    return { device: '', root: '', at: '' };
  }
}

export interface FolderView {
  folders: { name: string; path: string; songs: number }[];
  /** Song ids by file name, each once. */
  songs: string[];
}

/** What's in one folder. `at`: its path inside the root, "" for the root itself. `has`: the song still exists. */
export function lookIn(root: FolderRoot, at: string, has: (id: string) => boolean): FolderView {
  const under = at ? `${at}/` : '';
  const folders = new Map<string, Set<string>>();
  const songs = new Map<string, string>();
  for (const [path, id] of root.songs) {
    if (!path.startsWith(under) || !has(id)) continue;
    const rest = path.slice(under.length);
    const slash = rest.indexOf('/');
    if (slash < 0) {
      if (!songs.has(id)) songs.set(id, rest);
    } else {
      const name = rest.slice(0, slash);
      folders.set(name, (folders.get(name) ?? new Set()).add(id));
    }
  }
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return {
    folders: [...folders].map(([name, ids]) => ({ name, path: under + name, songs: ids.size })).sort((a, b) => order.compare(a.name, b.name)),
    songs: [...songs].sort((a, b) => order.compare(a[1], b[1])).map(([id]) => id),
  };
}

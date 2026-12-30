// An export from the editor: making the file, then sending it to Pocket or saving it here. Kept outside
// the page, so it goes on (and still shows) when you look at something else meanwhile.
import { Platform } from 'react-native';
import { create } from 'zustand';

import { isLocalId } from '@/lib/localLibrary';
import { saveMade } from '@/lib/saveFile';
import { thisDevice } from '@/lib/uploadTo';
import { trackById } from '@/stores/library';
import { ui } from '@/stores/ui';
import { type UploadItem, useUploads } from '@/stores/uploads';
import { extOfKind, type Kind } from './kinds';
import { makeFiles, versionName } from './save';
import { useEditor } from './store';

export type ExportTo = { kind: Kind } & ({ to: 'pocket'; what: 'song' | 'songs' | { versionOf: string }; local: boolean } | { to: 'computer'; what: 'file' | 'files' });

interface Exporting {
  phase: 'idle' | 'making' | 'sending' | 'done' | 'failed';
  label: string;
  /** 0 to 1, over all of it. */
  progress: number;
  /** Why it failed. */
  error?: string;
  /** What opens when it's done. */
  track?: string;
}

const IDLE: Exporting = { phase: 'idle', label: '', progress: 0 };
export const useExporting = create<Exporting>(() => IDLE);
const set = useExporting.setState;

/** The panel opens on what was picked last. */
export let lastTo: ExportTo['to'] = 'pocket';
/** So does the kind of file, for each of the two. */
export const lastKind: Record<ExportTo['to'], Kind> = { pocket: 'wav', computer: 'wav' };

/** Making the file is quick next to sending it. */
const MAKING = 0.15;
const DONE_MS = 6000;
export const EXPORT_KEY = 'editor-export:';
let runs = 0;
/** The uploads of this export, by key, and what became of them. */
let sent = new Map<string, UploadItem | null>();
let leaving: ReturnType<typeof setTimeout> | undefined;

export function reset() {
  clearTimeout(leaving);
  sent = new Map();
  useExporting.setState(IDLE, true);
}
function finish(label: string, track?: string) {
  sent = new Map();
  set({ phase: 'done', label, progress: 1, error: undefined, track });
  clearTimeout(leaving);
  leaving = setTimeout(reset, DONE_MS);
}

/** Louder than a file can hold, and it's cut off there. That's for whoever made it to know, not to be fixed or hidden here. */
async function loudEnough(peak: number): Promise<boolean> {
  const over = 20 * Math.log10(peak);
  if (!(over > 0.05)) return true;
  return ui.confirm({
    title: 'Too loud in places',
    message: `At its loudest this goes ${over.toFixed(1)} dB over what a file can hold, so it will distort there. Turn clips down to fix that.`,
    confirmLabel: 'Export anyway',
  });
}

export async function startExport(e: ExportTo) {
  if (['making', 'sending'].includes(useExporting.getState().phase)) return;
  const { edit } = useEditor.getState();
  if (!edit.clips.some((c) => !c.muted)) return ui.toast('Every clip is muted.');
  // One that failed makes room.
  cancelExport();
  lastTo = e.to;
  lastKind[e.to] = e.kind;
  const run = ++runs;
  const each = e.what === 'songs' || e.what === 'files';
  const share = e.to === 'pocket' ? MAKING : 1;
  set({ phase: 'making', label: 'Making the file', progress: 0 });
  try {
    const song = typeof e.what === 'object' ? trackById(e.what.versionOf) : undefined;
    if (typeof e.what === 'object' && !song) throw new Error('That song isn’t in Pocket any more.');
    const name = song && versionName(song);
    const made = await makeFiles(each, e.kind, (part) => set({ progress: part * share }));
    if (!(await loudEnough(Math.max(...made.map((m) => m.peak))))) {
      made.forEach((m) => m.file.dispose?.());
      return reset();
    }
    if (e.to === 'computer') {
      const n = await saveMade(made.map((m) => m.file));
      // The iPhone's share sheet says for itself how it went.
      return n && Platform.OS === 'web' ? finish(n === 1 ? 'Saved' : `Saved ${n} files`) : reset();
    }
    const files = made.map((m, i) => ({
      ...m.file,
      key: `${EXPORT_KEY}${run}:${i}`,
      ...(song ? { name: `${name}.${extOfKind(e.kind)}` } : { newSong: m.name }),
    }));
    sent = new Map(files.map((f) => [f.key, null]));
    set({ phase: 'sending', label: e.local || isLocalId(song?.id) ? 'Adding to Pocket' : 'Uploading to Pocket' });
    useUploads.getState().enqueue(files, song ? { trackId: song.id } : { local: e.local });
  } catch (x) {
    set({ phase: 'failed', label: 'Didn’t work', error: (x as Error).message || 'Try again.' });
  }
}

/** Follows its uploads. They leave the list by themselves a moment after they're done. */
useUploads.subscribe(({ items }) => {
  if (!sent.size) return;
  const now = new Map(items.flatMap((i) => (i.key && sent.has(i.key) ? [[i.key, i] as const] : [])));
  for (const key of sent.keys()) {
    const i = now.get(key);
    if (i) sent.set(key, i);
    // Taken off the list before it was done: cancelled.
    else if (sent.get(key) && sent.get(key)!.status !== 'done') sent.delete(key);
  }
  const all = [...sent.values()].filter((i) => i !== null);
  if (!sent.size) return reset();
  if (all.length < sent.size) return;
  const done = all.filter((i) => i.status === 'done');
  const failed = all.filter((i) => i.status === 'error');
  if (done.length === all.length) {
    const [one] = done;
    const label = done.length > 1 ? `Added ${done.length} songs` : one!.same ? `Same as version ${one!.versionNumber}` : one!.versionNumber && one!.versionNumber > 1 ? `Saved as version ${one!.versionNumber}` : one!.local ? `Kept on ${thisDevice}` : 'Added to Pocket';
    return finish(label, done.length === 1 ? one!.trackId : undefined);
  }
  const size = all.reduce((n, i) => n + i.size, 0) || 1;
  const part = all.reduce((n, i) => n + (i.status === 'done' || i.status === 'finishing' ? i.size : i.sent), 0) / size;
  // The last bit is the server filing it.
  const progress = MAKING + part * (0.96 - MAKING);
  if (failed.length + done.length === all.length) return set({ phase: 'failed', label: 'Didn’t upload', progress, error: failed[0]!.error });
  const many = all.length > 1 ? ` ${Math.min(all.length, done.length + 1)} of ${all.length}` : '';
  set({ phase: 'sending', label: `${all.every((i) => i.local) ? 'Adding' : 'Uploading'}${many || ' to Pocket'}`, progress, error: undefined });
});

const uploadsOf = () => useUploads.getState().items.filter((i) => i.key && sent.has(i.key));
export function retryExport() {
  const failed = uploadsOf().filter((i) => i.status === 'error');
  if (!failed.length) return reset(); // making it went wrong: the button is there again
  failed.forEach((i) => useUploads.getState().retry(i.id));
}
/** What's already in Pocket stays there. */
export function cancelExport() {
  const mine = uploadsOf().filter((i) => i.status !== 'done');
  reset();
  mine.forEach((i) => useUploads.getState().cancel(i.id));
}

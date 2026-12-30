// The files the editor makes. Where they go is in exporting.ts.
import * as E from '@shared/edit';
import { stripAudioExt, type Track } from '@shared/types';

import type { UploadSource } from '@/lib/source';
import { trackById } from '@/stores/library';
import type { Kind } from './kinds';
import { maker } from './make';
import { sourceOf } from './sources';
import { projectName, useEditor } from './store';

const title = () => projectName(useEditor.getState()).trim() || 'Untitled';
export const heard = () => {
  const { edit, sel } = useEditor.getState();
  const clips = edit.clips.filter((c) => !c.muted);
  const mine = clips.filter((c) => sel.includes(c.id));
  // Several selected: just those. (One is usually only the last one clicked.)
  return mine.length > 1 ? mine : clips;
};
export const savesOnlySelected = () => heard().length < useEditor.getState().edit.clips.filter((c) => !c.muted).length;
/** What a WAV of these clips is like. */
export function shapeOf(edit: E.Edit) {
  const clips = edit.clips.filter((c) => !c.muted);
  if (!clips.length) return null;
  const { format } = E.formatFor([...new Set(clips.map((c) => c.src))].map((id) => sourceOf(id).file.wav));
  const seconds = Math.max(...clips.map((c) => E.endOf(c, sourceOf)));
  return { ...format, seconds, bytes: Math.round(seconds * format.rate) * format.frame };
}

/** The whole track as one file, or `each` clip as one of its own. `onProgress` hears 0 to 1. */
export async function makeFiles(each: boolean, kind: Kind, onProgress: (part: number) => void): Promise<{ name: string; file: UploadSource; peak: number }[]> {
  const { edit } = useEditor.getState();
  const clips = heard();
  const names = each ? E.clipNames(clips, title(), sourceOf) : [title()];
  const edits = each ? clips.map((c) => E.alone(c)) : [edit];
  const all = edits.reduce((n, x) => n + (shapeOf(x)?.bytes ?? 0), 0) || 1;
  const make = maker();
  let made = 0;
  const out = [];
  for (const [i, x] of edits.entries()) out.push({ name: names[i]!, ...(await make(x, names[i]!, (n) => onProgress(Math.min(1, (made += n) / all)), kind)) });
  return out;
}

/** Songs on the track that can get the result as a new version. */
export function songsUsed(edit: E.Edit) {
  const ids = [...new Set(edit.clips.map((c) => sourceOf(c.src).song?.id).filter((x) => x !== undefined))];
  return ids.flatMap((id) => {
    const t = trackById(id);
    return t ? [t] : [];
  });
}

/** A version made from a song is called like the file it came from. */
export function versionName(song: Track): string {
  const { edit } = useEditor.getState();
  const from = edit.clips.map((c) => sourceOf(c.src)).find((s) => s.song?.id === song.id)?.song?.version.filename ?? `${song.title}.wav`;
  return `${stripAudioExt(from).replace(/ edit$/i, '')} edit`;
}

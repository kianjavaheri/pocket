// The files the editor makes. Where they go is in exporting.ts.
import * as E from '@shared/edit';
import { stripAudioExt, type Track } from '@shared/types';

import type { UploadSource } from '@/lib/source';
import { newFile } from '@/lib/wavFiles';
import { trackById } from '@/stores/library';
import { sourceOf } from './sources';
import { projectName, useEditor } from './store';

/** A whole file at another rate. Kept for the length of one save: clips often share a file. */
function resampler() {
  const done = new Map<string, Promise<Float32Array[]>>();
  return (id: string, rate: number) => {
    const key = `${id} ${rate}`;
    let job = done.get(key);
    if (!job) {
      done.clear();
      done.set(
        key,
        (job = (async () => {
          const s = sourceOf(id);
          const { buffer } = s;
          let out = buffer;
          if (buffer.sampleRate !== rate) {
            const ctx = new OfflineAudioContext(buffer.numberOfChannels, Math.ceil((buffer.length / buffer.sampleRate) * rate), rate);
            const node = ctx.createBufferSource();
            node.buffer = buffer;
            node.connect(ctx.destination);
            node.start();
            out = await ctx.startRendering();
          }
          return Array.from({ length: out.numberOfChannels }, (_, c) => out.getChannelData(c));
        })()),
      );
    }
    return job;
  };
}

/** Lets the window draw. (Not a timer: those wait a full second while the window is hidden.) */
const breathe = () =>
  new Promise<void>((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });

async function make(edit: E.Edit, name: string, samples: ReturnType<typeof resampler>, onBytes: (n: number) => void): Promise<UploadSource> {
  const blocks = async function* () {
    let then = performance.now();
    for await (const block of E.render(edit, sourceOf, (id) => sourceOf(id).file, samples)) {
      yield block;
      onBytes(block.length);
      if (performance.now() - then > 25) {
        await breathe();
        then = performance.now();
      }
    }
  };
  return { ...(await newFile(`${name}.wav`, blocks())), bars: E.barsOf(edit, sourceOf) };
}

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
export async function makeFiles(each: boolean, onProgress: (part: number) => void): Promise<{ name: string; file: UploadSource }[]> {
  const { edit } = useEditor.getState();
  const clips = heard();
  const names = each ? E.clipNames(clips, title(), sourceOf) : [title()];
  const edits = each ? clips.map((c) => E.alone(c)) : [edit];
  const all = edits.reduce((n, x) => n + (shapeOf(x)?.bytes ?? 0), 0) || 1;
  const samples = resampler();
  let made = 0;
  const out = [];
  for (const [i, x] of edits.entries()) out.push({ name: names[i]!, file: await make(x, names[i]!, samples, (n) => onProgress(Math.min(1, (made += n) / all))) });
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

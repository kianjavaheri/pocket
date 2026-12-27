// The editor's way out: a new song, a new version, or files on this computer.
import * as E from '@shared/edit';
import { stripAudioExt } from '@shared/types';

import { addSongs } from '@/components/localSongs';
import { saveMade } from '@/lib/saveFile';
import type { UploadSource } from '@/lib/source';
import { newFile } from '@/lib/wavFiles';
import { trackById } from '@/stores/library';
import { ui } from '@/stores/ui';
import { useUploads } from '@/stores/uploads';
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

async function make(edit: E.Edit, name: string, samples = resampler()): Promise<UploadSource> {
  const made = await newFile(
    `${name}.wav`,
    E.render(edit, sourceOf, (id) => sourceOf(id).file, samples),
  );
  return { ...made, bars: E.barsOf(edit, sourceOf) };
}

const title = () => projectName(useEditor.getState()).trim() || 'Untitled';
const heard = () => {
  const { edit, sel } = useEditor.getState();
  const clips = edit.clips.filter((c) => !c.muted);
  const mine = clips.filter((c) => sel.includes(c.id));
  // Several selected: just those. (One is usually only the last one clicked.)
  return mine.length > 1 ? mine : clips;
};
export const savesOnlySelected = () => heard().length < useEditor.getState().edit.clips.filter((c) => !c.muted).length;
async function makeEach(): Promise<{ name: string; file: UploadSource }[]> {
  const clips = heard();
  const names = E.clipNames(clips, title(), sourceOf);
  const samples = resampler();
  const out = [];
  for (const [i, c] of clips.entries()) out.push({ name: names[i]!, file: await make(E.alone(c), names[i]!, samples) });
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

export async function saveTo(what: 'song' | 'songs' | 'file' | 'files' | { versionOf: string }) {
  const { edit } = useEditor.getState();
  if (!edit.clips.some((c) => !c.muted)) return ui.toast('Every clip is muted.');
  if (what === 'file') return void ((await saveMade([await make(edit, title())])) && ui.toast('Saved'));
  if (what === 'files') {
    const n = await saveMade((await makeEach()).map((m) => m.file));
    return void (n && ui.toast(`Saved ${n} files`));
  }
  if (what === 'songs') {
    const made = await makeEach();
    return addSongs(
      made.map((m) => ({ ...m.file, newSong: m.name })),
      () => ui.toast(`Adding ${made.length} songs`),
    );
  }
  if (what === 'song') {
    const name = title();
    return addSongs([{ ...(await make(edit, name)), newSong: name }], () => ui.toast(`Adding “${name}”`));
  }
  const song = trackById(what.versionOf);
  if (!song) return ui.toast('That song isn’t in Pocket any more.');
  const from = edit.clips.map((c) => sourceOf(c.src)).find((s) => s.song?.id === song.id)?.song?.version.filename ?? `${song.title}.wav`;
  useUploads.getState().enqueue([await make(edit, `${stripAudioExt(from).replace(/ edit$/i, '')} edit`)], { trackId: song.id });
  ui.toast(`Saving as a new version of “${song.title}”`);
}

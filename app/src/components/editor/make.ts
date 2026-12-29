// Browser and computer: clips as a WAV. make.native.ts does it on the iPhone.
import * as E from '@shared/edit';

import type { UploadSource } from '@/lib/source';
import { newFile } from '@/lib/wavFiles';
import { sourceOf } from './sources';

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

/** `onBytes` hears how much was added to the file each time. */
export type Make = (edit: E.Edit, name: string, onBytes: (n: number) => void) => Promise<UploadSource>;

/** For the files of one export. */
export function maker(): Make {
  const samples = resampler();
  return async (edit, name, onBytes) => {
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
  };
}

// Browser and computer: clips as a file. make.native.ts does it on the iPhone.
import * as E from '@shared/edit';
import { resample, stretch } from '@shared/speed';

import { breather, bufferOf } from '@/lib/breathe';
import { toFlac } from '@/lib/flac';
import { mp3Rate, toMp3 } from '@/lib/mp3';
import type { UploadSource } from '@/lib/source';
import { newFile } from '@/lib/wavFiles';
import { extOfKind, formatOf, KBPS, type Kind, MIME } from './kinds';
import { sourceOf } from './sources';
import { spedNow } from './sped';

/** A whole file at another rate, or faster or slower. Kept for the length of one save: clips often share a file. */
function resampler() {
  const done = new Map<string, Promise<Float32Array[]>>();
  /** As many as play at once: any fewer and layers would take turns throwing each other's out. */
  const MOST = E.MAX_LANES;
  return (id: string, rate: number, speed = 1, keepPitch = false) => {
    const key = `${id} ${rate} ${speed} ${keepPitch}`;
    let job = done.get(key);
    if (!job) {
      if (done.size >= MOST) done.delete(done.keys().next().value!);
      done.set(
        key,
        (job = (async () => {
          const s = sourceOf(id);
          const buffer = speed !== 1 && keepPitch ? (spedNow(id, speed) ?? (await bufferOf(s.buffer, (channels) => stretch(channels, s.buffer.sampleRate, speed, breather())))) : s.buffer;
          if (speed !== 1) {
            const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
            return resample(channels, (buffer.sampleRate / rate) * (keepPitch ? 1 : speed), breather());
          }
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

/**
 * `onBytes` hears how much was added to the file each time (as a WAV). `peak`: its loudest spot, where 1 is the
 * most the file can hold. Above that it was cut off.
 */
export type Make = (edit: E.Edit, name: string, onBytes: (n: number) => void, kind: Kind) => Promise<{ file: UploadSource; peak: number }>;

/** For the files of one export. */
export function maker(): Make {
  const samples = resampler();
  return async (edit, name, onBytes, kind) => {
    let peak = 0;
    const onPeak = (p: number) => (peak = Math.max(peak, p));
    const { format } = E.formatFor([...new Set(E.segmentsOf(edit, sourceOf).map((s) => s.src))].map((id) => sourceOf(id).file.wav));
    const ext = extOfKind(kind);
    const as = { ...formatOf(kind, format), rate: ext === 'mp3' ? mp3Rate(format.rate) : format.rate };
    /** How much of the original's WAV a piece of this one stands for. */
    const share = (format.rate * format.frame) / (as.rate * as.frame);
    const wav = E.render(edit, sourceOf, (id) => sourceOf(id).file, samples, { rate: as.rate, as, onPeak });
    const paced = async function* (from: AsyncGenerator<Uint8Array>) {
      let then = performance.now();
      for await (const block of from) {
        yield block;
        if (performance.now() - then > 25) {
          await breathe();
          then = performance.now();
        }
      }
    };
    const counted = async function* () {
      for await (const block of wav) {
        // In small pieces when it takes a while, so the progress moves.
        const step = ext === 'wav' ? block.length : as.frame * 48_000;
        for (let i = 0; i < block.length; i += step) {
          yield block.subarray(i, i + step);
          onBytes(Math.min(step, block.length - i) * share);
        }
      }
    };
    const sound = async () => {
      // Its header comes first, and says how long it is.
      const { value } = await wav.next();
      return { frames: new DataView((value as Uint8Array).buffer).getUint32(40, true) / as.frame, blocks: counted() };
    };
    let bytes: AsyncGenerator<Uint8Array>;
    if (ext === 'wav') bytes = counted();
    else {
      const { frames, blocks } = await sound();
      bytes = ext === 'flac' ? toFlac(blocks, as, frames) : toMp3(blocks, as, onPeak, KBPS[kind]);
    }
    const file = await newFile(`${name}.${ext}`, paced(bytes), MIME[ext]);
    return { file: { ...file, bars: E.barsOf(edit, sourceOf) }, peak };
  };
}

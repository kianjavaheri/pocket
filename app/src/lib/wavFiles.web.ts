// Desktop and browser: opens songs and videos as WAVs to cut from (shared/wav.ts does the cutting).
import { aacFile, pcmBytes, readAudioTrack } from '@shared/mp4';
import type { TrackVersion } from '@shared/types';
import { encode, type ReadBytes, readWav, type Wav, wavHeader } from '@shared/wav';

import { fromBrowserFile, type UploadSource } from './source';
import type { OpenFile, PickedVideo } from './wavFiles.types';

/** Longer than this, the decoded sound doesn't fit in the web view's memory. */
const MAX_MINUTES = 30;
/** Videos that can't be taken apart are read whole, up to here. */
const MAX_WHOLE = 500 * 1024 * 1024;

const readerOf = (blob: Blob): ReadBytes => async (a, b) => new Uint8Array(await blob.slice(a, b).arrayBuffer());
const asOpen = (blob: Blob, wav: Wav): OpenFile => ({ wav, read: readerOf(blob), dispose: () => {} });
const part = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>;
const breathe = () => new Promise((r) => setTimeout(r, 0));

/** The version's file, as it was uploaded. */
export async function fetchSong(v: TrackVersion): Promise<Blob> {
  const res = await fetch(v.url);
  if (!res.ok) throw new Error("This song couldn't be downloaded.");
  return res.blob();
}

/** An audio file. Anything but a WAV is decoded into a 24-bit one first. */
export async function openAudio(blob: Blob, durationMs?: number | null): Promise<OpenFile> {
  const wav = await readWav(blob.size, readerOf(blob));
  if (wav) return asOpen(blob, wav);
  if ((durationMs ?? 0) > MAX_MINUTES * 60_000) throw new Error(tooLong('Songs that aren’t WAVs'));
  return decoded(blob, await rateOf(blob), 24);
}

/** Just the sound of a video. */
export async function openVideo(video: PickedVideo): Promise<OpenFile> {
  const file = video.file!;
  const read = readerOf(file);
  // A damaged table throws somewhere inside: then it's worth trying the other way.
  const track = await readAudioTrack(file.size, read).catch(() => null);
  if (track === 'none') throw new Error("There's no sound in this video.");
  if (track?.kind === 'pcm') {
    const { rate, channels, bits, float } = track;
    const kind = { rate, channels, bits, float, frame: (channels * bits) / 8 };
    const parts: Blob[] = [];
    let size = 0;
    for await (const b of pcmBytes(track, read)) {
      size += b.length;
      parts.push(new Blob([part(b)]));
    }
    const frames = Math.floor(size / kind.frame);
    if (!frames) throw new Error("There's no sound in this video.");
    return asOpen(new Blob([wavHeader(kind, frames), ...parts]), { ...kind, frames, dataStart: 44 });
  }
  if (track) {
    if (track.duration > MAX_MINUTES * 60) throw new Error(tooLong('Videos'));
    const parts: Blob[] = [];
    for await (const b of aacFile(track, read)) parts.push(new Blob([part(b)]));
    return decoded(new Blob(parts), track.rate, 16);
  }
  if (file.size > MAX_WHOLE) throw new Error("This kind of video is too big to read here. An MP4 or MOV works at any size.");
  return decoded(file, 48_000, 16);
}

const tooLong = (what: string) => `${what} can be up to ${MAX_MINUTES} minutes long on the computer.`;

async function decoded(blob: Blob, rate: number, bits: 16 | 24): Promise<OpenFile> {
  let audio: AudioBuffer;
  try {
    audio = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error("There's no sound in this file, or it couldn't be read.");
  }
  if (!audio.length) throw new Error("There's no sound in this file.");
  const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, i) => audio.getChannelData(i));
  const kind = { rate, channels: channels.length, bits, float: false, frame: (channels.length * bits) / 8 };
  const parts: Blob[] = [];
  const STEP = 1 << 20;
  for (let i = 0; i < audio.length; i += STEP) {
    parts.push(new Blob([encode(channels, bits, i, Math.min(audio.length, i + STEP))]));
    await breathe();
  }
  return asOpen(new Blob([wavHeader(kind, audio.length), ...parts]), { ...kind, frames: audio.length, dataStart: 44 });
}

/** The rate a compressed file was made at, so decoding doesn't change it. Browsers don't say. */
async function rateOf(blob: Blob): Promise<number> {
  const read = readerOf(blob);
  const track = await readAudioTrack(blob.size, read).catch(() => null);
  if (track && track !== 'none') return track.rate;
  let b = await read(0, 4096);
  const is = (s: string, at = 0) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (is('fLaC')) return ((b[18]! << 12) | (b[19]! << 4) | (b[20]! >> 4)) || 44_100;
  if (is('OggS')) return is('OpusHead', 28) ? 48_000 : new DataView(b.buffer).getUint32(40, true);
  if (is('FORM')) {
    for (let at = 12; at + 26 < b.length; ) {
      const len = new DataView(b.buffer).getUint32(at + 4);
      // An 80-bit float; rates are whole numbers well under 2^31.
      if (is('COMM', at)) return new DataView(b.buffer).getUint32(at + 18) >>> (31 - (((b[at + 16]! & 127) << 8) | b[at + 17]!) + 16383);
      at += 8 + len + (len & 1);
    }
    return 44_100;
  }
  if (is('ID3')) {
    const at = 10 + ((b[6]! << 21) | (b[7]! << 14) | (b[8]! << 7) | b[9]!);
    b = await read(at, at + 4096);
  }
  for (let i = 0; i + 3 < b.length; i++) {
    if (b[i] !== 0xff || (b[i + 1]! & 0xe0) !== 0xe0) continue;
    const layer = (b[i + 1]! >> 1) & 3;
    // Layer 0 is raw AAC.
    if (!layer) return [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000][(b[i + 2]! >> 2) & 15] ?? 44_100;
    const base = [44_100, 48_000, 32_000][(b[i + 2]! >> 2) & 3];
    if (!base) continue;
    const version = (b[i + 1]! >> 3) & 3;
    return version === 3 ? base : version === 2 ? base / 2 : base / 4;
  }
  return 44_100;
}

/** A file made of these bytes, ready to add or save. */
export async function newFile(name: string, blocks: AsyncIterable<Uint8Array>): Promise<UploadSource> {
  const parts: Blob[] = [];
  for await (const b of blocks) parts.push(new Blob([part(b)]));
  return fromBrowserFile(new File(parts, name, { type: 'audio/wav' }));
}

// Web/desktop upload sources: browser File objects (drag & drop, file picker, folder watcher).
import { analyzeChannels } from './audioFeatures';
import type { LocalAnalysis, UploadSource } from './source';

export const PEAK_COUNT = 200;

export function fromBrowserFile(file: File): UploadSource {
  return {
    name: file.name,
    size: file.size,
    mime: file.type || guessMime(file.name),
    readChunk: async (start, end) => file.slice(start, end),
    analyze: () => analyzeFile(file),
  };
}

function guessMime(name: string) {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return ({ mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff', flac: 'audio/flac' } as Record<string, string>)[ext] ?? `audio/${ext}`;
}

/** Decode once in the browser: exact duration, waveform summary, tempo/key/loudness. */
export async function analyzeFile(file: Blob): Promise<LocalAnalysis | null> {
  const Ctx = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    const peaks = computePeaks(audio);
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
    const analysis = await analyzeChannels(channels, audio.sampleRate).catch(() => null);
    return { durationMs: Math.round(audio.duration * 1000), peaks, analysis };
  } catch {
    return null;
  } finally {
    void ctx.close();
  }
}

export function computePeaks(audio: AudioBuffer, count = PEAK_COUNT): number[] {
  const channels = Array.from({ length: Math.min(audio.numberOfChannels, 2) }, (_, i) => audio.getChannelData(i));
  const len = audio.length;
  const bucket = Math.max(1, Math.floor(len / count));
  const peaks: number[] = [];
  // Sample within each bucket (stride) — exact max isn't needed for a 200-bar overview.
  const stride = Math.max(1, Math.floor(bucket / 2000));
  for (let b = 0; b < count; b++) {
    let max = 0;
    const end = Math.min(len, (b + 1) * bucket);
    for (const ch of channels) {
      for (let i = b * bucket; i < end; i += stride) {
        const v = Math.abs(ch[i]!);
        if (v > max) max = v;
      }
    }
    peaks.push(max);
  }
  const top = Math.max(...peaks, 1e-6);
  return peaks.map((p) => Math.round((p / top) * 100) / 100);
}

export function fromUri(): UploadSource {
  throw new Error('File URIs are only used on native');
}

/** Bytes [start, end) of a file on this device (blob:) or a stream URL. */
export async function bytesOf(url: string, start: number, end: number): Promise<Uint8Array> {
  if (!/^https?:/.test(url)) return new Uint8Array(await (await (await fetch(url)).blob()).slice(start, end).arrayBuffer());
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
  // Anything else would be the whole song.
  if (res.status !== 206) throw new Error('No partial content');
  return new Uint8Array(await res.arrayBuffer());
}

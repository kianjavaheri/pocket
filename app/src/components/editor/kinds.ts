// The kinds of file an export can be.
import type { Format } from '@shared/edit';
import { Platform } from 'react-native';

import { fmtBytes } from '@/components/settingsActions';
import { mp3Rate } from '@/lib/mp3';
import { clock } from './look';

/** `wav` is as good as what's on the track. The others are made from it. */
export type Kind = 'wav' | 'wav24' | 'wav16' | 'flac' | 'mp3' | 'mp3small' | 'm4a';
export type Shape = Format & { seconds: number; bytes: number };

export const KBPS: Partial<Record<Kind, number>> = { mp3: 320, mp3small: 192, m4a: 256 };
export const extOfKind = (k: Kind) => (k.startsWith('wav') ? 'wav' : k.startsWith('mp3') ? 'mp3' : k) as 'wav' | 'flac' | 'mp3' | 'm4a';
export const MIME = { wav: 'audio/wav', flac: 'audio/flac', mp3: 'audio/mpeg', m4a: 'audio/mp4' };

const bitsOf = (f: Pick<Format, 'bits' | 'float'>) => `${f.bits}-bit${f.float ? ' float' : ''}`;

/** What a WAV of this kind holds, or what goes into a FLAC. */
export function formatOf(k: Kind, f: Format): Format {
  const bits = k === 'wav16' ? 16 : k === 'wav24' ? 24 : k === 'flac' ? (f.bits <= 16 ? 16 : 24) : f.bits;
  const float = f.float && k === 'wav';
  return { ...f, bits, float, frame: (f.channels * bits) / 8 };
}

/** What there is to choose from: no deeper WAV than what's on the track, that would only be bigger. */
export function kindsFor(f: Format): { id: Kind; label: string; short: string }[] {
  const web = Platform.OS === 'web';
  return [
    { id: 'wav', label: `WAV, ${bitsOf(f)} like the original`, short: 'WAV' },
    ...(f.bits > 24 ? [{ id: 'wav24', label: 'WAV, 24-bit', short: 'WAV 24-bit' } as const] : []),
    ...(f.bits > 16 ? [{ id: 'wav16', label: 'WAV, 16-bit', short: 'WAV 16-bit' } as const] : []),
    { id: 'flac', label: 'FLAC, smaller but just as good', short: 'FLAC' },
    ...(web
      ? ([
          { id: 'mp3', label: `MP3, ${KBPS.mp3} kbps`, short: 'MP3' },
          { id: 'mp3small', label: `MP3, ${KBPS.mp3small} kbps, smallest`, short: 'MP3 small' },
        ] as const)
      : ([{ id: 'm4a', label: `M4A, ${KBPS.m4a} kbps`, short: 'M4A' }] as const)),
  ];
}

/** "3:24.0 · FLAC 24-bit, 44.1 kHz · about 30 MB" */
export function factsOf(k: Kind, s: Shape, places = 1): string {
  const f = formatOf(k, s);
  const kbps = KBPS[k];
  const rate = k.startsWith('mp3') ? mp3Rate(s.rate) : s.rate;
  const size = kbps ? fmtBytes(s.seconds * kbps * 125) : fmtBytes(s.seconds * f.rate * f.frame * (k === 'flac' ? 0.65 : 1));
  return `${clock(s.seconds, places)} · ${extOfKind(k).toUpperCase()} ${kbps ? `${kbps} kbps` : bitsOf(f)}, ${rate / 1000} kHz · ${k === 'flac' || k === 'm4a' ? 'about ' : ''}${size}`;
}

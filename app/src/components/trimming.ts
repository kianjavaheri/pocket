import type { Track, TrackVersion } from '@shared/types';
import { create } from 'zustand';

/** `id`: the song whose silence is being cut off. `moved` goes up when its notes went along to another version: an open page reads them again. */
export const useTrimming = create<{ id: string | null; moved: number }>(() => ({ id: null, moved: 0 }));

/** (The editor's parts, which do the work, are only loaded for this.) */
export const trimSilence = async (track: Track, version: TrackVersion) => (await import('./trimSilence')).trimSilence(track, version);

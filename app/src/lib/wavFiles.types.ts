import type { WavFile } from '@shared/wav';

/** A song or a video's sound, opened as a WAV to cut from. */
export interface OpenFile extends WavFile {
  /** iPhone: where it is. */
  uri?: string;
  /** Lets go of the temporary copy. */
  dispose(): void;
}

export interface PickedVideo {
  name: string;
  size: number;
  /** Browser and desktop. */
  file?: Blob;
  /** iPhone. */
  uri?: string;
  dispose?: () => void;
}

export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv'];

import type { Note, Track, TrackVersion } from '@shared/types';

/** A version kept on this device: like the server's, plus the name of its file. `url` is filled in when it's handed out. */
export type LocalVersion = Omit<TrackVersion, 'url'> & { file: string };

export interface TrashedVersion {
  version: LocalVersion;
  deletedAt: number;
  wasCurrent: boolean;
  /** Notes that were made on it. (Until December 2026 only which ones they were: they stayed with the song.) */
  notes?: Note[];
  noteIds: string[];
}

/** A song that only exists on this device. */
export interface LocalRecord {
  id: string;
  /** Whose it is: another account signed in here doesn't see it. */
  userId: string;
  track: Omit<Track, 'id' | 'currentVersion' | 'versionCount' | 'coverUrl'>;
  currentVersionId: string;
  versions: LocalVersion[];
  notes: Note[];
  /** The owner said it's not a stem: never filed under another song by itself again. */
  ownSong?: boolean;
  /** File name of the cover image. */
  cover: string | null;
  /** When the song went to Recently deleted; it's still there while this is set. */
  deletedAt?: number;
  /** Versions of this song that are in Recently deleted. */
  trashed?: TrashedVersion[];
}

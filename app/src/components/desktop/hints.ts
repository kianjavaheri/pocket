// What the sidebar's destinations say when they're pointed at.
import type { TrackStatus } from '@shared/types';

import { modKey } from '@/lib/desktop';

export const STATUS_HINTS: Record<TrackStatus, string> = {
  idea: "Songs that are just an idea",
  wip: "Songs you're still working on",
  mixing: "Songs that are being mixed",
  refining: "Songs that only need small changes",
  done: "Finished songs",
};

export const HINTS = {
  library: `All your songs (${modKey}L)`,
  files: 'Your export folder, with the files in it',
  todo: 'Notes you made into to-dos',
  recent: 'What you listened to last',
  editor: 'Cut and arrange your audio',
  review: 'Uploads that may be a stem or a version of another song',
  watching: 'What you export into this folder is added by itself',
  watch: 'Choose a folder: what you export into it is added by itself',
};

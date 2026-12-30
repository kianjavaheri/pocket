// What the sidebar's destinations say when they're pointed at.
import type { TrackStatus } from '@shared/types';

import { modKey, shiftKeys } from '@/lib/desktop';

export const STATUS_HINTS: Record<TrackStatus, string> = {
  idea: "Songs that are just an idea",
  wip: "Songs you're still working on",
  mixing: "Songs that are being mixed",
  refining: "Songs that only need small changes",
  done: "Finished songs",
  none: "Songs you only keep to listen to, or for ideas",
};

export const HINTS = {
  library: `All your songs (${modKey}L)`,
  files: `Your export folders, with the files in them (${shiftKeys('F')})`,
  folders: `The export folders of your computer, to look through (${shiftKeys('F')})`,
  todo: `Notes you made into to-dos (${shiftKeys('T')})`,
  comments: 'What people wrote on the links you share',
  recent: `What you listened to last (${modKey}R)`,
  editor: `Cut and arrange your audio (${modKey}E)`,
  review: 'Uploads that may be a stem or a version of another song',
  watching: 'What you export into your folders is added by itself',
  watch: 'Choose a folder: what you export into it is added by itself',
};

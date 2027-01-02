import { TRACK_STATUSES } from '@shared/types';

import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';

/** The list the song was started from, by its page. Null for a single song. */
export function useFromName(): string | null {
  const from = usePlayer((s) => s.from);
  const [, kind, id] = (from ?? '').split('/');
  return useLibrary((s) => {
    if (from === '/') return 'Library';
    if (kind === 'recent') return 'Recently played';
    if (kind === 'files') return 'Files';
    if (kind === 'collections' && id === 'favorites') return 'Favorites';
    if (kind === 'collections') return s.collections.find((c) => c.id === id)?.name ?? null;
    if (kind === 'tag') return s.tags.find((t) => t.id === id)?.name ?? null;
    if (kind === 'status') return TRACK_STATUSES.find((x) => x.id === id)?.label ?? null;
    return null;
  });
}

import type { Track } from '@shared/types';

import { api, ApiError } from '@/lib/api';
import { findTrack, useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';

export const tracksOf = (ids: string[]) => ids.map((id) => findTrack(useLibrary.getState(), id)).filter((t): t is Track => !!t);

/** Runs a patch on every song, showing the change right away and undoing it per song if the server says no. */
export async function patchAll(ids: string[], patch: (t: Track) => { optimistic: Track; body: Parameters<typeof api.updateTrack>[1] } | null) {
  const lib = useLibrary.getState();
  const jobs = tracksOf(ids)
    .map((t) => ({ t, p: patch(t) }))
    .filter((j): j is { t: Track; p: NonNullable<ReturnType<typeof patch>> } => !!j.p);
  for (const j of jobs) lib.upsertTrack(j.p.optimistic);
  const results = await Promise.allSettled(jobs.map((j) => api.updateTrack(j.t.id, j.p.body)));
  let failed: unknown;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') lib.upsertTrack(r.value);
    else {
      lib.upsertTrack(jobs[i]!.t);
      failed = r.reason;
    }
  });
  if (failed) ui.toast(failed instanceof ApiError ? failed.message : 'Something went wrong.');
  else if (results.some((r, i) => r.status === 'fulfilled' && jobs[i]!.p.body.producer && r.value.producer === undefined)) ui.toast(NO_PRODUCERS);
  else if (results.some((r, i) => r.status === 'fulfilled' && ((jobs[i]!.p.body.vocalist && r.value.vocalist === undefined) || (jobs[i]!.p.body.samples && r.value.samples === undefined) || (jobs[i]!.p.body.favoriteAt && r.value.favoriteAt === undefined)))) ui.toast(NO_CREDITS);
}

/** An older server drops what it doesn't know. */
const NO_CREDITS = 'Pocket’s server has to be updated before it can keep this.';
export const NO_PRODUCERS = 'Pocket’s server has to be updated before it can keep producers.';

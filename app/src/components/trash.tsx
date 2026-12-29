// Recently deleted: undoing a delete, and the list of what can still be brought back.
import { type Track, TRASH_DAYS, type TrashItem, versionTitle } from '@shared/types';
import { Trash2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { useLive } from '@/lib/live';
import { isLocalId, local } from '@/lib/localLibrary';
import { useDownloads } from '@/stores/downloads';
import { useLibrary } from '@/stores/library';
import { useTodos } from '@/stores/todos';
import { useTrash } from '@/stores/trash';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { Button, IconButton, Text } from './primitives';

const web = Platform.OS === 'web';
const DAY = 24 * 3600_000;
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const fmtSize = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`);

export const KEPT = `You can bring it back from Recently deleted for ${TRASH_DAYS} days.`;
export const KEPT_MANY = `You can bring them back from Recently deleted for ${TRASH_DAYS} days.`;

/** Brings deleted songs or versions back. The ids are the songs' or versions' own. */
export async function restoreDeleted(ids: string[]): Promise<boolean> {
  const back: Track[] = [];
  let failed: unknown;
  // One at a time: a version may need its song to be back first.
  for (const id of ids) {
    try {
      back.push(await api.restore(id));
      useTrash.getState().drop(id);
    } catch (e) {
      failed = e;
    }
  }
  const { upsertTrack, refresh } = useLibrary.getState();
  const songs = new Set(back.map((t) => t.id));
  // The refresh below brings a cloud song's stems and collections; the ones on this device are here already.
  for (const t of [...back, ...local.tracks().filter((x) => x.parentId && songs.has(x.parentId))]) upsertTrack(t);
  if (back.length) {
    void refresh();
    void useTodos.getState().refresh();
    useDownloads.getState().sync();
  }
  if (failed) report(failed);
  return !failed;
}

/** "Deleted" with an Undo button. */
export function toastDeleted(message: string, ids: string[]) {
  ui.toast(message, { label: 'Undo', onPress: () => void restoreDeleted(ids) });
}

/** Which version it was. */
const which = ({ label, versionNumber }: TrashItem) => versionTitle({ label, versionNumber: versionNumber ?? 0 });
const daysLeft = (item: TrashItem, now: number) => Math.max(0, Math.ceil((item.deletedAt + TRASH_DAYS * DAY - now) / DAY));

function describe(item: TrashItem, now: number) {
  const days = daysLeft(item, now);
  return [
    item.kind === 'version' ? which(item) : item.versionCount > 1 ? plural(item.versionCount, 'version') : null,
    item.stemCount ? plural(item.stemCount, 'stem') : null,
    fmtSize(item.sizeBytes),
    days ? `${plural(days, 'day')} left` : 'Last day',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function useTrashList() {
  const tick = useLive((s) => s.tick);
  useEffect(() => void useTrash.getState().refresh(), [tick]);
  return useTrash((s) => s.items);
}

export async function emptyTrash(items: TrashItem[]) {
  const ok = await ui.confirm({
    title: 'Delete everything here for good?',
    message: `${plural(items.length, 'item')} (${fmtSize(items.reduce((n, i) => n + i.sizeBytes, 0))}) can't be brought back after this.`,
    confirmLabel: 'Delete all',
    destructive: true,
  });
  if (!ok) return;
  try {
    if (items.some((i) => isLocalId(i.id))) await local.purge('all');
    if (items.some((i) => !isLocalId(i.id))) await api.emptyCloudTrash();
  } catch (e) {
    report(e);
  }
  void useTrash.getState().refresh();
}

async function deleteForever(item: TrashItem) {
  const ok = await ui.confirm({
    title: item.kind === 'version' ? `Delete ${item.label ? `“${item.label}”` : `version ${item.versionNumber}`} of “${item.title}” for good?` : `Delete “${item.title}” for good?`,
    message: "This can't be undone.",
    confirmLabel: 'Delete',
    destructive: true,
  });
  if (!ok) return;
  try {
    await api.deleteForever(item.id);
    useTrash.getState().drop(item.id);
  } catch (e) {
    report(e);
  }
}

export function DeletedList({ items }: { items: TrashItem[] }) {
  const loaded = useTrash((s) => s.loaded);
  const error = useTrash((s) => s.error);
  const [now] = useState(() => Date.now());
  if (!items.length) {
    return (
      <View style={{ paddingVertical: 48, alignItems: 'center', gap: 6 }}>
        {error ? (
          <Text variant="caption">{error}</Text>
        ) : loaded ? (
          <>
            <Text variant="heading">Nothing here</Text>
            <Text variant="caption" style={{ textAlign: 'center' }}>
              Songs and versions you delete stay here for {TRASH_DAYS} days.
            </Text>
          </>
        ) : (
          <ActivityIndicator color={colors.textDim} />
        )}
      </View>
    );
  }
  return (
    <View>
      <Text variant="caption" style={{ lineHeight: 19, marginBottom: 10 }}>
        Kept for {TRASH_DAYS} days, then deleted for good.
      </Text>
      {error ? (
        <Text variant="caption" style={{ marginBottom: 10 }}>
          {error}
        </Text>
      ) : null}
      {items.map((i) => (
        <DeletedRow key={i.id} item={i} now={now} />
      ))}
    </View>
  );
}

function DeletedRow({ item, now }: { item: TrashItem; now: number }) {
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    if (await restoreDeleted([item.id])) ui.toast(item.kind === 'version' ? `${which(item)} of ${item.title} is back` : `${item.title} is back in your library`);
    setBusy(false);
  };
  return (
    <View style={styles.row}>
      <Cover title={item.title} url={item.coverUrl} size={web ? 32 : 42} radius={6} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: web ? 13 : 15, color: colors.text }}>
          {item.title}
        </Text>
        <Text numberOfLines={1} variant="caption" style={{ fontSize: web ? 11.5 : 13 }}>
          {describe(item, now)}
        </Text>
      </View>
      <Button title="Restore" hint="Put it back in your library" size="sm" variant="secondary" loading={busy} onPress={() => void restore()} />
      <IconButton label={`Delete ${item.title} for good`} size={web ? 28 : 40} onPress={() => void deleteForever(item)}>
        <Trash2 size={web ? 15 : 18} color={colors.textDim} strokeWidth={1.7} />
      </IconButton>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: web ? 6 : 9 },
});

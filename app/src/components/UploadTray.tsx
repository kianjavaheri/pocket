import { AlertCircle, Check, RotateCw, X } from 'lucide-react-native';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { useUi } from '@/stores/ui';
import { type UploadItem, useUploads } from '@/stores/uploads';
import { thisDevice } from '@/lib/uploadTo';
import { colors, fonts } from '@/theme';
import { IconButton, Text, Touchable } from './primitives';

const mb = (b: number) => (b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0);
const web = Platform.OS === 'web';

export function uploadLabel(i: UploadItem) {
  switch (i.status) {
    case 'queued':
      return 'Waiting…';
    case 'uploading':
      return `${mb(i.sent)} of ${mb(i.size)} MB`;
    case 'finishing':
      return i.local ? 'Saving…' : 'Finishing…';
    case 'done':
      if (i.stemOf) return `Stem of ${i.stemOf}`;
      return i.versionNumber && i.versionNumber > 1 ? `Saved as version ${i.versionNumber}` : i.local ? `Saved on ${thisDevice}` : 'Uploaded';
    default:
      return i.error ?? 'Failed';
  }
}

/** In-flight uploads, listed inline above the tracks. */
export function UploadTray() {
  const all = useUploads((s) => s.items);
  // The editor shows its own exports, for as long as you're there.
  const editing = useUi((s) => s.path === '/editor');
  const mine = editing ? all.filter((i) => !i.key?.startsWith('editor-export:')) : all;
  const { cancel, cancelQueued, retry } = useUploads.getState();
  // A whole folder can be too much: that's said once.
  const full = mine.filter((i) => i.full);
  const items = mine.filter((i) => !i.full);
  if (!mine.length) return null;

  // In-flight and finished rows first, then the next few waiting; a big import collapses to a count.
  const started = items.filter((i) => i.status !== 'queued').slice(-3);
  const queued = items.filter((i) => i.status === 'queued');
  const shown = [...started, ...queued.slice(0, Math.max(0, 4 - started.length))];
  const more = queued.length - (shown.length - started.length);

  return (
    <View style={{ paddingBottom: web ? 4 : 6 }}>
      {full.length ? (
        <View style={[styles.row, { alignItems: 'flex-start' }]}>
          <View style={styles.icon}>
            <AlertCircle size={web ? 14 : 18} color={colors.danger} />
          </View>
          <View style={{ flex: 1, gap: 1 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14, color: colors.text }}>
              {full.length === 1 ? full[0]!.name : `${full.length} songs didn’t fit`}
            </Text>
            <Text style={{ fontSize: web ? 11 : 12, lineHeight: web ? 15 : 17, color: colors.textDim }}>
              {full.length === 1 ? full[0]!.error : 'There’s not enough room in your cloud storage. Delete songs you don’t need, also from Recently deleted.'}
            </Text>
          </View>
          <IconButton label={full.length === 1 ? 'Try again' : 'Try them again'} size={web ? 22 : 30} onPress={() => full.forEach((i) => retry(i.id))}>
            <RotateCw size={web ? 12 : 16} color={colors.text} />
          </IconButton>
          <IconButton label={full.length === 1 ? `Remove ${full[0]!.name}` : 'Remove them from this list'} size={web ? 22 : 30} onPress={() => full.forEach((i) => cancel(i.id))}>
            <X size={web ? 12 : 16} color={colors.textDim} />
          </IconButton>
        </View>
      ) : null}
      {shown.map((i) => {
        const pct = i.size ? i.sent / i.size : 0;
        return (
          <View key={i.id} style={styles.row}>
            <View style={styles.icon}>
              {i.status === 'done' ? (
                <Check size={web ? 14 : 18} color={colors.accent} />
              ) : i.status === 'error' ? (
                <AlertCircle size={web ? 14 : 18} color={colors.danger} />
              ) : (
                <ActivityIndicator size="small" color={colors.textDim} style={web ? { transform: [{ scale: 0.7 }] } : undefined} />
              )}
            </View>
            <View style={{ flex: 1, gap: 1 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14, color: colors.text }}>
                {i.name}
              </Text>
              <Text numberOfLines={1} style={{ fontSize: web ? 11 : 12, color: i.status === 'error' ? colors.danger : colors.textDim }}>
                {uploadLabel(i)}
              </Text>
              {i.status === 'uploading' ? (
                <View style={styles.progress}>
                  <View style={[styles.fill, { width: `${pct * 100}%` }]} />
                </View>
              ) : null}
            </View>
            {i.status === 'error' ? (
              <IconButton label={`Try ${i.name} again`} size={web ? 22 : 30} onPress={() => retry(i.id)}>
                <RotateCw size={web ? 12 : 16} color={colors.text} />
              </IconButton>
            ) : null}
            {i.status !== 'done' ? (
              <IconButton label={i.status === 'error' ? `Remove ${i.name}` : `Cancel ${i.name}`} size={web ? 22 : 30} onPress={() => cancel(i.id)}>
                <X size={web ? 12 : 16} color={colors.textDim} />
              </IconButton>
            ) : null}
          </View>
        );
      })}
      {more > 0 ? (
        <View style={[styles.row, { paddingTop: 0 }]}>
          <View style={styles.icon} />
          <Text style={{ flex: 1, fontSize: web ? 11 : 12, color: colors.textDim }}>{more} more waiting</Text>
          <Touchable onPress={cancelQueued} hitSlop={8} accessibilityLabel="Cancel all waiting uploads">
            <Text style={{ fontFamily: fonts.medium, fontSize: web ? 11 : 12, color: colors.textDim }}>Cancel all</Text>
          </Touchable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: web ? 8 : 12, paddingVertical: web ? 5 : 7, paddingHorizontal: web ? 8 : 0 },
  icon: { width: web ? 22 : 46, alignItems: 'center' },
  progress: { height: 2, borderRadius: 1, backgroundColor: colors.border, marginTop: 3, overflow: 'hidden' },
  fill: { height: 2, backgroundColor: colors.accent },
});

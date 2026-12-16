import type { Track } from '@shared/types';
import { MoreHorizontal } from 'lucide-react-native';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration } from '@/theme';
import { openTrackActions } from './actions';
import { Cover } from './Cover';
import { DownloadBadge } from './DownloadControl';
import { IconButton, Text, Touchable } from './primitives';

/** One line in the iPhone library list. */
export const TrackRow = memo(function TrackRow({ track, onPress }: { track: Track; onPress: () => void }) {
  const isCurrent = usePlayer((s) => s.queue[s.index]?.trackId === track.id);

  const allTags = useLibrary((s) => s.tags);
  const tags = track.tagIds.map((id) => allTags.find((t) => t.id === id)).filter((t) => !!t);
  const shownTags = tags.slice(0, 2);

  const meta = [formatDuration(track.currentVersion?.durationMs), track.versionCount > 1 ? `v${track.currentVersion?.versionNumber}` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <Touchable onPress={onPress} onLongPress={() => openTrackActions(track)} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 7, gap: 12 }}>
      <Cover title={track.title} url={track.coverUrl} size={46} radius={7} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: isCurrent ? colors.accent : colors.text }}>
          {track.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <DownloadBadge track={track} />
          {meta ? (
            <Text numberOfLines={1} variant="caption" style={{ flexShrink: 0 }}>
              {meta}
            </Text>
          ) : null}
          {shownTags.map((t) => (
            <View key={t.id} style={[styles.tag, { backgroundColor: tint(t.color) }]}>
              <Text numberOfLines={1} style={[styles.tagText, { color: t.color }]}>
                {t.name}
              </Text>
            </View>
          ))}
          {tags.length > shownTags.length ? <Text variant="caption" style={{ fontSize: 11 }}>+{tags.length - shownTags.length}</Text> : null}
          {!meta && !tags.length ? <Text variant="caption"> </Text> : null}
        </View>
      </View>
      <IconButton label={`More options for ${track.title}`} onPress={() => openTrackActions(track)} size={34}>
        <MoreHorizontal size={18} color={colors.textDim} strokeWidth={1.8} />
      </IconButton>
    </Touchable>
  );
});

/** Tag colour at low opacity for the pill background. */
const tint = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? `${hex}29` : 'rgba(255,255,255,0.08)');

const styles = StyleSheet.create({
  tag: { paddingHorizontal: 6, height: 17, borderRadius: 5, justifyContent: 'center', flexShrink: 1, minWidth: 0 },
  tagText: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 13 },
});

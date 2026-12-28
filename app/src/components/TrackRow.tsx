import type { Track } from '@shared/types';
import { MoreHorizontal, Volume2 } from 'lucide-react-native';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration, playingBg } from '@/theme';
import { openTrackActions } from './actions';
import { Cover } from './Cover';
import { DownloadBadge } from './DownloadControl';
import { IconButton, Text, Touchable } from './primitives';
import { SelectTick } from './SelectMode';
import { producerText } from './producers';
import { stemCountLabel } from './stems';
import { statusInk, statusLabel } from './trackBits';

/** One line in the iPhone library list. */
export const TrackRow = memo(function TrackRow({
  track,
  onPress,
  onMenu,
  caption,
  picked,
}: {
  track: Track;
  onPress: () => void;
  onMenu?: () => void;
  caption?: string;
  /** Select mode: whether it's ticked (undefined when not selecting). */
  picked?: boolean;
}) {
  const selecting = picked !== undefined;
  const menu = onMenu ?? (() => openTrackActions(track));
  const stemCount = useLibrary((s) => (track.parentId ? 0 : s.stems.reduce((n, x) => n + (x.parentId === track.id ? 1 : 0), 0)));
  const isCurrent = usePlayer((s) => s.queue[s.index]?.trackId === track.id);
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === track.id);

  const allTags = useLibrary((s) => s.tags);
  const tags = track.tagIds.map((id) => allTags.find((t) => t.id === id)).filter((t) => !!t);
  const shownTags = tags.slice(0, 2);

  const duration = formatDuration(track.currentVersion?.durationMs);

  return (
    <Touchable
      onPress={onPress}
      onLongPress={selecting ? undefined : menu}
      accessibilityState={selecting ? { selected: picked } : undefined}
      style={[styles.row, isCurrent && { backgroundColor: playingBg }]}>
      <SelectTick open={selecting} on={!!picked} />
      <Cover title={track.title} url={track.coverUrl} size={46} radius={7} />
      <View style={{ flex: 1, gap: 2, marginLeft: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: isCurrent ? colors.on : colors.text }}>
            {track.title}
          </Text>
          {playing ? <Volume2 size={14} color={colors.on} strokeWidth={2.2} /> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <DownloadBadge track={track} />
          <Text numberOfLines={1} variant="caption" style={{ flexShrink: 1 }}>
            {caption ?? <Text style={{ color: statusInk(track.status) }}>{statusLabel(track.status)}</Text>}
            {duration ? ` · ${duration}` : ''}
            {stemCount ? ` · ${stemCountLabel(stemCount)}` : ''}
            {track.producer ? ` · ${producerText(track)}` : ''}
          </Text>
          {shownTags.map((t) => (
            <View key={t.id} style={[styles.tag, { backgroundColor: tint(t.color) }]}>
              <Text numberOfLines={1} style={[styles.tagText, { color: t.color }]}>
                {t.name}
              </Text>
            </View>
          ))}
          {tags.length > shownTags.length ? <Text variant="caption" style={{ fontSize: 11 }}>+{tags.length - shownTags.length}</Text> : null}
        </View>
      </View>
      {selecting ? null : (
        <View style={{ marginLeft: 12 }}>
          <IconButton label={`More options for ${track.title}`} onPress={menu} size={34}>
            <MoreHorizontal size={18} color={colors.textDim} strokeWidth={1.8} />
          </IconButton>
        </View>
      )}
    </Touchable>
  );
});

/** Tag colour at low opacity for the pill background. */
const tint = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? `${hex}29` : 'rgba(255,255,255,0.08)');

const styles = StyleSheet.create({
  // Reaches a little into the page margin, so the playing song's background has room around the cover.
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 12 },
  tag: { paddingHorizontal: 6, height: 17, borderRadius: 5, justifyContent: 'center', flexShrink: 1, minWidth: 0 },
  tagText: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 13 },
});

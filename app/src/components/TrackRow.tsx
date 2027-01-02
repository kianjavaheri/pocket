import type { Track } from '@shared/types';
import { MoreHorizontal, Volume2 } from 'lucide-react-native';
import { memo, type ReactNode, use } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration, playingBg } from '@/theme';
import { openTrackActions } from './actions';
import { Cover } from './Cover';
import { DownloadBadge } from './DownloadControl';
import { FavoriteMark } from './favorites';
import { awayLabel, explainAway } from './localSongs';
import { IconButton, Text, Touchable } from './primitives';
import { RowTick, SelectionContext, usePicked, useSelecting } from './SelectMode';
import { stemCountLabel } from './stems';
import { SwipeToQueue } from './SwipeToQueue';
import { statusInk, statusLabel } from './trackBits';

/** One line in the iPhone library list. Swiped to the right it goes in the queue. */
export const TrackRow = memo(function TrackRow({
  track,
  index = 0,
  onPress,
  onMenu = openMenu,
  onPick,
  caption,
}: {
  track: Track;
  /** Where in the list, for `onPress`. */
  index?: number;
  /** These should stay the same from one time to the next, or every row is drawn again. */
  onPress: (track: Track, index: number) => void;
  onMenu?: (track: Track) => void;
  /** A tap in select mode. */
  onPick?: (id: string) => void;
  caption?: string;
}) {
  const selection = use(SelectionContext);
  const menu = () => onMenu(track);
  const press = () => (onPick && selection?.store.getState().selecting ? onPick(track.id) : track.onlyOn ? explainAway(track) : onPress(track, index));
  const stemCount = useLibrary((s) => (track.parentId ? 0 : s.stems.reduce((n, x) => n + (x.parentId === track.id ? 1 : 0), 0)));
  const isCurrent = usePlayer((s) => s.queue[s.index]?.trackId === track.id);
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === track.id);

  const allTags = useLibrary((s) => s.tags);
  const tags = track.tagIds.map((id) => allTags.find((t) => t.id === id)).filter((t) => !!t);
  const shownTags = tags.slice(0, 2);

  /** Nothing in front of the length: a song without a status. */
  const blank = !track.onlyOn && caption === undefined && track.status === 'none';
  const duration = formatDuration(track.currentVersion?.durationMs);

  return (
    <SwipeToQueue id={track.id} paused={selection?.on} off={!!track.onlyOn}>
      <Row id={track.id} onPress={press} onLongPress={() => !selection?.store.getState().selecting && menu()} current={isCurrent}>
        <RowTick id={track.id} />
        <View style={track.onlyOn ? AWAY : undefined}>
          <Cover title={track.title} url={track.coverUrl} size={46} radius={7} />
        </View>
        <View style={[{ flex: 1, gap: 2, marginLeft: 12 }, track.onlyOn ? AWAY : null]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: isCurrent ? colors.on : colors.text }}>
              {track.title}
            </Text>
            <FavoriteMark track={track} />
            {playing ? <Volume2 size={14} color={colors.on} strokeWidth={2.2} /> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <DownloadBadge track={track} />
            <Text numberOfLines={1} variant="caption" style={{ flexShrink: 1 }}>
              {track.onlyOn ? awayLabel(track) : caption ?? (blank ? '' : <Text style={{ color: statusInk(track.status) }}>{statusLabel(track.status)}</Text>)}
              {duration ? `${blank ? '' : ' · '}${duration}` : ''}
              {stemCount ? `${blank && !duration ? '' : ' · '}${stemCountLabel(stemCount)}` : ''}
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
        <Menu title={track.title} onPress={menu} />
      </Row>
    </SwipeToQueue>
  );
});

/** Not playable here. */
const AWAY = { opacity: 0.5 };

const openMenu = (track: Track) => openTrackActions(track);

function Row({ id, current, onPress, onLongPress, children }: { id: string; current: boolean; onPress: () => void; onLongPress: () => void; children: ReactNode }) {
  const picked = usePicked(id);
  return (
    <Touchable onPress={onPress} onLongPress={onLongPress} accessibilityState={picked ? { selected: true } : undefined} style={[styles.row, current && { backgroundColor: playingBg }]}>
      {children}
    </Touchable>
  );
}

function Menu({ title, onPress }: { title: string; onPress: () => void }) {
  if (useSelecting()) return null;
  return (
    <View style={{ marginLeft: 12 }}>
      <IconButton label={`More options for ${title}`} onPress={onPress} size={34}>
        <MoreHorizontal size={18} color={colors.textDim} strokeWidth={1.8} />
      </IconButton>
    </View>
  );
}

/** Tag colour at low opacity for the pill background. */
const tint = (hex: string) => (/^#[0-9a-f]{6}$/i.test(hex) ? `${hex}29` : 'rgba(255,255,255,0.08)');

const styles = StyleSheet.create({
  // Reaches a little into the page margin, so the playing song's background has room around the cover.
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 7, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 12 },
  tag: { paddingHorizontal: 6, height: 17, borderRadius: 5, justifyContent: 'center', flexShrink: 1, minWidth: 0 },
  tagText: { fontFamily: fonts.medium, fontSize: 11, lineHeight: 13 },
});

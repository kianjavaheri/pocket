// The phone's lists of songs: as rows or as covers.
import type { Track } from '@shared/types';
import { ArrowUpDown, LayoutGrid, MoreHorizontal, Volume2 } from 'lucide-react-native';
import { memo, use, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { inMenu, type ListLook, type Sort, SORT_LABEL, sortChoices } from '@/lib/libraryView';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration, playingBg } from '@/theme';
import { Cover } from './Cover';
import { FavoriteMark } from './favorites';
import { awayLabel, explainAway } from './localSongs';
import { LookSwitch } from './LookSwitch';
import { IconButton, Text, Touchable } from './primitives';
import { SelectionContext, SelectTick, usePicked, useSelecting } from './SelectMode';
import { StatusIcon } from './StatusIcon';
import { tempoKeyText } from './trackBits';
import { TrackRow } from './TrackRow';

/** The page's margin, and the space between two covers. */
const EDGE = 16;
const GAP = 14;
const ACROSS = 2;

type ListSort = Sort | 'manual';
type Line = { key: string; index: number; tracks: Track[] };

/** What a list of `tracks` (sorted already) is made of, for a FlatList. */
export function useSongLines(tracks: Track[], { covers }: ListLook) {
  const { width } = useWindowDimensions();
  const across = covers ? Math.max(ACROSS, Math.floor((width - EDGE * 2 + GAP) / (210 + GAP))) : 1;
  const lines = useMemo(() => {
    const all: Line[] = [];
    for (let i = 0; i < tracks.length; i += across) all.push({ key: tracks[i]!.id, index: i, tracks: tracks.slice(i, i + across) });
    return all;
  }, [tracks, across]);
  return { lines, size: covers ? (width - EDGE * 2 - GAP * (across - 1)) / across : 0 };
}

interface SongEvents {
  onPress: (track: Track, index: number) => void;
  onMenu: (track: Track) => void;
  onPick: (id: string) => void;
}

/** One of those. `size`: of a cover; 0 for rows. */
export function SongLine({ line, size, caption, ...events }: SongEvents & { line: Line; size: number; caption?: (t: Track) => string | undefined }) {
  if (!size) return <TrackRow track={line.tracks[0]!} index={line.index} caption={caption?.(line.tracks[0]!)} {...events} />;
  return (
    <View style={styles.tiles}>
      {line.tracks.map((t, i) => (
        <Tile key={t.id} track={t} index={line.index + i} size={size} caption={caption?.(t)} {...events} />
      ))}
    </View>
  );
}

const Tile = memo(function Tile({ track, index, size, caption, onPress, onMenu, onPick }: SongEvents & { track: Track; index: number; size: number; caption?: string }) {
  const selection = use(SelectionContext);
  const selecting = useSelecting();
  const picked = usePicked(track.id);
  const isCurrent = usePlayer((s) => s.queue[s.index]?.trackId === track.id);
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === track.id);
  const away = !!track.onlyOn;
  const menu = () => onMenu(track);
  const press = () => (selection?.store.getState().selecting ? onPick(track.id) : away ? explainAway(track) : onPress(track, index));
  const about = away ? awayLabel(track) : (caption ?? (tempoKeyText(track.currentVersion) || formatDuration(track.currentVersion?.durationMs)));
  return (
    <Touchable onPress={press} onLongPress={() => !selection?.store.getState().selecting && menu()} accessibilityLabel={track.title} accessibilityState={picked ? { selected: true } : undefined} style={{ width: size }}>
      {isCurrent ? <View style={styles.lit} /> : null}
      <View style={{ opacity: away ? 0.5 : 1 }}>
        <Cover title={track.title} url={track.coverUrl} size={size} radius={10} />
        {selecting ? (
          <View style={styles.tick}>
            <SelectTick open on={picked} />
          </View>
        ) : null}
      </View>
      <View style={styles.text}>
        <View style={{ flex: 1, gap: 1 }}>
          <View style={styles.line}>
            {playing ? <Volume2 size={14} color={colors.on} strokeWidth={2.2} /> : null}
            <Text numberOfLines={1} style={[styles.title, isCurrent && { color: colors.on }]}>
              {track.title}
            </Text>
            <FavoriteMark track={track} />
          </View>
          <View style={styles.line}>
            {away || track.parentId || track.status === 'none' ? null : <StatusIcon status={track.status} size={12} strokeWidth={2.2} />}
            <Text numberOfLines={1} variant="caption" style={{ flexShrink: 1 }}>
              {about}
            </Text>
          </View>
        </View>
        {selecting ? null : (
          <View style={{ marginRight: -8 }}>
            <IconButton label={`More options for ${track.title}`} onPress={menu} size={34}>
              <MoreHorizontal size={18} color={colors.textDim} strokeWidth={1.8} />
            </IconButton>
          </View>
        )}
      </View>
    </Touchable>
  );
});

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

/** How a list is sorted. `switchable`: and whether it's covers, for a page without that switch. */
export function openSort<S extends ListSort>({ sort, manual, onSort, look, onLook, switchable }: { sort: S; manual?: boolean; onSort: (s: S) => void; look: ListLook; onLook: (look: ListLook) => void; switchable?: boolean }) {
  const more = (['status', 'bpm', 'key', 'producer'] as const).filter((s) => s !== sort);
  ui.actions({
    title: 'Sort by',
    actions: [
      ...[...(manual ? (['manual'] as const) : []), ...sortChoices(sort), ...more].map((s) => ({ label: s === 'manual' ? 'Custom order' : SORT_LABEL[s], selected: s === inMenu(sort), onPress: () => onSort(s as S) })),
      ...(switchable ? [{ label: 'Show as covers', icon: <LayoutGrid {...ic} />, separatorBefore: true, selected: look.covers, onPress: () => onLook({ covers: !look.covers }) }] : []),
    ],
  });
}

/** Above a list, going along with it: how it's sorted on the left, rows or covers on the right. */
export function ListBar({ sort, onSort, look, onLook }: { sort: Sort; onSort: (s: Sort) => void; look: ListLook; onLook: (look: ListLook) => void }) {
  return (
    <View style={styles.bar}>
      <Touchable haptics onPress={() => openSort({ sort, onSort, look, onLook })} accessibilityLabel={`Sort. Now: ${SORT_LABEL[sort]}`} hitSlop={{ top: 8, bottom: 8 }} style={styles.sort}>
        <ArrowUpDown size={15} color={colors.text} strokeWidth={2} />
        <Text style={styles.sortText}>{SORT_LABEL[sort]}</Text>
      </Touchable>
      <LookSwitch covers={look.covers} onChange={(covers) => onLook({ covers })} />
    </View>
  );
}

const styles = StyleSheet.create({
  tiles: { flexDirection: 'row', gap: GAP, paddingTop: 6, paddingBottom: 12 },
  lit: { position: 'absolute', top: -6, bottom: -4, left: -6, right: -6, borderRadius: 15, backgroundColor: playingBg },
  text: { flexDirection: 'row', alignItems: 'center', paddingTop: 7 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  title: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: colors.text },
  tick: { position: 'absolute', top: 10, left: 10, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.45)' },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44 },
  sort: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 36 },
  sortText: { fontFamily: fonts.medium, fontSize: 14, color: colors.text },
});

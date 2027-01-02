// A song in a list shown as covers.
import { Check, MoreHorizontal, Play, Volume2 } from 'lucide-react-native';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Cover } from '@/components/Cover';
import { FavoriteMark } from '@/components/favorites';
import { awayLabel } from '@/components/localSongs';
import { IconButton, Text } from '@/components/primitives';
import { StatusIcon } from '@/components/StatusIcon';
import { tempoKeyText } from '@/components/trackBits';
import { isPhoneBrowser } from '@/lib/device';
import { colors, fonts, formatDuration, playingBg } from '@/theme';
import { type SongItemProps, useSongItem } from './songItem';

/** Around the cover. */
const PAD = 8;
const TEXT_H = 48;
const MIN = 148;
/** How many fit beside each other in `room` pixels, and how wide and high each one is. */
export function tilesIn(room: number) {
  const count = Math.max(2, Math.floor((room + PAD * 2) / (MIN + PAD * 2)));
  const width = (room + PAD * 2) / count;
  return { count, width, height: Math.round(width + TEXT_H) };
}
export const TILE_PAD = PAD;

export const SongTile = memo(function SongTile({ width, ...item }: SongItemProps & { width: number }) {
  const { track, selected, selecting } = item;
  const { events, hover, isCurrent, playing, away, play, menu } = useSongItem(item);
  const size = width - PAD * 2;
  const about = tempoKeyText(track.currentVersion) || formatDuration(track.currentVersion?.durationMs);
  return (
    <View {...events} style={[styles.tile, { width }, selected ? { backgroundColor: selecting ? '#242428' : colors.surfaceHigh } : isCurrent ? { backgroundColor: playingBg } : hover ? { backgroundColor: colors.hover } : null]}>
      <View style={{ opacity: away ? 0.5 : 1 }}>
        <Cover title={track.title} url={track.coverUrl} size={size} radius={8} />
        {selecting ? (
          <View style={[styles.tick, selected && styles.tickOn]}>{selected ? <Check size={12} color={colors.accentText} strokeWidth={3} /> : null}</View>
        ) : hover && !away ? (
          <Pressable onPress={play} accessibilityLabel={`Play ${track.title}`} style={styles.corner}>
            <Play size={15} color={colors.accentText} fill={colors.accentText} strokeWidth={0} style={{ marginLeft: 2 }} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.text}>
        <View style={styles.line}>
          {playing ? <Volume2 size={12} color={colors.on} strokeWidth={2.2} /> : null}
          <Text numberOfLines={1} style={[styles.title, isCurrent && { color: colors.on }]}>
            {track.title}
          </Text>
          <FavoriteMark track={track} />
          <View style={{ flex: 1 }} />
          {(hover || isPhoneBrowser) && !selecting ? (
            <View style={{ marginVertical: -4, marginRight: -4 }}>
              <IconButton label={`Options for ${track.title}`} size={isPhoneBrowser ? 30 : 24} onPress={menu}>
                <MoreHorizontal size={isPhoneBrowser ? 17 : 14} color={colors.textDim} />
              </IconButton>
            </View>
          ) : null}
        </View>
        <View style={styles.line}>
          {away || track.parentId || track.status === 'none' ? null : <StatusIcon status={track.status} size={11} strokeWidth={2.2} />}
          <Text numberOfLines={1} style={styles.about}>
            {away ? awayLabel(track) : about}
          </Text>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  tile: { padding: PAD, borderRadius: 12, cursor: 'default' as 'auto', userSelect: 'none', WebkitUserSelect: 'none' } as object,
  text: { height: TEXT_H - PAD, paddingTop: 7, gap: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 },
  title: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 13, color: colors.text },
  about: { flexShrink: 1, fontSize: 11.5, color: colors.textDim },
  corner: { position: 'absolute', right: 8, bottom: 8, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.text, boxShadow: '0 4px 14px rgba(0,0,0,0.45)' },
  tick: { position: 'absolute', left: 8, top: 8, width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.75)', backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.text, borderColor: colors.text },
});

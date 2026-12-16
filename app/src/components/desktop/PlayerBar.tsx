import { router } from 'expo-router';
import { Pause, Play, SkipBack, SkipForward, Volume, Volume1, Volume2, VolumeX } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration } from '@/theme';
import { Cover } from '../Cover';
import { IconButton, Text, Touchable } from '../primitives';
import { Slider } from './Slider';

export const PLAYER_BAR_HEIGHT = 72;

/** Full-width transport at the bottom of the desktop window. */
export function PlayerBar({ compact }: { compact?: boolean }) {
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const canPrev = usePlayer((s) => s.queue.length > 0);
  const canNext = usePlayer((s) => s.index < s.queue.length - 1);
  const versionNumber = usePlayer((s) => s.queue[s.index]?.version.versionNumber);
  const p = usePlayer.getState();
  const has = !!track;

  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.34 ? Volume : volume < 0.67 ? Volume1 : Volume2;

  return (
    <View style={styles.bar}>
      <View style={[styles.side, compact && { width: undefined, flex: 1 }]}>
        {track ? (
          <Touchable onPress={() => router.push(`/track/${track.id}`)} style={styles.now}>
            <Cover title={track.title} url={track.coverUrl} size={42} radius={6} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.text }}>
                {track.title}
              </Text>
              <Text numberOfLines={1} style={{ fontSize: 11.5, color: colors.textDim, marginTop: 1 }}>
                {track.versionCount > 1 ? `Version ${versionNumber} of ${track.versionCount}` : 'Pocket'}
              </Text>
            </View>
          </Touchable>
        ) : null}
      </View>

      <View style={[styles.center, compact && { flex: 0, width: 140 }]}>
        <View style={styles.controls}>
          <IconButton label="Previous" onPress={p.previous} size={30}>
            <SkipBack size={16} color={canPrev ? colors.text : colors.textFaint} fill={canPrev ? colors.text : colors.textFaint} />
          </IconButton>
          <Touchable onPress={p.toggle} disabled={!has} accessibilityLabel={playing ? 'Pause' : 'Play'} style={[styles.play, !has && { backgroundColor: colors.surfaceHigh }]}>
            {buffering && !playing ? (
              <ActivityIndicator size="small" color={colors.accentText} />
            ) : playing ? (
              <Pause size={15} color={colors.accentText} fill={colors.accentText} />
            ) : (
              <Play size={15} color={has ? colors.accentText : colors.textFaint} fill={has ? colors.accentText : colors.textFaint} style={{ marginLeft: 2 }} />
            )}
          </Touchable>
          <IconButton label="Next" onPress={p.next} size={30}>
            <SkipForward size={16} color={canNext ? colors.text : colors.textFaint} fill={canNext ? colors.text : colors.textFaint} />
          </IconButton>
        </View>
        {compact ? null : (
          <View style={styles.scrub}>
            <Text style={styles.time}>{has ? formatDuration(position * 1000) : '–:––'}</Text>
            <Slider label="Seek" value={duration ? position / duration : 0} disabled={!has || !duration} onCommit={(v) => p.seek(v * duration)} />
            <Text style={[styles.time, { textAlign: 'left' }]}>{has ? formatDuration(duration * 1000) : '–:––'}</Text>
          </View>
        )}
      </View>

      <View style={[styles.side, { justifyContent: 'flex-end' }, compact && { width: 120 }]}>
        <IconButton label={muted ? 'Unmute' : 'Mute'} onPress={p.toggleMute} size={28}>
          <VolIcon size={16} color={colors.textDim} strokeWidth={1.8} />
        </IconButton>
        <View style={{ width: compact ? 72 : 104 }}>
          <Slider label="Volume" value={muted ? 0 : volume} onChange={p.setVolume} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: PLAYER_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 16,
    backgroundColor: colors.panel,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  side: { width: 260, flexDirection: 'row', alignItems: 'center', gap: 6 },
  now: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, paddingRight: 8 },
  center: { flex: 1, alignItems: 'center', gap: 4, maxWidth: 620, marginHorizontal: 'auto' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  play: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  scrub: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch' },
  time: { width: 38, fontSize: 11, color: colors.textDim, textAlign: 'right', fontVariant: ['tabular-nums'] },
});

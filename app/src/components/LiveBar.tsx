import { Pause, Play } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { NOW_PLAYING_H } from './bottomChrome';
import { Cover } from './Cover';
import { DevicesButton, useElsewhere } from './Devices';
import { haptic, IconButton, Text, Touchable } from './primitives';

/**
 * What's on, at the bottom of the phone (the app: GlassTabBar.tsx, a browser: desktop/PhoneBar.tsx, which add the
 * swipe up). A flat black card. Nothing without a song.
 */
export function LiveBar({ onOpen }: { onOpen: () => void }) {
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const progress = usePlayer((s) => (s.duration ? Math.min(1, s.position / s.duration) : 0));
  const versionNumber = usePlayer((s) => s.queue[s.index]?.version.versionNumber);
  const elsewhere = useElsewhere();
  if (!track) return null;
  const about = elsewhere ?? [track.artist, track.versionCount > 1 ? `Version ${versionNumber}` : null].filter(Boolean).join(' · ');
  return (
    <View style={styles.bar}>
      <Touchable onPress={onOpen} accessibilityLabel={`Open ${track.title}`} style={styles.song}>
        <Cover title={track.title} url={track.coverUrl} size={44} radius={6} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 14.5, color: colors.text }}>
            {track.title}
          </Text>
          {about ? (
            <Text numberOfLines={1} style={{ fontSize: 13, color: elsewhere ? colors.on : colors.textDim, marginTop: 2 }}>
              {about}
            </Text>
          ) : null}
        </View>
      </Touchable>
      <DevicesButton size={44} iconSize={21} />
      <IconButton
        label={playing ? 'Pause' : 'Play'}
        size={44}
        hideTitle
        onPress={() => {
          haptic();
          usePlayer.getState().toggle();
        }}>
        {buffering && !playing ? (
          <ActivityIndicator size="small" color={colors.textDim} />
        ) : playing ? (
          <Pause size={23} color={colors.text} fill={colors.text} />
        ) : (
          <Play size={23} color={colors.text} fill={colors.text} />
        )}
      </IconButton>
      <View pointerEvents="none" style={styles.line}>
        <View style={{ height: 2, borderRadius: 1, width: `${progress * 100}%`, backgroundColor: colors.text }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: NOW_PLAYING_H,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 8,
    paddingRight: 4,
    borderRadius: 11,
    borderCurve: 'continuous',
    backgroundColor: '#000',
    // Black on almost black: just enough of an edge to tell where the songs behind it stop.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#18181A',
  },
  song: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 11 },
  line: { position: 'absolute', left: 8, right: 8, bottom: -StyleSheet.hairlineWidth, height: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.18)' },
});

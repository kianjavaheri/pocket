import { Pause, Play } from 'lucide-react-native';
import { type Track, type TrackVersion, versionTitle } from '@shared/types';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { findTrack, useLibrary } from '@/stores/library';
import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { NOW_PLAYING_H } from './bottomChrome';
import { Cover } from './Cover';
import { dom } from './desktop/dom';
import { DevicesButton, useElsewhere } from './Devices';
import { useGlide } from './glide';
import { matchedText, useMatchedDb } from './LevelMatch';
import { haptic, IconButton, Text } from './primitives';
import { SongRow, useSkipping } from './skipping';

const web = Platform.OS === 'web';

/**
 * What's on, at the bottom of the phone (the app: GlassTabBar.tsx, a browser: desktop/PhoneBar.tsx, which add the
 * swipe up). A swipe sideways goes to the next song or the one before. A flat black card. Nothing without a song.
 */
export function LiveBar({ onOpen }: { onOpen: () => void }) {
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const [width, setWidth] = useState(0);
  const skipping = useSkipping('bar', track?.id, width);
  if (!track) return null;
  const bar = (
    <View {...(web ? dom({ onPointerDown: skipping.onPointerDown }) : null)} style={styles.bar}>
      {/* Doesn't dim under a finger: that may be a swipe. */}
      <Pressable onPress={onOpen} accessibilityLabel={`Open ${track.title}`} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={styles.songs}>
        <SongRow skipping={skipping}>{(id, current) => <Song id={id} current={current} />}</SongRow>
        <View pointerEvents="none" style={styles.fade} />
      </Pressable>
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
        <Progress />
      </View>
    </View>
  );
  return web ? bar : <GestureDetector gesture={skipping.pan}>{bar}</GestureDetector>;
}

function Progress() {
  const [width, setWidth] = useState(0);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const running = usePlayer((s) => s.playing && !s.buffering);
  const until = usePlayer((s) => (s.loop && s.loop.trackId === s.queue[s.index]?.trackId ? s.loop.end : undefined));
  const at = useGlide({ position, duration, running, until });
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: (at.get() - 1) * width }] }));
  return <Animated.View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[{ height: 2, borderRadius: 1, backgroundColor: colors.text, opacity: width ? 1 : 0 }, style]} />;
}

const versionText = (track: Track, v: TrackVersion | null | undefined) => (track.versionCount > 1 && v ? versionTitle(v) : null);

function Song({ id, current }: { id: string; current: boolean }) {
  const track = useLibrary((s) => findTrack(s, id));
  const playing = usePlayer((s) => (current ? s.queue[s.index]?.version : undefined));
  const device = useElsewhere();
  const matched = useMatchedDb();
  if (!track) return null;
  const elsewhere = current ? (device ?? (matched == null ? null : matchedText(matched))) : null;
  const about = elsewhere ?? [track.artist, versionText(track, playing ?? track.currentVersion)].filter(Boolean).join(' · ');
  return (
    <View style={styles.song}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: NOW_PLAYING_H,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 4,
    borderRadius: 11,
    borderCurve: 'continuous',
    backgroundColor: '#000',
    // Black on almost black: just enough of an edge to tell where the songs behind it stop.
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#18181A',
  },
  songs: { flex: 1, minWidth: 0, alignSelf: 'stretch', overflow: 'hidden', borderTopLeftRadius: 11, borderBottomLeftRadius: 11 },
  song: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11, paddingLeft: 8, paddingRight: 12 },
  /** Songs on their way in or out go under the buttons softly. */
  fade: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 12, backgroundImage: 'linear-gradient(to right, rgba(0,0,0,0), #000)' },
  line: { position: 'absolute', left: 8, right: 8, bottom: -StyleSheet.hairlineWidth, height: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' },
});

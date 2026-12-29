// A song on a computer, just for listening: a big cover, and the controls under it. (On a phone: Listen.tsx.)
import type { Track } from '@shared/types';
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react-native';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { Cover } from '../Cover';
import { useFromName } from '../fromName';
import { RepeatButton, Seek } from '../Listen';
import { IconButton, Text, Touchable } from '../primitives';
import { producerText } from '../producers';
import { ShuffleButton } from '../ShuffleButton';
import { followTrackInActiveTab } from './tabs';

/** What's under the cover, and the room around it all. */
const REST = 214;
const TOP = 60;
const BOTTOM = 24;

export function ListenPage({ track }: { track: Track }) {
  const { id } = track;
  const item = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === id);
  const buffering = usePlayer((s) => s.buffering && s.queue[s.index]?.trackId === id);
  const canNext = usePlayer((s) => s.upNext != null);
  const from = useFromName();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const size = Math.max(120, Math.floor(Math.min(box.width - 72, box.height - REST - TOP - BOTTOM, 620)));
  // The seek line gets some length even under a small cover.
  const wide = Math.min(box.width - 72, Math.max(size, 380));

  const p = usePlayer.getState();
  const version = item?.version ?? track.currentVersion;
  const about = [track.artist, producerText(track), track.versionCount > 1 && version ? `Version ${version.versionNumber}` : null].filter(Boolean).join(' · ');
  /** This page is about what's on, so these take it along. */
  const skip = (go: () => void) => () => {
    if (!item) return;
    // (Playing on another device, it takes a moment.)
    const stop = usePlayer.subscribe((s) => {
      const now = s.queue[s.index]?.trackId;
      if (!now || now === id) return;
      stop();
      followTrackInActiveTab(now);
    });
    setTimeout(stop, 4000);
    go();
  };
  const ink = (on: boolean) => (on ? colors.text : colors.textFaint);

  return (
    <View style={{ flex: 1, minHeight: 0 }} onLayout={(e) => setBox(e.nativeEvent.layout)}>
      {box.width ? (
        <Animated.View key={id} style={[styles.page, enter]}>
          <Text numberOfLines={1} style={styles.from}>
            {item && from ? (
              <>
                Playing from <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.text }}>{from}</Text>
              </>
            ) : (
              ' '
            )}
          </Text>
          <Cover title={track.title} url={track.coverUrl} size={size} radius={12} />
          <View style={{ width: wide, marginTop: 20 }}>
            <Text numberOfLines={1} style={styles.title}>
              {track.title}
            </Text>
            {/* Always there, so the controls stay where they are from song to song. */}
            <Text numberOfLines={1} style={styles.about}>
              {about || ' '}
            </Text>
            <Seek id={id} />
            <View style={styles.controls}>
              <ShuffleButton size={36} iconSize={18} />
              <IconButton label="Previous" size={40} onPress={skip(() => p.previous())}>
                <SkipBack size={22} color={ink(!!item)} fill={ink(!!item)} />
              </IconButton>
              <Touchable onPress={() => (item ? p.toggle() : void p.playTracks([id]))} accessibilityLabel={playing ? 'Pause' : 'Play'} style={styles.play}>
                {buffering && !playing ? (
                  <ActivityIndicator size="small" color={colors.accentText} />
                ) : playing ? (
                  <Pause size={22} color={colors.accentText} fill={colors.accentText} />
                ) : (
                  <Play size={22} color={colors.accentText} fill={colors.accentText} style={{ marginLeft: 3 }} />
                )}
              </Touchable>
              <IconButton label="Next" size={40} onPress={skip(p.next)}>
                <SkipForward size={22} color={ink(!!item && canNext)} fill={ink(!!item && canNext)} />
              </IconButton>
              <RepeatButton size={36} iconSize={18} offColor={colors.textDim} />
            </View>
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

const enter = {
  animationName: { from: { opacity: 0 }, to: { opacity: 1 } },
  animationDuration: '180ms',
  animationTimingFunction: 'ease-out',
} as const;

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: BOTTOM },
  from: { height: 20, fontSize: 13, color: colors.textDim, marginBottom: 14 },
  title: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30, letterSpacing: -0.7, color: colors.text },
  about: { fontSize: 14, lineHeight: 19, color: colors.textDim, marginTop: 2 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, marginTop: 4 },
  play: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
});

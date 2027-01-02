// The listening screen on a computer: only a big cover and the controls, in place of the page and the live bar.
// (On a phone: Listen.tsx.)
import { usePlayedAs } from '../LevelMatch';
import { versionTitle } from '@shared/types';
import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { modKey } from '@/lib/desktop';
import { isTouchBrowser } from '@/lib/device';
import { findTrack, useLibrary } from '@/stores/library';
import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { Cover } from '../Cover';
import { DevicesButton } from '../Devices';
import { FavoriteButton } from '../favorites';
import { useFromName } from '../fromName';
import { RepeatButton, Seek } from '../Listen';
import { IconButton, Text, Touchable } from '../primitives';
import { producerText } from '../producers';
import { QueueButton } from '../QueueButton';
import { ShuffleButton } from '../ShuffleButton';
import { dragRegion } from './dom';
import { StayButton, VolumeControl } from './playerButtons';
import { closeListening, hereOf, trackIdOf, useTabs } from './tabs';

/** What's around the cover. */
const REST = 296;
/** The way out goes away again this long after the mouse stopped. */
const IDLE = 1800;

export function Listening() {
  const current = useCurrentTrack();
  const page = useTabs((s) => trackIdOf(hereOf(s).path));
  const paged = useLibrary((s) => (page ? findTrack(s, page) : undefined));
  // Nothing on: the song whose page this was opened from.
  const track = current ?? paged;
  const item = usePlayer((s) => (current ? s.queue[s.index] : undefined));
  const playedAs = usePlayedAs();
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const canNext = usePlayer((s) => s.upNext != null);
  const from = useFromName();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const size = Math.max(120, Math.floor(Math.min(box.width - 96, box.height - REST, 720)));
  // The controls get some width even under a small cover.
  const wide = Math.min(box.width - 72, Math.max(size, 380));

  const gone = !track;
  useEffect(() => {
    if (gone) closeListening();
  }, [gone]);
  if (!track) return null;

  const p = usePlayer.getState();
  const version = item?.version ?? track.currentVersion;
  /** It isn't played as it is: said in amber. */
  const said = item ? playedAs : null;
  const about = [track.artist, producerText(track), track.versionCount > 1 && version ? versionTitle(version) : null].filter(Boolean).join(' · ');
  const ink = (on: boolean) => (on ? colors.text : colors.textFaint);

  return (
    <View role="region" aria-label="Listening" style={styles.screen} onLayout={(e) => setBox(e.nativeEvent.layout)}>
      {box.width ? (
        <Animated.View style={[styles.page, enter]}>
          <Text numberOfLines={1} style={styles.from}>
            {item && from ? (
              <>
                Playing from <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.text }}>{from}</Text>
              </>
            ) : (
              ' '
            )}
          </Text>
          <Animated.View key={track.id} style={enter}>
            <Cover title={track.title} url={track.coverUrl} size={size} radius={12} />
          </Animated.View>
          <View style={{ width: wide, marginTop: 20 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Text numberOfLines={1} style={[styles.title, { flex: 1 }]}>
                {track.title}
              </Text>
              <FavoriteButton track={track} size={34} iconSize={20} color={colors.textDim} />
            </View>
            {/* Always there, so the controls stay where they are from song to song. */}
            <Text numberOfLines={1} style={[styles.about, said ? { color: colors.on } : null]}>
              {said || about || ' '}
            </Text>
            <Seek id={track.id} />
            <View style={styles.controls}>
              <ShuffleButton size={36} iconSize={18} />
              <IconButton label="Previous" hint={`Previous  ${modKey}←`} size={40} onPress={() => p.previous()}>
                <SkipBack size={22} color={ink(!!item)} fill={ink(!!item)} />
              </IconButton>
              <Touchable
                onPress={() => (item ? p.toggle() : void p.playTracks([track.id]))}
                accessibilityLabel={playing ? 'Pause' : 'Play'}
                hint={playing ? 'Pause  Space' : 'Play  Space'}
                style={styles.play}>
                {buffering && !playing ? (
                  <ActivityIndicator size="small" color={colors.accentText} />
                ) : playing ? (
                  <Pause size={22} color={colors.accentText} fill={colors.accentText} />
                ) : (
                  <Play size={22} color={colors.accentText} fill={colors.accentText} style={{ marginLeft: 3 }} />
                )}
              </Touchable>
              <IconButton label="Next" hint={`Next  ${modKey}→`} size={40} onPress={p.next}>
                <SkipForward size={22} color={ink(!!item && canNext)} fill={ink(!!item && canNext)} />
              </IconButton>
              <RepeatButton size={36} iconSize={18} offColor={colors.textDim} />
            </View>
            {/* What the live bar has besides that, which isn't there now. */}
            <View style={styles.more}>
              <StayButton size={32} iconSize={16} />
              <QueueButton size={32} iconSize={17} color={colors.textDim} />
              <DevicesButton size={32} iconSize={17} color={colors.textDim} />
              <View style={{ flex: 1 }} />
              <VolumeControl width={96} />
            </View>
          </View>
        </Animated.View>
      ) : null}
      {/* The tab bar is away: the window is still moved by its top. */}
      <View style={styles.edge} {...dragRegion} />
      <Leave />
    </View>
  );
}

/** Only while the mouse moves (or is on it). */
function Leave() {
  const [moving, setMoving] = useState(isTouchBrowser);
  useEffect(() => {
    if (isTouchBrowser) return;
    let later: ReturnType<typeof setTimeout> | undefined;
    const move = (e: PointerEvent) => {
      clearTimeout(later);
      setMoving(true);
      if (!(e.target as Element | null)?.closest?.('[data-leave]')) later = setTimeout(() => setMoving(false), IDLE);
    };
    window.addEventListener('pointermove', move);
    return () => {
      clearTimeout(later);
      window.removeEventListener('pointermove', move);
    };
  }, []);
  return (
    <View {...({ dataSet: { leave: '' } } as object)} style={[styles.leave, { opacity: moving ? 1 : 0 }]}>
      <IconButton label="Leave Listen  Esc" size={34} onPress={closeListening}>
        <X size={18} color={colors.textDim} strokeWidth={2} />
      </IconButton>
    </View>
  );
}

const enter = {
  animationName: { from: { opacity: 0 }, to: { opacity: 1 } },
  animationDuration: '180ms',
  animationTimingFunction: 'ease-out',
} as const;

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, zIndex: 5, backgroundColor: '#000' },
  page: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  from: { height: 20, fontSize: 13, color: colors.textDim, marginBottom: 14 },
  title: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30, letterSpacing: -0.7, color: colors.text },
  about: { fontSize: 14, lineHeight: 19, color: colors.textDim, marginTop: 2 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, marginTop: 4 },
  play: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  more: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14, marginLeft: -7 },
  edge: { position: 'absolute', top: 0, left: 0, right: 0, height: 34 },
  leave: { position: 'absolute', top: 14, right: 26, transitionProperty: 'opacity', transitionDuration: '200ms' } as object,
});

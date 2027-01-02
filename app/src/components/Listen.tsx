// A song on the phone, just for listening: its cover and the controls on black. Everything else about it
// is one tap away, in its details (app/(app)/track/[id].tsx).
import { usePlayedAs } from './LevelMatch';
import { versionTitle } from '@shared/types';
import { Pause, Play, Repeat, Repeat1, Share, SkipBack, SkipForward } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { findTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration } from '@/theme';
import { shareLink } from './actions';
import { Cover } from './Cover';
import { dom } from './desktop/dom';
import { DevicesLabel } from './Devices';
import { DownloadButton } from './DownloadControl';
import { FavoriteButton } from './favorites';
import { useFromName } from './fromName';
import { useGlide } from './glide';
import { Marquee } from './Marquee';
import { IconButton, Text, Touchable } from './primitives';
import { producerText } from './producers';
import { PullDown } from './PullDown';
import { QueueButton } from './QueueButton';
import { SeekLine } from './SeekLine';
import { type SheetDrive, useSheetDismiss } from './sheetDismiss';
import { ShuffleButton } from './ShuffleButton';
import { SongRow, useSkipping } from './skipping';
import { COVER_RADIUS, type SongFlight, useLanded } from './SongFlight';

const web = Platform.OS === 'web';

export function Listen({ id, active, sheet, flight, onClose }: { id: string; /** It's what the open sheet shows. */ active: boolean; sheet: SheetDrive; flight: SongFlight; onClose: () => void }) {
  const track = useLibrary((s) => findTrack(s, id));
  const item = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === id);
  const buffering = usePlayer((s) => s.buffering && s.queue[s.index]?.trackId === id);
  const canNext = usePlayer((s) => s.upNext != null);
  const from = useFromName();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [box, setBox] = useState({ x: 0, y: 0, width: 0, height: 0 });
  /** A phone on its side: the cover goes beside the controls. */
  const wide = width > height;
  const cover = placeCover(box, wide);
  const dismiss = useSheetDismiss(sheet);
  // The covers beside it wait past the edge of the screen (or of their half of it).
  const skipping = useSkipping('listen', id, !cover.size ? 0 : wide ? box.width : width, dismiss.hold);
  const landed = useLanded(flight, 0);
  const playedAs = usePlayedAs();
  // Deleted elsewhere while it was open: an empty sheet would block the app.
  const gone = active && !track;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!track) return null;

  const p = usePlayer.getState();
  const version = item?.version ?? track.currentVersion;
  /** It isn't played as it is: said in amber. */
  const said = item ? playedAs : null;
  const about = [track.artist, producerText(track), track.versionCount > 1 && version ? versionTitle(version) : null].filter(Boolean).join(' · ');
  const skip = (on: boolean) => (on ? colors.text : colors.textFaint);

  return (
    <PullDown sheet={sheet} dismiss={dismiss}>
      <View style={[styles.page, { paddingBottom: insets.bottom + (wide ? 0 : 6) }]}>
        <View style={[{ flex: 1, minHeight: 0 }, wide && { flexDirection: 'row', gap: 32 }]}>
          <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
            {/* Always there, so nothing moves when the next song comes from somewhere without a name. */}
            <Text numberOfLines={1} style={styles.from}>
              {item && from ? (
                <>
                  Playing from <Text style={{ fontSize: 13, fontFamily: fonts.semibold, color: colors.text }}>{from}</Text>
                </>
              ) : (
                ' '
              )}
            </Text>
            {/* Only here does a swipe go to another song: below it, one that just misses the seek line would too. */}
            {/* Measured here and not inside: what listens for the swipe is a view of its own on iPhone. */}
            <View
              style={{ flex: 1, minHeight: 0 }}
              onLayout={(e) => {
                const next = e.nativeEvent.layout;
                setBox(next);
                const c = placeCover(next, wide);
                flight.setListen({ x: PAD + next.x + c.left, y: next.y + c.top, size: c.size });
              }}>
              <Skip skipping={skipping}>
                <View {...(web ? dom({ onPointerDown: skipping.onPointerDown }) : null)} style={[{ flex: 1, minHeight: 0 }, wide && { overflow: 'hidden' }]}>
                  <Animated.View style={[StyleSheet.absoluteFill, landed]}>
                    {cover.size > 0 ? (
                      <SongRow skipping={skipping}>
                        {(song) => (
                          <View style={{ position: 'absolute', left: cover.left, top: cover.top }}>
                            <SongCover id={song} size={cover.size} />
                          </View>
                        )}
                      </SongRow>
                    ) : null}
                  </Animated.View>
                </View>
              </Skip>
            </View>
          </View>

          <View style={wide ? { flex: 1.2, minWidth: 0, justifyContent: 'center' } : { marginTop: -cover.up, marginBottom: cover.up }}>
            <View style={styles.names}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Marquee key={`t ${id}`} text={track.title} style={styles.title} active={active} />
                {said || about ? <Marquee key={`a ${id}${said}`} text={said || about!} style={[styles.about, said ? { color: colors.on } : null]} active={active} /> : null}
              </View>
              <FavoriteButton track={track} size={40} iconSize={23} />
              <IconButton label="Share link" size={40} onPress={() => shareLink(track.id, track.title)}>
                <Share size={21} color={colors.text} strokeWidth={1.7} />
              </IconButton>
              <DownloadButton track={track} size={26} />
            </View>

            <Seek id={id} active={active} hold={dismiss.hold} />

            <View style={styles.controls}>
              <ShuffleButton size={44} iconSize={22} offColor={colors.text} />
              <IconButton label="Previous" size={52} onPress={() => p.previous()}>
                <SkipBack size={32} color={skip(!!item)} fill={skip(!!item)} />
              </IconButton>
              <Touchable onPress={() => (item ? p.toggle() : void p.playTracks([id]))} haptics accessibilityLabel={playing ? 'Pause' : 'Play'} style={styles.play}>
                {buffering && !playing ? (
                  <ActivityIndicator color={colors.accentText} />
                ) : playing ? (
                  <Pause size={30} color={colors.accentText} fill={colors.accentText} />
                ) : (
                  <Play size={30} color={colors.accentText} fill={colors.accentText} style={{ marginLeft: 4 }} />
                )}
              </Touchable>
              <IconButton label="Next" size={52} onPress={p.next}>
                <SkipForward size={32} color={skip(!!item && canNext)} fill={skip(!!item && canNext)} />
              </IconButton>
              <RepeatButton />
            </View>
            <View style={styles.device}>
              <DevicesLabel />
              <QueueButton phone size={44} iconSize={22} />
            </View>
          </View>
        </View>
      </View>
    </PullDown>
  );
}

/**
 * Where the cover goes in the space above the names. As big as fits; what's left over is mostly above it, and
 * some goes below the controls: they move up by `up`, so they aren't down at the edge and stay close to the cover.
 */
function placeCover({ width, height }: { width: number; height: number }, wide: boolean) {
  const size = Math.max(0, Math.floor(Math.min(width, height - 28, 460)));
  const left = (width - size) / 2;
  if (wide) return { size, left, top: (height - size) / 2, up: 0 };
  const spare = Math.max(0, height - size - 28);
  const up = Math.round(Math.min(28, spare * 0.4));
  const gap = 18 + Math.round(Math.min(10, spare * 0.16));
  return { size, left, top: height - size - gap - up, up };
}

const Skip = ({ skipping, children }: { skipping: ReturnType<typeof useSkipping>; children: ReactNode }) => (web ? children : <GestureDetector gesture={skipping.pan}>{children}</GestureDetector>);

function SongCover({ id, size }: { id: string; size: number }) {
  const track = useLibrary((s) => findTrack(s, id));
  return track ? <Cover title={track.title} url={track.coverUrl} size={size} radius={COVER_RADIUS} /> : null;
}

/** Its own component, so a drag (and every tick of the song) only redraws the line and the times. */
export function Seek({ id, active = true, hold }: { id: string; /** It's on screen. */ active?: boolean; hold?: ReturnType<typeof useSheetDismiss>['hold'] }) {
  const current = usePlayer((s) => s.queue[s.index]?.trackId === id);
  const position = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.position : 0));
  const known = useLibrary((s) => (findTrack(s, id)?.currentVersion?.durationMs ?? 0) / 1000);
  const duration = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.duration : 0)) || known;
  const running = usePlayer((s) => active && s.playing && !s.buffering && s.queue[s.index]?.trackId === id);
  const until = usePlayer((s) => (s.loop?.trackId === id ? s.loop.end : undefined));
  const [scrub, setScrub] = useState<number | null>(null);
  const glide = useGlide({ position, duration, running, until, held: scrub });
  const at = scrub != null ? scrub * duration : Math.min(position, duration);
  const seek = (f: number) => {
    if (!duration) return;
    if (current) return usePlayer.getState().seek(f * duration);
    const v = findTrack(useLibrary.getState(), id)?.currentVersion;
    if (v) void usePlayer.getState().playVersion(id, v, f * duration);
  };
  return (
    <View style={{ marginTop: 14 }}>
      <SeekLine at={glide} onSeek={seek} onScrub={setScrub} hold={hold} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[styles.time, scrub != null && { color: colors.text }]}>{formatDuration(at * 1000) || '0:00'}</Text>
        <Text style={styles.time}>{duration ? `-${formatDuration((duration - at) * 1000) || '0:00'}` : ''}</Text>
      </View>
    </View>
  );
}

export function RepeatButton({ size = 44, iconSize = 22, offColor = colors.text }: { size?: number; iconSize?: number; offColor?: string }) {
  const repeat = usePlayer((s) => s.repeat);
  const on = repeat !== 'off';
  const Icon = repeat === 'one' ? Repeat1 : Repeat;
  return (
    <IconButton label={repeat === 'off' ? 'Repeat is off' : repeat === 'one' ? 'Repeating this song' : 'Repeating the list'} size={size} onPress={() => usePlayer.getState().cycleRepeat()}>
      <Icon size={iconSize} color={on ? colors.on : offColor} strokeWidth={on ? 2.2 : 1.9} />
      {on ? <View pointerEvents="none" style={[styles.dot, { bottom: (size - iconSize) / 2 - 7 }]} /> : null}
    </IconButton>
  );
}

const PAD = 24;

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: PAD },
  from: { textAlign: 'center', fontSize: 13, color: colors.textDim, marginTop: 6, paddingHorizontal: 12 },
  names: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: -8, minHeight: 52 },
  title: { fontFamily: fonts.bold, fontSize: 23, letterSpacing: -0.6, color: colors.text },
  about: { fontSize: 15, color: colors.textDim, marginTop: 3 },
  time: { fontSize: 12, color: colors.textDim, fontVariant: ['tabular-nums'] },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginHorizontal: -10 },
  play: { width: 70, height: 70, borderRadius: 35, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  device: { height: 44, marginTop: 6, marginRight: -10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  dot: { position: 'absolute', width: 4, height: 4, borderRadius: 2, backgroundColor: colors.on },
});

// A song on the phone, just for listening: its cover and the controls on black. Everything else about it
// is one tap away, in its details (app/(app)/track/[id].tsx).
import { TRACK_STATUSES } from '@shared/types';
import { Pause, Play, Repeat, Repeat1, Share, SkipBack, SkipForward } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { findTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration } from '@/theme';
import { shareLink } from './actions';
import { Cover } from './Cover';
import { DevicesLabel } from './Devices';
import { DownloadButton } from './DownloadControl';
import { IconButton, Text, Touchable } from './primitives';
import { producerText } from './producers';
import { PullDown } from './PullDown';
import { SeekLine } from './SeekLine';
import { type SheetDrive, useSheetDismiss } from './sheetDismiss';
import { ShuffleButton } from './ShuffleButton';
import { COVER_RADIUS, type SongFlight, useLanded } from './SongFlight';

/** The list the song was started from, by its page. */
function useFromName(): string | null {
  const from = usePlayer((s) => s.from);
  const [, kind, id] = (from ?? '').split('/');
  return useLibrary((s) => {
    if (from === '/') return 'Library';
    if (kind === 'recent') return 'Recently played';
    if (kind === 'files') return 'Files';
    if (kind === 'collections') return s.collections.find((c) => c.id === id)?.name ?? null;
    if (kind === 'tag') return s.tags.find((t) => t.id === id)?.name ?? null;
    if (kind === 'status') return TRACK_STATUSES.find((x) => x.id === id)?.label ?? null;
    return null;
  });
}

export function Listen({ id, active, sheet, flight, onClose }: { id: string; /** It's what the open sheet shows. */ active: boolean; sheet: SheetDrive; flight: SongFlight; onClose: () => void }) {
  const track = useLibrary((s) => findTrack(s, id));
  const item = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === id);
  const buffering = usePlayer((s) => s.buffering && s.queue[s.index]?.trackId === id);
  const canNext = usePlayer((s) => s.upNext != null);
  const from = useFromName();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [room, setRoom] = useState(0);
  const dismiss = useSheetDismiss(sheet);
  const landed = useLanded(flight, 0);
  // Deleted elsewhere while it was open: an empty sheet would block the app.
  const gone = active && !track;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!track) return null;

  /** A phone on its side: the cover goes beside the controls. */
  const wide = width > height;
  const p = usePlayer.getState();
  const version = item?.version ?? track.currentVersion;
  const about = [track.artist, producerText(track), track.versionCount > 1 && version ? `Version ${version.versionNumber}` : null].filter(Boolean).join(' · ');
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
              <View
                style={styles.cover}
                onLayout={(e) => {
                  const box = e.nativeEvent.layout;
                  const size = Math.floor(Math.min(box.width, box.height, 460));
                  setRoom(size);
                  flight.setListen({ x: PAD + box.x + (box.width - size) / 2, y: box.y + (box.height - size) / 2, size });
                }}>
                <Animated.View style={landed}>{room > 0 ? <Cover title={track.title} url={track.coverUrl} size={room} radius={COVER_RADIUS} /> : null}</Animated.View>
              </View>
            </View>

            <View style={wide ? { flex: 1.2, minWidth: 0, justifyContent: 'center' } : null}>
              <View style={styles.names}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={styles.title}>
                    {track.title}
                  </Text>
                  {about ? (
                    <Text numberOfLines={1} style={styles.about}>
                      {about}
                    </Text>
                  ) : null}
                </View>
                <IconButton label="Share link" size={40} onPress={() => shareLink(track.id, track.title)}>
                  <Share size={21} color={colors.text} strokeWidth={1.7} />
                </IconButton>
                <DownloadButton track={track} size={26} />
              </View>

              <Seek id={id} hold={dismiss.hold} />

              <View style={styles.controls}>
                <ShuffleButton size={44} iconSize={22} offColor={colors.text} />
                <IconButton label="Previous" size={52} onPress={p.previous}>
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
              </View>
            </View>
          </View>
        </View>
      </PullDown>
  );
}

/** Its own component, so a drag (and every tick of the song) only redraws the line and the times. */
function Seek({ id, hold }: { id: string; hold: ReturnType<typeof useSheetDismiss>['hold'] }) {
  const current = usePlayer((s) => s.queue[s.index]?.trackId === id);
  const position = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.position : 0));
  const known = useLibrary((s) => (findTrack(s, id)?.currentVersion?.durationMs ?? 0) / 1000);
  const duration = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.duration : 0)) || known;
  const [scrub, setScrub] = useState<number | null>(null);
  const at = scrub != null ? scrub * duration : Math.min(position, duration);
  const seek = (f: number) => {
    if (!duration) return;
    if (current) return usePlayer.getState().seek(f * duration);
    const v = findTrack(useLibrary.getState(), id)?.currentVersion;
    if (v) void usePlayer.getState().playVersion(id, v, f * duration);
  };
  return (
    <View style={{ marginTop: 14 }}>
      <SeekLine progress={duration ? position / duration : 0} onSeek={seek} onScrub={setScrub} hold={hold} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[styles.time, scrub != null && { color: colors.text }]}>{formatDuration(at * 1000) || '0:00'}</Text>
        <Text style={styles.time}>{duration ? `-${formatDuration((duration - at) * 1000) || '0:00'}` : ''}</Text>
      </View>
    </View>
  );
}

function RepeatButton() {
  const repeat = usePlayer((s) => s.repeat);
  const on = repeat !== 'off';
  const Icon = repeat === 'one' ? Repeat1 : Repeat;
  return (
    <IconButton label={repeat === 'off' ? 'Repeat is off' : repeat === 'one' ? 'Repeating this song' : 'Repeating the list'} size={44} onPress={() => usePlayer.getState().cycleRepeat()}>
      <Icon size={22} color={on ? colors.on : colors.text} strokeWidth={on ? 2.2 : 1.9} />
      {on ? <View pointerEvents="none" style={styles.dot} /> : null}
    </IconButton>
  );
}

const PAD = 24;

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: PAD },
  from: { textAlign: 'center', fontSize: 13, color: colors.textDim, marginTop: 6, paddingHorizontal: 12 },
  cover: { flex: 1, minHeight: 0, marginVertical: 16, alignItems: 'center', justifyContent: 'center' },
  names: { flexDirection: 'row', alignItems: 'center', gap: 4, marginRight: -8, minHeight: 52 },
  title: { fontFamily: fonts.bold, fontSize: 23, letterSpacing: -0.6, color: colors.text },
  about: { fontSize: 15, color: colors.textDim, marginTop: 3 },
  time: { fontSize: 12, color: colors.textDim, fontVariant: ['tabular-nums'] },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginHorizontal: -10 },
  play: { width: 70, height: 70, borderRadius: 35, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  device: { height: 40, marginTop: 8, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', bottom: 4, width: 4, height: 4, borderRadius: 2, backgroundColor: colors.on },
});

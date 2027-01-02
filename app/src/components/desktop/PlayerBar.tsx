import { versionTitle } from '@shared/types';
import { router } from 'expo-router';
import { Navigation, Pause, Play, Repeat, Repeat1, SkipBack, SkipForward } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';

import { modKey, shiftKeys } from '@/lib/desktop';
import { useTrackById } from '@/stores/library';
import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration } from '@/theme';
import { Cover } from '../Cover';
import { DevicesButton, useElsewhere } from '../Devices';
import { FavoriteButton } from '../favorites';
import { useGlide } from '../glide';
import { usePlayedAs } from '../LevelMatch';
import { ListenIcon } from '../ListenIcon';
import { IconButton, Text, Touchable } from '../primitives';
import { QueueButton } from '../QueueButton';
import { ShuffleButton } from '../ShuffleButton';
import { Slider } from './Slider';
import { ModeButton, StayButton, VolumeControl } from './playerButtons';
import { followTrackInActiveTab, hereOf, openListening, trackIdOf, useTabs } from './tabs';

export const PLAYER_BAR_HEIGHT = 72;

/** Full-width transport at the bottom of the desktop window. */
export function PlayerBar() {
  const { width } = useWindowDimensions();
  /** One row: the song on the left, the buttons beside it, the scrubber along the top edge. */
  const compact = width < 860;
  const track = useCurrentTrack();
  /** The song it's a stem of. */
  const song = useTrackById(track?.parentId ?? null);
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const canPrev = usePlayer((s) => s.queue.length > 0);
  const canNext = usePlayer((s) => s.upNext != null);
  const version = usePlayer((s) => s.queue[s.index]?.version);
  const followPlayback = usePlayer((s) => s.followPlayback);
  const stayOnTrack = usePlayer((s) => s.stayOnTrack);
  const repeat = usePlayer((s) => s.repeat);
  const p = usePlayer.getState();
  const has = !!track;
  const elsewhere = useElsewhere();
  const playedAs = usePlayedAs();
  /** Said in amber, instead of the artist. */
  const said = elsewhere ?? playedAs;

  const toggleFollow = () => {
    const turningOn = !usePlayer.getState().followPlayback;
    p.toggleFollowPlayback();
    // Turning follow on while viewing another track jumps that tab straight to the playing song.
    if (turningOn) {
      const cur = usePlayer.getState();
      const playingId = cur.queue[cur.index]?.trackId;
      if (playingId) followTrackInActiveTab(playingId);
    }
  };

  const repeatLabel =
    repeat === 'off'
      ? 'Loop off'
      : repeat === 'one' || stayOnTrack
        ? 'Loop current song'
        : 'Loop collection';
  const repeatTip =
    repeat === 'off'
      ? 'Loop: off'
      : repeat === 'one'
        ? 'Loop: current song'
        : stayOnTrack
          ? 'Loop: current song (stay on song)'
          : 'Loop: collection';

  return (
    <View style={styles.bar}>
      {compact && has ? (
        // No room for the scrubber between the times: it runs along the top edge instead.
        <View style={styles.topSeek}>
          <SongSlider />
        </View>
      ) : null}
      <View style={[styles.side, compact && { maxWidth: '100%' }]}>
        {track ? (
          <Touchable onPress={() => router.push(`/track/${track.id}`)} hint="Open this song" style={styles.now}>
            <Cover title={track.title} url={track.coverUrl} size={42} radius={6} />
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.text }}>
                {track.title}
              </Text>
              {/* Only what the owner set (artist) and which version: nothing filler. */}
              {said || song || track.artist || track.versionCount > 1 ? (
                <Text numberOfLines={1} style={{ fontSize: 11.5, color: said ? colors.on : colors.textDim, marginTop: 1 }}>
                  {said ?? [song && `Stem of ${song.title}`, track.artist, track.versionCount > 1 && version ? `${versionTitle(version)}${version.label || version.flares?.length ? '' : ` of ${track.versionCount}`}` : null].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          </Touchable>
        ) : null}
        {track && width >= 600 ? <FavoriteButton track={track} size={30} iconSize={15} color={colors.textDim} /> : null}
        {width < 600 ? null : (
          <View style={styles.modeButtons}>
            <ModeButton
              label={followPlayback ? 'Follow playing song: on' : 'Follow playing song: off'}
              tooltip={followPlayback ? 'Follow playing song: on — updates track tab' : 'Follow playing song: off'}
              active={followPlayback}
              onPress={toggleFollow}>
              <Navigation size={14} color={followPlayback ? colors.on : colors.textDim} fill={followPlayback ? colors.on : 'none'} strokeWidth={1.9} />
            </ModeButton>
            <StayButton />
          </View>
        )}
      </View>

      <View style={[styles.center, compact && styles.fixed]}>
        <View style={[styles.controls, compact && { gap: 4 }]}>
          <ShuffleButton size={30} iconSize={15} />
          <IconButton label="Previous" hint={`Previous  ${modKey}←`} onPress={() => p.previous()} size={30}>
            <SkipBack size={16} color={canPrev ? colors.text : colors.textFaint} fill={canPrev ? colors.text : colors.textFaint} />
          </IconButton>
          <Touchable onPress={p.toggle} disabled={!has} accessibilityLabel={playing ? 'Pause' : 'Play'} hint={playing ? 'Pause  Space' : 'Play  Space'} style={[styles.play, !has && { backgroundColor: colors.surfaceHigh }]}>
            {buffering && !playing ? (
              <ActivityIndicator size="small" color={colors.accentText} />
            ) : playing ? (
              <Pause size={15} color={colors.accentText} fill={colors.accentText} />
            ) : (
              <Play size={15} color={has ? colors.accentText : colors.textFaint} fill={has ? colors.accentText : colors.textFaint} style={{ marginLeft: 2 }} />
            )}
          </Touchable>
          <IconButton label="Next" hint={`Next  ${modKey}→`} onPress={p.next} size={30}>
            <SkipForward size={16} color={canNext ? colors.text : colors.textFaint} fill={canNext ? colors.text : colors.textFaint} />
          </IconButton>
          {/* (As wide as shuffle, so play is in the middle.) */}
          {width < 600 ? null : (
              <ModeButton label={repeatLabel} tooltip={repeatTip} active={repeat !== 'off'} onPress={p.cycleRepeat}>
                {repeat === 'one' ? (
                  <Repeat1 size={15} color={colors.on} strokeWidth={2.1} />
                ) : (
                  <Repeat size={15} color={repeat === 'all' ? colors.on : colors.textDim} strokeWidth={repeat === 'all' ? 2.1 : 1.8} />
                )}
              </ModeButton>
          )}
        </View>
        {compact ? null : (
          <View style={styles.scrub}>
            <Text style={styles.time}>{has ? formatDuration(position * 1000) : '–:––'}</Text>
            <SongSlider />
            <Text style={[styles.time, { textAlign: 'left' }]}>{has ? formatDuration(duration * 1000) : '–:––'}</Text>
          </View>
        )}
      </View>

      <View style={[styles.side, { justifyContent: 'flex-end' }, compact && styles.fixed]}>
        <ListenButton has={has} />
        <QueueButton size={28} iconSize={16} color={colors.textDim} />
        <DevicesButton size={28} iconSize={16} color={colors.textDim} />
        <VolumeControl width={width < 520 ? 0 : width < 1100 ? 72 : 104} />
      </View>
    </View>
  );
}

function SongSlider() {
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => (s.queue.length ? s.duration : 0));
  const running = usePlayer((s) => s.playing && !s.buffering);
  const until = usePlayer((s) => (s.loop && s.loop.trackId === s.queue[s.index]?.trackId ? s.loop.end : undefined));
  const glide = useGlide({ position, duration, running, until });
  return <Slider label="Seek" value={duration ? position / duration : 0} glide={glide} disabled={!duration} onCommit={(v) => usePlayer.getState().seek(v * duration)} />;
}

/** The listening screen, with the song that's on (or the one whose page you're on). */
function ListenButton({ has }: { has: boolean }) {
  const onSong = useTabs((s) => !!trackIdOf(hereOf(s).path));
  return (
    <IconButton label={has || onSong ? 'Listen — only the cover and the controls' : 'Listen — play a song first'} hint={has || onSong ? `Listen — only the cover and the controls (${shiftKeys('L')})` : undefined} size={28} onPress={openListening}>
      <ListenIcon size={16} color={has || onSong ? colors.textDim : colors.textFaint} />
    </IconButton>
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
  /** As wide as what's in it. */
  fixed: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', marginHorizontal: 0 },
  topSeek: { position: 'absolute', left: 0, right: 0, top: -7, height: 14, flexDirection: 'row', zIndex: 5 },
  side: { flex: 1, minWidth: 0, maxWidth: 360, flexDirection: 'row', alignItems: 'center', gap: 6 },
  now: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1, minWidth: 0, paddingRight: 4 },
  modeButtons: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  center: { flex: 1.4, alignItems: 'center', gap: 4, maxWidth: 560, marginHorizontal: 'auto' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  play: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  scrub: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch' },
  time: { width: 38, fontSize: 11, color: colors.textDim, textAlign: 'right', fontVariant: ['tabular-nums'] },
});

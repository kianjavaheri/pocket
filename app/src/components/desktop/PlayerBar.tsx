import { router } from 'expo-router';
import { Headphones, Navigation, NotebookPen, Pause, Pin, Play, Repeat, Repeat1, SkipBack, SkipForward, Volume, Volume1, Volume2, VolumeX } from 'lucide-react-native';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';

import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts, formatDuration } from '@/theme';
import { Cover } from '../Cover';
import { DevicesButton, useElsewhere } from '../Devices';
import { useGlide } from '../glide';
import { IconButton, Text, Touchable } from '../primitives';
import { QueueButton } from '../QueueButton';
import { ShuffleButton } from '../ShuffleButton';
import { Tooltip } from '../Tooltip';
import type { SongView } from '../ViewSwitch';
import { Slider } from './Slider';
import { setSongView, useEverySongView } from './songView';
import { followTrackInActiveTab } from './tabs';

export const PLAYER_BAR_HEIGHT = 72;

/** Full-width transport at the bottom of the desktop window. */
export function PlayerBar() {
  const { width } = useWindowDimensions();
  /** One row: the song on the left, the buttons beside it, the scrubber along the top edge. */
  const compact = width < 860;
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing);
  const buffering = usePlayer((s) => s.buffering);
  const position = usePlayer((s) => s.position);
  const duration = usePlayer((s) => s.duration);
  const volume = usePlayer((s) => s.volume);
  const muted = usePlayer((s) => s.muted);
  const canPrev = usePlayer((s) => s.queue.length > 0);
  const canNext = usePlayer((s) => s.upNext != null);
  const versionNumber = usePlayer((s) => s.queue[s.index]?.version.versionNumber);
  const followPlayback = usePlayer((s) => s.followPlayback);
  const stayOnTrack = usePlayer((s) => s.stayOnTrack);
  const repeat = usePlayer((s) => s.repeat);
  const p = usePlayer.getState();
  const has = !!track;
  const elsewhere = useElsewhere();

  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.34 ? Volume : volume < 0.67 ? Volume1 : Volume2;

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
          <Touchable onPress={() => router.push(`/track/${track.id}`)} style={styles.now}>
            <Cover title={track.title} url={track.coverUrl} size={42} radius={6} />
            <View style={{ flexShrink: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.text }}>
                {track.title}
              </Text>
              {/* Only what the owner set (artist) and which version: nothing filler. */}
              {elsewhere || track.artist || track.versionCount > 1 ? (
                <Text numberOfLines={1} style={{ fontSize: 11.5, color: elsewhere ? colors.on : colors.textDim, marginTop: 1 }}>
                  {elsewhere ?? [track.artist, track.versionCount > 1 ? `Version ${versionNumber} of ${track.versionCount}` : null].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
            </View>
          </Touchable>
        ) : null}
        {width < 600 ? null : (
          <View style={styles.modeButtons}>
            <ModeButton
              label={followPlayback ? 'Follow playing song: on' : 'Follow playing song: off'}
              tooltip={followPlayback ? 'Follow playing song: on — updates track tab' : 'Follow playing song: off'}
              active={followPlayback}
              onPress={toggleFollow}>
              <Navigation size={14} color={followPlayback ? colors.on : colors.textDim} fill={followPlayback ? colors.on : 'none'} strokeWidth={1.9} />
            </ModeButton>
            <ModeButton
              label={stayOnTrack ? 'Stay on current song' : 'Play next in list'}
              tooltip={stayOnTrack ? 'Stay on current song — stops after this track' : 'Play next in list — continues through queue'}
              active={stayOnTrack}
              onPress={p.toggleStayOnTrack}>
              <Pin size={14} color={stayOnTrack ? colors.on : colors.textDim} strokeWidth={stayOnTrack ? 2.1 : 1.8} />
            </ModeButton>
            <ModeButton label={repeatLabel} tooltip={repeatTip} active={repeat !== 'off'} onPress={p.cycleRepeat}>
              {repeat === 'one' ? (
                <Repeat1 size={15} color={colors.on} strokeWidth={2.1} />
              ) : (
                <Repeat size={15} color={repeat === 'all' ? colors.on : colors.textDim} strokeWidth={repeat === 'all' ? 2.1 : 1.8} />
              )}
            </ModeButton>
          </View>
        )}
      </View>

      <View style={[styles.center, compact && styles.fixed]}>
        <View style={[styles.controls, compact && { gap: 4 }]}>
          <ShuffleButton size={30} iconSize={15} />
          <IconButton label="Previous" onPress={() => p.previous()} size={30}>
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
          {/* Balances shuffle so play stays centred. */}
          {compact ? null : <View style={{ width: 30 }} />}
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
        {width < 720 ? null : <SongViews />}
        <QueueButton size={28} iconSize={16} color={colors.textDim} />
        <DevicesButton size={28} iconSize={16} color={colors.textDim} />
        {/* Another device has its own. */}
        {elsewhere ? null : (
          <>
            <IconButton label={muted ? 'Unmute' : 'Mute'} onPress={p.toggleMute} size={28}>
              <VolIcon size={16} color={colors.textDim} strokeWidth={1.8} />
            </IconButton>
            {width < 520 ? null : (
              <View style={{ width: width < 1100 ? 72 : 104 }}>
                <Slider label="Volume" value={muted ? 0 : volume} onChange={p.setVolume} />
              </View>
            )}
          </>
        )}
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

const VIEWS: { id: SongView; label: string; icon: typeof Headphones; tip: string }[] = [
  { id: 'listen', label: 'Listen', icon: Headphones, tip: 'Listen — songs in every tab: cover and controls' },
  { id: 'details', label: 'Review', icon: NotebookPen, tip: 'Review — songs in every tab: waveform, notes, versions' },
];

/** How songs look in all tabs. (On a song's page there's one for its own tab.) */
function SongViews() {
  const view = useEverySongView();
  return (
    <View accessibilityRole="tablist" style={styles.views}>
      {VIEWS.map(({ id, label, icon: Icon, tip }) => (
        <Tooltip key={id} text={tip}>
          <Touchable accessibilityRole="tab" accessibilityLabel={`${label} in all tabs`} aria-selected={view === id} onPress={() => setSongView(id)} style={[styles.view, view === id && { backgroundColor: '#3A3A40' }]}>
            <Icon size={14} color={view === id ? colors.text : colors.textDim} strokeWidth={1.9} />
          </Touchable>
        </Tooltip>
      ))}
    </View>
  );
}

/** Live-bar toggle button matching ShuffleButton's active dot indicator and delayed hover tooltip. */
function ModeButton({ label, tooltip, active, onPress, children }: { label: string; tooltip: string; active: boolean; onPress: () => void; children: React.ReactNode }) {
  return (
    <Tooltip text={tooltip}>
      <IconButton label={label} size={30} hideTitle onPress={onPress}>
        {children}
        {active ? <View pointerEvents="none" style={styles.activeDot} /> : null}
      </IconButton>
    </Tooltip>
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
  views: { flexDirection: 'row', height: 26, borderRadius: 13, padding: 2, marginRight: 4, backgroundColor: colors.surfaceHigh },
  view: { width: 30, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  activeDot: { position: 'absolute', bottom: 1, width: 4, height: 4, borderRadius: 2, backgroundColor: colors.on },
  center: { flex: 1.4, alignItems: 'center', gap: 4, maxWidth: 560, marginHorizontal: 'auto' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  play: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  scrub: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'stretch' },
  time: { width: 38, fontSize: 11, color: colors.textDim, textAlign: 'right', fontVariant: ['tabular-nums'] },
});

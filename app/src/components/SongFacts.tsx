// On a phone, under a song's name: who made it on one line, where it stands on the next. Comparing two versions is behind A/B.
import { artistOf, type Track, type TrackVersion, vocalistsOf } from '@shared/types';
import { Fragment, type ReactNode, useContext } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { create } from 'zustand';

import { kv } from '@/lib/storage';
import { usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { type AB, ABSwitch, type Heard } from './ABSwitch';
import { Flares } from './flares';
import { MatchPill } from './LevelMatch';
import { OnColor, SHADE, Text, Touchable, useToolInk } from './primitives';
import { openProducers, openVocalists, producerText } from './producers';
import { StatusPill, TempoKey } from './trackBits';

const SIZE = Platform.OS === 'web' ? 13 : 14;
const OPEN_KEY = 'pocket.compare';
/** Whether A and B are out. For every song, and remembered on this device. */
const useCompare = create<{ open: boolean }>(() => ({ open: false }));
void kv.get<boolean>(OPEN_KEY).then((open) => {
  if (open) useCompare.setState({ open });
});

/** "v12", and when it isn't the newest "v9 of 12". */
function versionText(track: Track, v: TrackVersion) {
  const all = track.versionCount;
  return v.label || (v.id === track.currentVersion?.id || v.versionNumber > all ? `v${v.versionNumber}` : `v${v.versionNumber} of ${all}`);
}

/** `stemOf`: a stem says which song it belongs to, and has no status. */
export function SongFacts({ track, version, dim, ab, onHear, onChanged, stemOf }: { track: Track; version?: TrackVersion; dim: string; ab: AB; onHear: (x: Heard) => void; onChanged: (v: TrackVersion) => void; stemOf?: ReactNode }) {
  const open = useCompare((s) => s.open);
  const matched = usePlayer((s) => s.matched?.trackId === track.id);
  const tinted = useContext(OnColor);
  const ink = useToolInk();
  const artist = artistOf(track);
  const people: { text: string; change?: () => void }[] = [
    ...(artist ? [{ text: artist }] : []),
    ...(track.producer ? [{ text: producerText(track), change: () => openProducers([track.id]) }] : []),
    ...(track.vocalist ? [{ text: `Vocals by ${vocalistsOf(track).join(', ')}`, change: () => openVocalists(track) }] : []),
  ];
  const pair = !!ab.a && !!ab.b;
  const named = version && track.versionCount > 1;
  const text = { fontSize: SIZE, color: dim };
  return (
    <View style={{ gap: 12 }}>
      {people.length ? (
        <Text numberOfLines={2} style={{ fontSize: SIZE, lineHeight: 20, color: dim }}>
          {people.map(({ text, change }, i) => (
            <Fragment key={text}>
              {/* (All three: the vocals on a line of their own, or a dot is left at the end.) */}
              {!i ? '' : i === 2 ? '\n' : '  ·  '}
              <Text onPress={change} accessibilityRole={change ? 'button' : undefined} style={{ fontSize: SIZE, color: dim }}>
                {text}
              </Text>
            </Fragment>
          ))}
        </Text>
      ) : null}
      {stemOf ? <View style={{ flexDirection: 'row' }}>{stemOf}</View> : null}
      <View style={styles.row}>
        {stemOf ? null : <StatusPill track={track} />}
        <View style={styles.facts}>
          {named ? (
            <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>
              {versionText(track, version)}
            </Text>
          ) : null}
          <Flares version={version} bare color={dim} />
          {named && (version.bpm || version.key) ? <Text style={text}>·</Text> : null}
          <TempoKey trackId={track.id} version={version} onChanged={onChanged} style={text} />
        </View>
        {pair ? (
          <Touchable
            onPress={() => {
              useCompare.setState({ open: !open });
              void kv.set(OPEN_KEY, !open);
            }}
            haptics
            hitSlop={8}
            accessibilityLabel={open ? 'Put A and B away' : 'Compare two versions'}
            accessibilityState={{ expanded: open }}
            style={[styles.compare, { backgroundColor: tinted ? SHADE : colors.surface }]}>
            {/* (Put away with the volume matched: that's still on.) */}
            <Text style={[styles.letters, { color: open || matched ? colors.on : ink }]}>A/B</Text>
          </Touchable>
        ) : null}
      </View>
      {pair && open ? (
        <Animated.View entering={FadeIn.duration(140)} style={styles.pair}>
          <ABSwitch ab={ab} onHear={onHear} />
          {track.versionCount > 1 ? <MatchPill track={track} ab={ab} /> : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  facts: { flex: 1, minWidth: 0, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', gap: 6 },
  compare: { height: 26, paddingHorizontal: 11, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  letters: { fontFamily: fonts.medium, fontSize: 12.5 },
  pair: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
});

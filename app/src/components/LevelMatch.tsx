// Comparing A and B equally loud, so the louder one doesn't win just for being louder. It changes what's heard, so it's
// never on by itself, belongs to one song only, and says which version it turned down for as long as it's on.
import { dbText, matchGains } from '@shared/loudness';
import { speedText } from '@shared/speed';
import type { Track } from '@shared/types';
import { Volume1 } from 'lucide-react-native';
import { useContext, useEffect } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { isPhoneBrowser } from '@/lib/device';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import type { AB, Heard } from './ABSwitch';
import { OnColor, SHADE, Text, Touchable, useToolInk } from './primitives';

const web = Platform.OS === 'web';

/** When the song that's on isn't played as it is: how, for the bar it's in, instead of the artist. */
export function usePlayedAs(): string | null {
  const db = usePlayer((s) => (s.elsewhere ? null : (s.matched?.gains[s.queue[s.index]?.version.id ?? ''] ?? null)));
  const speed = usePlayer((s) => s.sped?.speed);
  return [speed ? `${speedText(speed)} speed` : null, db == null ? null : db < 0 ? `Volume matched: ${dbText(db)}` : 'Volume matched'].filter(Boolean).join(' · ') || null;
}

const nameOf = (x: Heard) => (x.name === 'Song' ? 'The song' : x.name);
const measured = (x: Heard) => x.file.lufs != null && Number.isFinite(x.file.lufs) && x.file.lufs > -70;

export function MatchPill({ track, ab }: { track: Track; ab: AB }) {
  const matched = usePlayer((s) => (s.matched?.trackId === track.id ? s.matched.gains : null));
  const elsewhere = usePlayer((s) => s.elsewhere);
  const ink = useToolInk();
  const tinted = useContext(OnColor);
  const on = !!matched;
  const { a, b } = ab;
  // A stem is quieter than its song because it's only a part of it.
  const pair = a && b && !a.stem && !b.stem ? [a, b] : null;
  const gains = pair && matchGains(pair.map((x) => x.file));
  const down = (g: Record<string, number> | null) => pair?.find((x) => (g?.[x.file.id] ?? 0) < 0);

  // Something else was put in A or B: it's about those two now.
  const next = on && pair ? JSON.stringify(gains ?? Object.fromEntries(pair.map((x) => [x.file.id, 0]))) : null;
  const now = on ? JSON.stringify(matched) : null;
  useEffect(() => {
    if (next && next !== now) usePlayer.getState().matchLoudness({ trackId: track.id, gains: JSON.parse(next) as Record<string, number> });
  }, [next, now, track.id]);

  if (elsewhere || track.parentId || (!pair && !on)) return null;
  const quieter = down(matched);
  const toggle = () => {
    if (on) {
      usePlayer.getState().matchLoudness(null);
      return ui.toast('The volume is back to how you exported it');
    }
    const unknown = pair!.find((x) => !measured(x));
    if (unknown) return ui.toast(`${nameOf(unknown)} hasn’t been measured yet. Play it once, then try again.`);
    if (!gains) return ui.toast(`${nameOf(pair![0]!)} and ${nameOf(pair![1]!)} are equally loud already.`);
    usePlayer.getState().matchLoudness({ trackId: track.id, gains });
    const louder = down(gains)!;
    ui.toast(`${nameOf(louder)} now plays ${Math.abs(gains[louder.file.id]!).toFixed(1)} dB quieter, as loud as ${nameOf(pair!.find((x) => x !== louder)!)}. Your files don’t change.`);
  };
  const what = quieter ? `${nameOf(quieter)} ${dbText(matched![quieter.file.id]!)}` : 'Volume matched';
  return (
    <Touchable
      onPress={toggle}
      haptics
      hitSlop={8}
      accessibilityLabel={on ? `The volume is matched${quieter ? `: ${what}` : ''}. Turn it off` : 'Match volume'}
      hint={on ? `${quieter ? `${nameOf(quieter)} is turned down to match. ` : ''}Click to hear the real volume again` : 'Turn the louder one of A and B down, so you compare the mix and not the volume. Files don’t change'}>
      <View style={[styles.pill, { backgroundColor: on ? 'rgba(245,185,70,0.17)' : tinted ? SHADE : colors.surface }]}>
        <Volume1 size={web ? 13 : 14} color={on ? colors.on : ink} strokeWidth={2} />
        <Text numberOfLines={1} style={[styles.text, { color: on ? colors.on : ink }]}>
          {/* (On a phone as wide as it was: nothing around it moves.) */}
          {on ? (quieter && web && !isPhoneBrowser ? `Volume matched · ${what}` : what) : 'Match volume'}
        </Text>
      </View>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, height: web && !isPhoneBrowser ? 22 : 28, paddingHorizontal: web ? 9 : 10, borderRadius: 14 },
  text: { fontFamily: fonts.medium, fontSize: web ? 12 : 12.5, fontVariant: ['tabular-nums'] },
});

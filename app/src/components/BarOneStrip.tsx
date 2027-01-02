// Over the waveform while you set where bar 1 starts. The line itself is on the waveform (Waveform.tsx).
import type { TrackVersion } from '@shared/types';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { type ReactNode, useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { positionNow, usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { cancelBarOne, findSound, moveBarOne, putBarOne, saveBarOne, useBarOne } from './barOne';
import { Text, Touchable, useToolInk } from './primitives';
import type { WaveView } from './waveView';

const web = Platform.OS === 'web';

export function BarOneStrip({ trackId, version, position, duration, view, onChanged, onSeek }: { trackId: string; version: TrackVersion; /** Where the playhead is drawn. */ position: number; duration: number; view: WaveView; onChanged: (v: TrackVersion) => void; onSeek: (f: number) => void }) {
  const ink = useToolInk();
  const { at, put, finding, saving } = useBarOne();
  const on = usePlayer((s) => s.queue[s.index]?.version.id === version.id);

  // Close up, so a pixel is a few milliseconds. And back to all of it afterwards.
  const latest = useRef({ view, at, duration });
  useEffect(() => {
    latest.current = { view, at, duration };
  });
  useEffect(() => {
    const { view: v, at: s, duration: d } = latest.current;
    v.closeTo(s / d);
  }, [put]);
  useEffect(() => () => latest.current.view.whole(), []);

  const save = () => void saveBarOne(trackId, version, onChanged);
  const keys = useRef(save);
  useEffect(() => {
    keys.current = save;
  });
  useEffect(() => {
    if (!web) return;
    const press = (e: KeyboardEvent) => {
      const el = e.target as Element | null;
      if (e.isComposing || useUi.getState().dialog || el?.closest?.('input,textarea,[contenteditable=true]')) return;
      if (e.key === 'Escape') cancelBarOne();
      else if (e.key === 'Enter' && !el?.closest?.('button,[role=button]')) keys.current();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, []);

  const step = (by: number) => moveBarOne(Math.min(duration, Math.max(0, useBarOne.getState().at + by)));
  const hear = () => {
    onSeek(Math.max(0, at) / duration);
    const p = usePlayer.getState();
    if (on && !p.playing) p.toggle();
  };
  return (
    <View style={styles.strip}>
      <View style={styles.group}>
        <Text style={[styles.text, { color: ink }]}>Bar 1 starts at</Text>
        <View style={styles.time}>
          <Nudge label="A little earlier" onStep={() => step(-0.001)}>
            <ChevronLeft size={web ? 15 : 19} color={ink} strokeWidth={2} />
          </Nudge>
          <Text style={styles.at}>{`${at.toFixed(3)} s`}</Text>
          <Nudge label="A little later" onStep={() => step(0.001)}>
            <ChevronRight size={web ? 15 : 19} color={ink} strokeWidth={2} />
          </Nudge>
        </View>
      </View>
      <View style={styles.group}>
        <Pill label={finding ? 'Listening…' : 'Where the sound starts'} hint="Skips the silence before the song" disabled={finding} onPress={() => void findSound(version)} />
        <Pill label="At the playhead" hint="Click the waveform to put the playhead somewhere, then this" onPress={() => (on ? void positionNow().then(putBarOne) : putBarOne(position))} />
        <Pill label="Play from bar 1" hint="Hear if it starts in the right place" onPress={hear} />
      </View>
      <View style={[styles.group, { marginLeft: 'auto' }]}>
        <Pill label="Cancel" plain onPress={cancelBarOne} />
        <Pill label="Save" main disabled={saving} onPress={save} />
      </View>
    </View>
  );
}

function Pill({ label, hint = '', main, plain, disabled, onPress }: { label: string; hint?: string; main?: boolean; plain?: boolean; disabled?: boolean; onPress: () => void }) {
  const ink = useToolInk();
  return (
    <Touchable onPress={onPress} disabled={disabled} haptics accessibilityLabel={label} hint={hint} style={[styles.pill, plain ? { paddingHorizontal: 6 } : { backgroundColor: main ? colors.accent : DARKER }]}>
      <Text style={[styles.text, { color: main ? colors.accentText : ink }]}>{label}</Text>
    </Touchable>
  );
}

/** A little at a time; held down it keeps going, faster and faster. */
export function Nudge({ label, onStep, children }: { label: string; onStep: () => void; children: ReactNode }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const step = useRef(onStep);
  useEffect(() => {
    step.current = onStep;
  });
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);
  const go = (n: number) => {
    step.current();
    timer.current = setTimeout(() => go(n + 1), n ? Math.max(12, 90 - n * 6) : 350);
  };
  return (
    <Touchable
      accessibilityLabel={label}
      hint={`${label}. Hold to keep going`}
      hitSlop={8}
      onPressIn={() => {
        stop();
        go(0);
      }}
      onPressOut={stop}
      style={styles.nudge}>
      {children}
    </Touchable>
  );
}

const DARKER = 'rgba(0,0,0,0.22)';

const styles = StyleSheet.create({
  strip: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 18, rowGap: 8, marginBottom: 16 },
  group: { maxWidth: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  text: { fontFamily: fonts.medium, fontSize: web ? 12.5 : 14 },
  time: { flexDirection: 'row', alignItems: 'center', height: web ? 28 : 36, borderRadius: 18, backgroundColor: DARKER },
  at: { minWidth: web ? 56 : 66, textAlign: 'center', fontFamily: fonts.semibold, fontSize: web ? 12.5 : 14.5, color: colors.on, fontVariant: ['tabular-nums'] },
  nudge: { height: '100%', width: web ? 26 : 34, alignItems: 'center', justifyContent: 'center' },
  pill: { height: web ? 28 : 36, borderRadius: 18, paddingHorizontal: web ? 12 : 14, justifyContent: 'center' },
});

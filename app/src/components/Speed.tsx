// Faster or slower: the song that's on, without changing its file. The same controls are in the editor.
import { bpmRange, bpmText, speedAt, speedFor, speedSays, speedSpot, speedText, tidySpeed } from '@shared/speed';
import type { Track, TrackVersion } from '@shared/types';
import { Gauge, Minus, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, StyleSheet, Switch, View } from 'react-native';

import { isPhoneBrowser, isTouchBrowser } from '@/lib/device';
import { trackById } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Nudge } from './BarOneStrip';
import { dom } from './desktop/dom';
import { Slider } from './desktop/Slider';
import { Toggle } from './desktop/Toggle';
import { Slider as TouchSlider } from './editor/touch/Slider';
import { Field, Text, Touchable, useToolInk } from './primitives';

const web = Platform.OS === 'web';
const mouse = web && !isTouchBrowser;
/** This close to 1× on the slider, it's 1×. */
const CATCH = 0.02;
/** On a phone the speed stands where the icon was, and is wider. */
const VALUE = 42;

const songOf = (id: string | undefined) => (id ? (trackById(id)?.parentId ?? id) : undefined);

/** On the song's page. Amber, with the speed, while it isn't 1×. */
export function SpeedButton({ track, size = web ? 15 : 19 }: { track: Track; size?: number }) {
  const ink = useToolInk();
  const song = track.parentId ?? track.id;
  const isOn = usePlayer((s) => songOf(s.queue[s.index]?.trackId) === song);
  const speed = usePlayer((s) => (s.sped?.trackId === song ? s.sped.speed : 1));
  const color = speed !== 1 ? colors.on : ink;
  const words = mouse || (web && !isPhoneBrowser);
  return (
    <View {...(web ? dom({ dataSet: { menuAnchor: 'left' } }) : null)}>
      <Touchable
        onPress={() => (isOn ? openSpeed(song) : ui.toast('Play this song first. Then you can slow it down or speed it up.'))}
        haptics
        hitSlop={8}
        accessibilityLabel={speed === 1 ? 'Speed' : `Speed: ${speedText(speed)}`}
        hint="Play it slower or faster. The file doesn’t change"
        style={[styles.button, words ? null : { minWidth: size }]}>
        {words || speed === 1 ? <Gauge size={size} color={color} strokeWidth={1.9} /> : null}
        {words || speed !== 1 ? <Text numberOfLines={1} style={[styles.buttonText, words ? { minWidth: 38 } : { fontSize: 13, width: VALUE, maxWidth: VALUE, marginHorizontal: (size - VALUE) / 2, textAlign: 'center' }, { color }]}>{speed === 1 ? 'Speed' : speedText(speed)}</Text> : null}
      </Touchable>
    </View>
  );
}

const openSpeed = (song: string) => ui.custom({ title: 'Speed', width: 272, sheet: true, swipe: true, render: () => <SongSpeed song={song} /> });

function SongSpeed({ song }: { song: string }) {
  const speed = usePlayer((s) => (s.sped?.trackId === song ? s.sped.speed : 1));
  const keepPitch = usePlayer((s) => s.sped?.keepPitch ?? s.keepPitch);
  const version: TrackVersion | undefined = usePlayer((s) => s.queue[s.index]?.version);
  return <SpeedControls speed={speed} keepPitch={keepPitch} bpm={version?.bpm} onChange={(to, keep) => usePlayer.getState().setSpeed(to, keep)} />;
}

/** `onDone`: the slider was let go of, or a button pressed. */
export function SpeedControls({ speed, keepPitch, bpm, onChange, onDone, inPanel }: { speed: number; keepPitch: boolean; bpm?: number | null; onChange: (speed: number, keepPitch: boolean) => void; onDone?: () => void; /** The phone's editor has room around it of its own. */ inPanel?: boolean }) {
  const set = (to: number) => to !== speed && onChange(to, keepPitch);
  const press = (to: number) => {
    set(to);
    onDone?.();
  };
  const slide = (spot: number) => set(Math.abs(spot - 0.5) < CATCH ? 1 : speedAt(spot));
  const spot = speedSpot(speed);
  /** The tempo while it's being typed, the speed it made (once that's another one, something else was used), and the one before. */
  const [typed, setTyped] = useState<{ text: string; speed: number; was: number } | null>(null);
  const now = typed?.speed === speed ? typed : null;
  const typing = now?.text ?? null;
  const wanted = (text: string) => (bpm ? speedFor(bpm, Number(text.replace(',', '.'))) : null);
  const type = (text: string) => {
    const was = now?.was ?? speed;
    const to = wanted(text) ?? was;
    setTyped({ text, speed: to, was });
    set(to);
  };
  const icon = { size: mouse ? 14 : 18, color: colors.text, strokeWidth: 2 };
  return (
    <View style={[styles.panel, isTouchBrowser && !inPanel && { paddingHorizontal: 18, paddingBottom: 26 }, inPanel && { paddingBottom: 6, paddingRight: 4 }]}>
      <View style={styles.top}>
        <View style={{ flex: 1, alignItems: 'flex-start' }}>
          <Touchable onPress={() => press(1)} haptics={speed !== 1} hitSlop={8} accessibilityLabel={speed === 1 ? speedText(speed) : `${speedText(speed)}. Back to 1×`} hint={speed === 1 ? '' : 'Back to 1×'}>
            <Text style={[styles.value, { color: speed === 1 ? colors.text : colors.on }]}>{speedText(speed)}</Text>
          </Touchable>
        </View>
        {bpm ? (
          <View style={styles.tempo}>
            {inPanel ? (
              // (At the bottom of the screen, where the keyboard goes.)
              <Touchable onPress={() => void askTempo(bpm, speed, press)} accessibilityLabel={`${bpmText(bpm * speed)} BPM. Change it`} style={[styles.bpm, { justifyContent: 'center' }]}>
                <Text style={styles.bpmText}>{bpmText(bpm * speed)}</Text>
              </Touchable>
            ) : (
              <Field
                value={typing ?? bpmText(bpm * speed)}
                onChangeText={type}
                onBlur={() => {
                  setTyped(null);
                  onDone?.();
                }}
                selectTextOnFocus
                keyboardType="decimal-pad"
                maxLength={6}
                accessibilityLabel="BPM"
                {...(web ? dom({ dataSet: { hint: 'Type the BPM you want' } }) : null)}
                style={[styles.bpm, styles.bpmText]}
              />
            )}
            <Text style={styles.unit}>BPM</Text>
          </View>
        ) : null}
        <View style={styles.nudges}>
          <Nudge label="A little slower" onStep={() => press(tidySpeed(speed - 0.01))}>
            <Minus {...icon} />
          </Nudge>
          <Nudge label="A little faster" onStep={() => press(tidySpeed(speed + 0.01))}>
            <Plus {...icon} />
          </Nudge>
        </View>
      </View>
      <Text numberOfLines={1} style={[styles.says, { marginBottom: mouse ? 8 : 6 }]}>
        {bpm && typing !== null && !wanted(typing) ? `It can be ${bpmRange(bpm)}` : speedSays(speed, keepPitch, bpm)}
      </Text>
      {mouse ? <View style={{ flexDirection: 'row', height: 20 }}><Slider label="Speed" value={spot} onChange={slide} onCommit={() => onDone?.()} height={20} /></View> : <TouchSlider bare label="Speed" text={speedText(speed)} value={spot} min={0} max={1} rest={0.5} onChange={slide} onDone={onDone} />}
      <View style={[styles.marks, !mouse && { marginTop: -8, paddingHorizontal: 6 }]}>
        {[0.5, 1, 2].map((x) => (
          <Touchable key={x} onPress={() => press(x)} hitSlop={8} accessibilityLabel={speedText(x)} hint={x === 1 ? 'Back to how it is' : ''}>
            <Text style={styles.mark}>{speedText(x)}</Text>
          </Touchable>
        ))}
      </View>
      <View style={styles.keep}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.label}>Keep the pitch</Text>
          <Text style={styles.says}>{keepPitch ? 'Only the tempo changes' : 'The pitch goes along, like on a tape'}</Text>
        </View>
        {web ? <Toggle label="Keep the pitch" on={keepPitch} onChange={keep} /> : <Switch value={keepPitch} onValueChange={keep} trackColor={{ true: '#34C759' }} accessibilityLabel="Keep the pitch" style={{ alignSelf: 'center' }} />}
      </View>
    </View>
  );
  function keep(on: boolean) {
    onChange(speed, on);
    onDone?.();
  }
}

async function askTempo(bpm: number, speed: number, onSpeed: (speed: number) => void) {
  const text = await ui.prompt({ title: 'BPM', placeholder: bpmRange(bpm), initial: bpmText(bpm * speed), confirmLabel: 'Set', numeric: 'decimal' });
  if (!text) return;
  const to = speedFor(bpm, Number(text.replace(',', '.')));
  if (to) onSpeed(to);
  else ui.toast(`This clip can be ${bpmRange(bpm)}`);
}

const styles = StyleSheet.create({
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  buttonText: { fontFamily: fonts.medium, fontSize: 12, fontVariant: ['tabular-nums'] },
  panel: { paddingTop: 2, paddingBottom: mouse ? 6 : 12, paddingHorizontal: mouse ? 4 : 0 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  value: { fontFamily: fonts.bold, fontSize: mouse ? 20 : 27, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  says: { fontSize: mouse ? 12 : 13.5, color: colors.textDim, marginTop: 1, fontVariant: ['tabular-nums'] },
  tempo: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bpm: { width: mouse ? 52 : 66, height: mouse ? 28 : 38, paddingHorizontal: 4, borderWidth: 0, borderRadius: mouse ? 8 : 11, backgroundColor: 'rgba(255,255,255,0.07)' },
  bpmText: { textAlign: 'center', fontFamily: fonts.medium, fontSize: mouse ? 13 : 16, color: colors.text, fontVariant: ['tabular-nums'] },
  unit: { fontSize: mouse ? 12 : 13.5, color: colors.textDim },
  nudges: { flexDirection: 'row', alignItems: 'center', height: mouse ? 28 : 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.07)' },
  marks: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 1 },
  mark: { fontSize: mouse ? 11 : 12.5, color: colors.textFaint, fontVariant: ['tabular-nums'] },
  keep: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: mouse ? 14 : 20 },
  label: { fontFamily: fonts.medium, fontSize: mouse ? 13 : 16, color: colors.text },
});

// A project in the touch editor. One clip is always the current one, the one under the line: that's what
// the buttons at the bottom work on, so there's nothing to select first.
import * as E from '@shared/edit';
import { speedText } from '@shared/speed';
import { ChevronLeft, Copy, Gauge, Pause, Play, Plus, Redo2, Repeat, Scissors, SkipBack, SkipForward, Trash2, Undo2, Volume2, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { type SharedValue, useAnimatedReaction } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { haptic, IconButton, Text, Touchable } from '@/components/primitives';
import { SpeedControls } from '@/components/Speed';
import { ReorderRows } from '@/components/ReorderList';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { useExporting } from '../exporting';
import { clock, DB_MAX, DB_MIN, toDb, toGain } from '../look';
import { leave } from '../projects';
import { sourceOf } from '../sources';
import { before, change, dismissProblem, during, endDrag, layerOf, projectName, redo, sliceAt, undo, useEditor } from '../store';
import { toggle } from '../transport';
import { ExportButton } from './Export';
import { openPicks } from './Picks';
import { usePlayhead } from './playhead';
import { Slider } from './Slider';
import { Strip } from './Strip';

const ROW_H = 54;
const LONGEST_FADE = 10;
type Panel = 'volume' | 'fade' | 'speed' | null;

export function Work() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // A phone on its side: the list goes next to the clips.
  const wide = height < 480;
  const edit = useEditor((s) => s.edit);
  const playing = useEditor((s) => s.playing);
  const playhead = usePlayhead();
  const { head, aim, now } = playhead;
  const [index, setIndex] = useState(0);
  const [trimming, setTrimming] = useState<number | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  /** While it plays, the open panel stays with the clip it was opened for, not the one going by. */
  const [pinned, setPinned] = useState<string>();

  // The buttons and the list work on one layer. Tapping a clip on another one goes to that, too.
  const layer = layerOf(edit, useEditor((s) => s.layer));
  const lanes = E.lanesOf(edit);
  const clips = E.inLane(edit, layer);
  const starts = clips.map((c) => c.at);
  useAnimatedReaction(
    () => {
      // A hair before a clip is that clip: its start isn't always a round number.
      const t = aim.get() < 0 ? head.get() : aim.get();
      let i = starts.length - 1;
      while (i > 0 && starts[i]! > t + 1e-4) i--;
      return i;
    },
    (i, was) => {
      if (i !== was) scheduleOnRN(setIndex, i);
    },
  );
  const current = clips[Math.min(Math.max(0, index), clips.length - 1)];
  const inPanel = (playing && edit.clips.find((c) => c.id === pinned)) || current;
  const goTo = (t: number) => {
    playhead.goTo(t);
    setPinned(E.clipAt(useEditor.getState().edit, t, sourceOf, (c) => E.laneOf(c) === layer)?.id);
  };
  const press = () => {
    if (!playing) now();
    setPinned(current?.id);
    toggle();
  };

  const split = () => {
    const t = now();
    const n = edit.clips.length;
    if (current) sliceAt(t, current.id);
    if (useEditor.getState().edit.clips.length === n) ui.toast(n >= E.MAX_CLIPS ? 'That’s as many clips as fit.' : 'Move the line to where you want to split.');
  };
  const duplicate = () => {
    if (!current) return;
    const made = E.cloneClips(edit, [current.id], sourceOf);
    if (!made.ids.length) return ui.toast('That’s as many clips as fit.');
    change(made.edit, []);
    goTo(made.edit.clips.find((c) => c.id === made.ids[0])!.at);
  };
  const remove = () => {
    if (!current) return;
    change(E.removeClips(edit, [current.id], sourceOf), []);
    goTo(current.at);
  };
  const reorder = (ids: string[], moved: string) => {
    const e = useEditor.getState().edit;
    const next = E.numberClip(e, moved, ids.indexOf(moved) + 1, sourceOf);
    if (next.clips.every((c, i) => c.id === e.clips[i]!.id)) return;
    change(next, []);
    goTo(next.clips.find((c) => c.id === moved)!.at);
  };
  const jump = (by: 1 | -1) => {
    const t = now();
    if (by > 0) return goTo(starts.find((s) => s > t + 0.01) ?? E.totalOf(edit, sourceOf));
    // A moment in: back to its own start first.
    goTo(starts.findLast((s) => s < t - (playing ? 1 : 0.05)) ?? 0);
  };
  const open = (p: Panel) => {
    setPinned(current?.id);
    setPanel(panel === p ? null : p);
  };

  const list = (
    <ReorderRows
      ids={clips.map((c) => c.id)}
      rowHeight={ROW_H}
      bottom={16}
      current={current?.id}
      onOrder={reorder}
      label={(id) => `Drag clip ${clips.findIndex((c) => c.id === id) + 1}`}
      renderRow={(id) => {
        const i = clips.findIndex((c) => c.id === id);
        return clips[i] ? <ClipRow clip={clips[i]} number={i + 1} on={id === current?.id} onPress={() => goTo(clips[i]!.at)} /> : null;
      }}
      footer={<Add />}
    />
  );
  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <Head tight={wide} />
      <Problems />
      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', minHeight: 0 }}>
        <View style={wide ? { flex: 1, minWidth: 0 } : null}>
          <Time head={head} total={E.totalOf(edit, sourceOf)} trimming={trimming} tight={wide} />
          {edit.clips.length ? (
            <Strip edit={edit} current={current} playhead={playhead} onTrimming={setTrimming} />
          ) : (
            <View style={styles.nothing}>
              <Text style={{ fontSize: 15, color: colors.textDim }}>No clips left. Add one, or undo.</Text>
            </View>
          )}
          <View style={[styles.transport, wide && { height: 48, marginTop: -13 }]}>
            {/* As wide as the loop button, so play stays in the middle. */}
            <View style={{ width: 48 }} />
            <IconButton label="Previous clip" size={48} hideTitle onPress={() => jump(-1)}>
              <SkipBack size={22} color={colors.text} fill={colors.text} strokeWidth={1.8} />
            </IconButton>
            <Touchable haptics disabled={!edit.clips.length} onPress={press} accessibilityLabel={playing ? 'Pause' : 'Play'} style={[styles.play, wide && { width: 46, height: 46 }]}>
              {playing ? <Pause size={26} color={colors.accentText} fill={colors.accentText} strokeWidth={0} /> : <Play size={26} color={colors.accentText} fill={colors.accentText} strokeWidth={0} style={{ marginLeft: 3 }} />}
            </Touchable>
            <IconButton label="Next clip" size={48} hideTitle onPress={() => jump(1)}>
              <SkipForward size={22} color={colors.text} fill={colors.text} strokeWidth={1.8} />
            </IconButton>
            <LoopClip />
          </View>
        </View>
        <View style={wide ? { width: 270 } : styles.list}>
          {lanes > 1 ? (
            <View accessibilityRole="tablist" style={styles.layers}>
              {Array.from({ length: lanes }, (_, l) => (
                <Touchable
                  key={l}
                  haptics
                  accessibilityRole="tab"
                  accessibilityState={{ selected: l === layer }}
                  disabled={!edit.clips.some((c) => E.laneOf(c) === l)}
                  onPress={() => useEditor.setState({ layer: l })}
                  style={[styles.layer, l === layer && { backgroundColor: colors.surfaceHigh }]}>
                  <Text style={[styles.layerText, l === layer && { color: colors.text }]}>Layer {l + 1}</Text>
                </Touchable>
              ))}
            </View>
          ) : null}
          {list}
        </View>
      </View>

      {panel && inPanel ? <Settings key={`${panel}${inPanel.id}`} panel={panel} clip={inPanel} number={E.numberOf(edit, inPanel.id)} count={edit.clips.length} onClose={() => setPanel(null)} /> : null}
      <View style={[styles.tools, { paddingBottom: Math.max(insets.bottom - 8, 6) }]}>
        <Tool label="Split" tight={wide} disabled={!current} onPress={split} icon={<Scissors {...ic} />} />
        <Tool label="Volume" tight={wide} disabled={!current} on={panel === 'volume'} onPress={() => open('volume')} icon={<Volume2 {...ic} />} />
        <Tool label="Fade" tight={wide} disabled={!current} on={panel === 'fade'} onPress={() => open('fade')} icon={<FadeIcon />} />
        <Tool label="Speed" tight={wide} disabled={!current} on={panel === 'speed'} onPress={() => open('speed')} icon={<Gauge {...ic} />} />
        <Tool label="Duplicate" tight={wide} disabled={!current} onPress={duplicate} icon={<Copy {...ic} />} />
        <Tool label="Delete" tight={wide} disabled={!current} onPress={remove} icon={<Trash2 {...ic} />} />
      </View>
    </View>
  );
}

/** Keeps playing the clip under the line. Looks like the repeat button where songs are played. */
function LoopClip() {
  const loop = useEditor((s) => s.loop);
  return (
    <IconButton
      label={loop ? 'Stop looping the clip' : 'Loop the clip'}
      size={48}
      hideTitle
      onPress={() => {
        haptic();
        useEditor.setState({ loop: !loop });
      }}>
      <Repeat size={21} color={loop ? colors.on : colors.text} strokeWidth={loop ? 2.2 : 1.9} />
      {loop ? <View pointerEvents="none" style={styles.dot} /> : null}
    </IconButton>
  );
}

function Head({ tight }: { tight: boolean }) {
  const name = useEditor(projectName);
  const saved = useEditor((s) => s.saved);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const clips = useEditor((s) => s.edit.clips.length > 0);
  const { phase, label } = useExporting();
  const rename = async () => {
    const next = await ui.prompt({ title: 'Rename project', initial: name, confirmLabel: 'Rename' });
    if (next) useEditor.setState({ name: next });
  };
  const status = phase !== 'idle' ? label : saved === 'yes' ? 'Saved' : saved === 'saving' ? 'Saving…' : saved === 'failed' ? 'Not saved' : '';
  return (
    <View style={[styles.head, tight && { height: 44 }]}>
      <IconButton label="All projects" size={44} hideTitle onPress={() => void leave()}>
        <ChevronLeft size={26} color={colors.text} strokeWidth={2} />
      </IconButton>
      <Touchable onPress={() => void rename()} accessibilityLabel={`Rename ${name}`} style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={styles.name}>
          {name || 'Untitled'}
        </Text>
        <Text numberOfLines={1} style={[styles.status, (phase === 'failed' || saved === 'failed') && { color: colors.danger }]}>
          {status}
        </Text>
      </Touchable>
      <View style={{ opacity: canUndo ? 1 : 0.3 }}>
        <IconButton label="Undo" size={42} hideTitle onPress={undo}>
          <Undo2 size={21} color={colors.text} strokeWidth={1.9} />
        </IconButton>
      </View>
      <View style={{ opacity: canRedo ? 1 : 0.3, marginRight: 6 }}>
        <IconButton label="Redo" size={42} hideTitle onPress={redo}>
          <Redo2 size={21} color={colors.text} strokeWidth={1.9} />
        </IconButton>
      </View>
      <ExportButton ready={clips} />
    </View>
  );
}

/** Where the line is. While an end is dragged: how long the clip gets. */
function Time({ head, total, trimming, tight }: { head: SharedValue<number>; total: number; trimming: number | null; tight: boolean }) {
  const [t, setT] = useState(() => head.get());
  useAnimatedReaction(
    () => Math.round(head.get() * 10) / 10,
    (now, was) => {
      if (now !== was) scheduleOnRN(setT, now);
    },
  );
  return (
    <View style={[styles.time, tight && { height: 28 }]}>
      <Text style={styles.big}>{clock(trimming ?? t, 1)}</Text>
      <Text style={styles.small}>{trimming === null ? `of ${clock(total, 1)}` : 'clip length'}</Text>
    </View>
  );
}

function ClipRow({ clip, number, on, onPress }: { clip: E.Clip; number: number; on: boolean; onPress: () => void }) {
  const s = sourceOf(clip.src);
  const [from, to] = [clip.in / s.rate, clip.out / s.rate];
  const section = (s.timed?.bars?.markers ?? []).find((m) => m.name && Math.abs(m.atMs / 1000 - from) < 0.05)?.name;
  const whole = clip.in === 0 && clip.out === s.frames;
  return (
    <Touchable onPress={onPress} accessibilityState={{ selected: on }} style={styles.row}>
      {on ? <View style={styles.on} /> : null}
      <View style={[styles.number, { backgroundColor: s.color }]}>
        <Text style={styles.numberText}>{number}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={styles.rowName}>
          {clip.name ?? s.name}
        </Text>
        <Text numberOfLines={1} style={styles.rowSub}>
          {clip.speed ? `${speedText(clip.speed)} · ` : ''}
          {whole ? 'All of it' : `${section ? `${section} · ` : ''}${clock(from)} to ${clock(to)}`}
        </Text>
      </View>
      <Text style={styles.length}>{clock(E.lengthOf(clip, sourceOf), 1)}</Text>
    </Touchable>
  );
}

function Add() {
  const opening = useEditor((s) => s.opening);
  return (
    <View style={{ marginHorizontal: -8 }}>
      {opening.length ? (
        <View style={styles.add}>
          <ActivityIndicator size="small" color={colors.textDim} style={styles.addIcon} />
          <Text numberOfLines={1} style={[styles.addText, { flex: 1 }]}>
            Opening {opening[0]}
          </Text>
        </View>
      ) : null}
      <Touchable haptics onPress={openPicks} style={styles.add}>
        <View style={styles.addIcon}>
          <Plus size={18} color={colors.textDim} strokeWidth={2.2} />
        </View>
        <Text style={styles.addText}>Add a clip</Text>
      </Touchable>
    </View>
  );
}

export function Problems() {
  const problems = useEditor((s) => s.problems);
  return problems.map((p) => (
    <View key={p.id} style={styles.problem}>
      <Text style={{ flex: 1, fontSize: 14, lineHeight: 19 }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 14 }}>{p.name}</Text> {p.text}
      </Text>
      <IconButton label="Close" size={36} hideTitle onPress={() => dismissProblem(p.id)}>
        <X size={17} color={colors.textDim} strokeWidth={2} />
      </IconButton>
    </View>
  ));
}

/** The current clip's volume or fades, above the buttons. */
function Settings({ panel, clip, number, count, onClose }: { panel: 'volume' | 'fade' | 'speed'; clip: E.Clip; number: number; count: number; onClose: () => void }) {
  // Gone in the middle of a drag (the clip was deleted): that drag is over too.
  useEffect(() => () => endDrag(), []);
  const set = (p: Partial<E.Clip>) => during(E.patchClips(before(), [clip.id], p));
  const s = sourceOf(clip.src);
  const [keepPitch, setKeepPitch] = useState(false);
  const db = toDb(clip.gain);
  const length = E.lengthOf(clip, sourceOf);
  const fade = (v: number) => (v ? `${v.toFixed(1)} s` : 'Off');
  const tenth = (v: number, max: number) => Math.min(max, Math.round(v * 10) / 10);
  const [maxIn, maxOut] = [Math.min(LONGEST_FADE, length - clip.fadeOut), Math.min(LONGEST_FADE, length - clip.fadeIn)];
  return (
    <Animated.View style={[styles.panel, rise]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={styles.panelTitle}>
          {panel === 'volume' ? 'Volume' : panel === 'fade' ? 'Fade' : 'Speed'}
          {count > 1 ? <Text style={[styles.panelTitle, { color: colors.textDim }]}> of clip {number}</Text> : null}
        </Text>
        <IconButton label="Close" size={36} hideTitle onPress={onClose}>
          <X size={18} color={colors.textDim} strokeWidth={2} />
        </IconButton>
      </View>
      {panel === 'volume' ? (
        <Slider
          label="Level"
          value={db}
          text={clip.gain === 0 ? 'Silent' : `${db > 0 ? '+' : db < -0.05 ? '−' : ''}${Math.abs(db).toFixed(1)} dB`}
          min={DB_MIN}
          max={DB_MAX}
          rest={0}
          onChange={(v) => set({ gain: toGain(v) })}
          onDone={() => endDrag()}
        />
      ) : panel === 'speed' ? (
        <SpeedControls
          inPanel
          speed={E.speedOf(clip)}
          keepPitch={clip.speed ? !!clip.keepPitch : keepPitch}
          bpm={s.timed?.bars?.bpm ?? s.timed?.bpm}
          onChange={(to, keep) => {
            setKeepPitch(keep);
            during(E.setSpeed(before(), [clip.id], to, keep, sourceOf));
          }}
          onDone={() => endDrag()}
        />
      ) : (
        <>
          <Slider label="Fade in" value={clip.fadeIn} text={fade(clip.fadeIn)} min={0} max={maxIn} rest={0} onChange={(v) => set({ fadeIn: tenth(v, maxIn) })} onDone={() => endDrag()} />
          <Slider label="Fade out" value={clip.fadeOut} text={fade(clip.fadeOut)} min={0} max={maxOut} rest={0} onChange={(v) => set({ fadeOut: tenth(v, maxOut) })} onDone={() => endDrag()} />
        </>
      )}
    </Animated.View>
  );
}
const rise = {
  animationName: { from: { opacity: 0, transform: [{ translateY: 14 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } },
  animationDuration: '180ms',
  animationTimingFunction: 'ease-out',
} as const;

const ic = { size: 22, color: colors.text, strokeWidth: 1.8 };
const FadeIcon = () => (
  <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
    <Path d="M3 19 14 6h7" stroke={colors.text} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M3 19 14 6h7v13z" fill={colors.text} fillOpacity={0.22} />
  </Svg>
);

function Tool({ label, icon, on, tight, disabled, onPress }: { label: string; icon: ReactNode; on?: boolean; tight: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Touchable haptics disabled={disabled} onPress={onPress} accessibilityLabel={label} accessibilityState={{ expanded: on }} style={[styles.tool, tight && { height: 40 }, on && { backgroundColor: colors.surfaceHigh }]}>
      {icon}
      {tight ? null : (
        <Text numberOfLines={1} style={styles.toolText}>
          {label}
        </Text>
      )}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  head: { height: 54, flexDirection: 'row', alignItems: 'center', paddingLeft: 4, paddingRight: 12 },
  name: { fontFamily: fonts.semibold, fontSize: 16, letterSpacing: -0.3, color: colors.text },
  status: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 15, color: colors.textDim },
  time: { height: 44, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 6 },
  big: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: -0.6, color: colors.text, fontVariant: ['tabular-nums'] },
  small: { fontFamily: fonts.medium, fontSize: 14, color: colors.textDim, fontVariant: ['tabular-nums'] },
  nothing: { height: 164, alignItems: 'center', justifyContent: 'center' },
  layers: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, paddingHorizontal: 16, paddingBottom: 6 },
  layer: { height: 34, paddingHorizontal: 13, borderRadius: 17, justifyContent: 'center' },
  layerText: { fontFamily: fonts.semibold, fontSize: 13.5, color: colors.textDim },
  transport: { height: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
  dot: { position: 'absolute', bottom: 6, width: 4, height: 4, borderRadius: 2, backgroundColor: colors.on },
  play: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  list: { flex: 1, minHeight: 0, width: '100%', maxWidth: 640, alignSelf: 'center', marginTop: 8 },
  row: { flex: 1, height: ROW_H - 4, borderRadius: 12, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, minWidth: 0 },
  /** Under the handle too, which is beside this. */
  on: { position: 'absolute', left: 0, right: -56, top: 0, bottom: 0, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.surfaceHigh },
  number: { minWidth: 26, height: 26, paddingHorizontal: 5, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  numberText: { fontFamily: fonts.bold, fontSize: 13, color: colors.accentText },
  rowName: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: colors.text },
  rowSub: { fontFamily: fonts.regular, fontSize: 12.5, color: colors.textDim, fontVariant: ['tabular-nums'] },
  length: { fontFamily: fonts.medium, fontSize: 14, color: colors.textDim, fontVariant: ['tabular-nums'] },
  add: { height: ROW_H - 4, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18 },
  addIcon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  addText: { fontFamily: fonts.medium, fontSize: 15, color: colors.textDim },
  problem: { flexDirection: 'row', alignItems: 'center', gap: 6, marginHorizontal: 12, marginBottom: 8, paddingLeft: 14, paddingRight: 4, paddingVertical: 8, borderRadius: 14, backgroundColor: 'rgba(240,122,110,0.14)' },
  panel: { marginHorizontal: 8, paddingLeft: 14, paddingRight: 10, paddingTop: 4, paddingBottom: 6, borderRadius: 18, borderCurve: 'continuous', backgroundColor: colors.surface, marginBottom: 4 },
  panelTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: colors.text },
  tools: { flexDirection: 'row', gap: 2, paddingHorizontal: 8, paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  tool: { flex: 1, height: 54, borderRadius: 14, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', gap: 4 },
  toolText: { fontFamily: fonts.medium, fontSize: 11.5, color: colors.text },
});

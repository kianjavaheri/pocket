import { barAt, barStart, barText, gridOf, snapLoop } from '@shared/bars';
import type { Track, TrackVersion } from '@shared/types';
import { findSound } from '@shared/wav';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BarRuler } from '@/components/BarRuler';
import { addSongs } from '@/components/localSongs';
import { Button, Text } from '@/components/primitives';
import { Chip, PlayButton, SnapSwitch } from '@/components/tools/controls';
import { SongToEdit } from '@/components/tools/SongToEdit';
import { ToolPage } from '@/components/tools/ToolPage';
import { exactTime, useBusy, useOpenFile, usePreview } from '@/components/tools/useEditor';
import { Waveform } from '@/components/Waveform';
import { makePieces, trimmedName } from '@/lib/makePieces';
import { MIN_PIECE } from '@/lib/pieces';
import { saveMade } from '@/lib/saveFile';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { useUploads } from '@/stores/uploads';
import { colors, fonts } from '@/theme';

export default function TrimScreen() {
  return (
    <ToolPage title="Trim" about="Drag the two handles to what you want to keep.">
      <SongToEdit>{(track, version, duration) => <Trim track={track} version={version} duration={duration} />}</SongToEdit>
    </ToolPage>
  );
}

type Region = { start: number; end: number };

function Trim({ track, version, duration }: { track: Track; version: TrackVersion; duration: number }) {
  const grid = gridOf(version);
  const [snap, setSnap] = useState(!!grid);
  // A loop that's on is a good first guess.
  const [region, setRegion] = useState<Region>(() => {
    const { loop, queue, index } = usePlayer.getState();
    return loop?.trackId === track.id && queue[index]?.version.id === version.id ? { start: loop.start, end: Math.min(loop.end, duration) } : { start: 0, end: duration };
  });
  const preview = usePreview(track, version);
  const open = useOpenFile(track, version);
  const { busy, run } = useBusy();
  const { start, end } = region;
  const uncut = start < 0.001 && end > duration - 0.001;

  const change = (r: Region, dragging = false) => {
    const a = Math.max(0, Math.min(r.start, duration - MIN_PIECE));
    const next = { start: a, end: Math.min(duration, Math.max(r.end, a + MIN_PIECE)) };
    setRegion(next);
    preview.setRegion(next, dragging);
  };
  const drag = (a: number, b: number, final: boolean) => {
    const r = { start: a * duration, end: b * duration };
    const moved = Math.abs(r.start - start) > Math.abs(r.end - end) ? 'start' : 'end';
    if (snap && grid) {
      const s = snapLoop(grid, r, duration, moved);
      // The very start and end stay reachable, wherever the bars are.
      const other = moved === 'start' ? { end } : { start };
      if (moved === 'start' ? r.start < s.start / 2 || a < 0.004 : b > 0.996) return change({ ...r, ...(moved === 'start' ? { start: 0 } : { end: duration }), ...other }, !final);
      return change({ ...s, ...other }, !final);
    }
    change(r, !final);
  };
  const step = (edge: 'start' | 'end', by: number) => change({ ...region, [edge]: region[edge] + by });

  /** To the next bar line, or the one before. */
  const toBar = (edge: 'start' | 'end', by: 1 | -1) => {
    if (!grid) return;
    const bar = barAt(grid, region[edge]);
    const onLine = Math.abs(barStart(grid, bar) - region[edge]) < 0.031;
    change({ ...region, [edge]: barStart(grid, by > 0 ? bar + 1 : onLine ? bar - 1 : bar) });
  };

  const cutSilence = () =>
    run('silence', async () => {
      const sound = await findSound(await open());
      if (!sound) return ui.toast('This version is silent all the way through.');
      const next = { start: sound.start, end: Math.min(sound.end, duration) };
      if (next.start < 0.02 && next.end > duration - 0.02) return ui.toast('No silence at the start or end.');
      setSnap(false);
      change(next);
    });

  const save = (how: 'version' | 'song' | 'file') =>
    run(how, async () => {
      const [made] = await makePieces(await open(), version, [{ name: how === 'version' ? trimmedName(version.filename) : `${track.title} trimmed`, ...region }]);
      if (!made) return;
      if (how === 'file') return void ((await saveMade([made])) && ui.toast('Saved'));
      if (how === 'song') return addSongs([{ ...made, newSong: `${track.title} trimmed` }], () => ui.toast(`Adding “${track.title} trimmed”`));
      useUploads.getState().enqueue([made], { trackId: track.id });
      ui.toast(`Saving as a new version of “${track.title}”`);
    });

  return (
    <View style={{ gap: 18 }}>
      <View style={{ paddingTop: 6 }}>
        <Waveform
          height={96}
          peaks={version.peaks}
          progress={preview.position / duration}
          onSeek={(f) => preview.seek(f * duration)}
          bars={{ grid, sections: (version.bars?.markers ?? []).map((m) => m.atMs / 1000), duration }}
          loop={{ start: start / duration, end: end / duration }}
          onLoopChange={drag}
        />
        <BarRuler grid={grid} sections={version.bars?.markers ?? []} duration={duration} onSeek={(f) => preview.seek(f * duration)} />
      </View>

      <View style={styles.row}>
        <PlayButton label="Play what you keep" playing={preview.playing} buffering={preview.buffering} onPress={() => (preview.playing || preview.buffering ? preview.toggle() : preview.playFrom(start, region))} />
        <Chip label="Hear the start" onPress={() => preview.playFrom(start, region)} />
        <Chip label="Hear the end" onPress={() => preview.playFrom(Math.max(start, end - 3), region)} />
        <View style={{ flex: 1 }} />
        {grid ? <SnapSwitch on={snap} onChange={setSnap} /> : null}
      </View>

      <View style={styles.edges}>
        {(['start', 'end'] as const).map((edge) => (
          <View key={edge} style={styles.edge}>
            <Text variant="caption">{edge === 'start' ? 'Starts at' : 'Ends at'}</Text>
            <Text style={styles.time}>{exactTime(region[edge])}</Text>
            <View style={styles.steps}>
              {[-1, -0.01, 0.01, 1].map((by) => (
                <Chip key={by} label={`${by > 0 ? '+' : '−'}${Math.abs(by) === 1 ? '1 s' : '10 ms'}`} onPress={() => step(edge, by)} />
              ))}
              {grid ? <Chip label="− bar" onPress={() => toBar(edge, -1)} /> : null}
              {grid ? <Chip label="+ bar" onPress={() => toBar(edge, 1)} /> : null}
              <Chip label="To the playhead" onPress={() => change({ ...region, [edge]: preview.position })} />
            </View>
          </View>
        ))}
      </View>

      <View style={styles.row}>
        <Button title="Find the silence" size="sm" variant="secondary" loading={busy === 'silence'} disabled={!!busy} onPress={() => void cutSilence()} />
        <Button title="Start over" size="sm" variant="ghost" disabled={uncut} onPress={() => change({ start: 0, end: duration })} />
      </View>

      <View style={styles.save}>
        <Text variant="caption" style={{ lineHeight: 19 }}>
          {uncut
            ? 'Nothing is cut yet.'
            : `Keeps ${exactTime(end - start)}${grid ? ` (${barText(grid, start, end)})` : ''}. Saved as a WAV${/\.wave?$/i.test(version.filename) ? ' at the same quality' : ''}. v${version.versionNumber} stays as it is.`}
        </Text>
        <View style={styles.row}>
          <Button title="Save as a new version" size="sm" loading={busy === 'version'} disabled={uncut || !!busy} onPress={() => void save('version')} />
          <Button title="Save as a new song" size="sm" variant="secondary" loading={busy === 'song'} disabled={uncut || !!busy} onPress={() => void save('song')} />
          <Button title="Save the file" size="sm" variant="secondary" loading={busy === 'file'} disabled={uncut || !!busy} onPress={() => void save('file')} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  edges: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  edge: { flexGrow: 1, flexBasis: 300, gap: 6, padding: 14, borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.surface },
  time: { fontFamily: fonts.semibold, fontSize: 20, fontVariant: ['tabular-nums'] },
  steps: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  save: { gap: 12, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});

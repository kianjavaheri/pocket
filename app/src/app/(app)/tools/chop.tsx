import { barAt, barStart, barText, gridOf } from '@shared/bars';
import type { Track, TrackVersion } from '@shared/types';
import { Check, FoldVertical, Pause, Pencil, Play } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BarRuler } from '@/components/BarRuler';
import { addSongs } from '@/components/localSongs';
import { Button, IconButton, Text, Touchable } from '@/components/primitives';
import { Chip, PlayButton, SnapSwitch } from '@/components/tools/controls';
import { SongToEdit } from '@/components/tools/SongToEdit';
import { ToolPage } from '@/components/tools/ToolPage';
import { exactTime, useBusy, useOpenFile, usePreview } from '@/components/tools/useEditor';
import { Waveform } from '@/components/Waveform';
import { makePieces } from '@/lib/makePieces';
import { joinBefore, type Piece, pieceNames, splitAt, wholeSong } from '@/lib/pieces';
import { canSaveMany, saveMade } from '@/lib/saveFile';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';

export default function ChopScreen() {
  return (
    <ToolPage title="Chop" about="Play or tap to where you want a cut, then cut. Pick which pieces to keep.">
      <SongToEdit>{(track, version, duration) => <Chop track={track} version={version} duration={duration} />}</SongToEdit>
    </ToolPage>
  );
}

function Chop({ track, version, duration }: { track: Track; version: TrackVersion; duration: number }) {
  const grid = gridOf(version);
  const sections = version.bars?.markers ?? [];
  const [snap, setSnap] = useState(!!grid);
  const [pieces, setPieces] = useState<Piece[]>(() => wholeSong(duration));
  /** The piece going round in the player. */
  const [heard, setHeard] = useState<number | null>(null);
  const preview = usePreview(track, version);
  const open = useOpenFile(track, version);
  const { busy, run } = useBusy();
  const names = pieceNames(pieces, track.title, sections);
  const keep = pieces.map((p, i) => ({ ...p, name: names[i]! })).filter((p) => !p.skip);

  const stopRegion = () => {
    setHeard(null);
    preview.setRegion(null);
  };
  const cutAt = (times: number[]) => {
    const next = splitAt(pieces, times);
    if (next.length === pieces.length) return ui.toast('There’s already a cut there, or it’s too close to the edge.');
    stopRegion();
    setPieces(next);
  };
  const cutHere = () => {
    const t = preview.position;
    if (!snap || !grid) return cutAt([t]);
    const bar = barAt(grid, t);
    const [a, b] = [barStart(grid, bar), barStart(grid, bar + 1)];
    cutAt([t - a <= b - t ? a : b]);
  };
  const everyBars = () => {
    if (!grid) return;
    ui.actions({
      title: 'Cut every…',
      actions: [1, 2, 4, 8, 16, 32].map((n) => ({
        label: n === 1 ? 'Bar' : `${n} bars`,
        onPress: () => {
          const times: number[] = [];
          for (let bar = 1; barStart(grid, bar) < duration; bar += n) times.push(barStart(grid, bar));
          cutAt(times);
        },
      })),
    });
  };
  const patch = (id: number, p: Partial<Piece>) => setPieces((all) => all.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const rename = async (p: Piece, name: string) => {
    const next = await ui.prompt({ title: 'Name this piece', initial: name, confirmLabel: 'Save' });
    if (next) patch(p.id, { name: next.slice(0, 200) });
  };
  const hear = (p: Piece) => {
    if (heard === p.id && preview.playing) return preview.toggle();
    setHeard(p.id);
    preview.playFrom(p.start, { start: p.start, end: p.end });
  };

  const save = (how: 'songs' | 'files') =>
    run(how, async () => {
      const made = await makePieces(await open(), version, keep);
      if (how === 'files') {
        const n = await saveMade(made);
        if (n) ui.toast(n === 1 ? 'Saved' : `Saved ${n} files`);
        return;
      }
      addSongs(
        made.map((m, i) => ({ ...m, newSong: keep[i]!.name, quiet: true })),
        () => ui.toast(made.length === 1 ? `Adding “${keep[0]!.name}”` : `Adding ${made.length} songs`),
      );
    });

  const n = keep.length;
  const chopped = pieces.length > 1;
  return (
    <View style={{ gap: 18 }}>
      <View style={{ paddingTop: 6 }}>
        <View>
          <Waveform
            height={96}
            peaks={version.peaks}
            progress={preview.position / duration}
            onSeek={(f) => {
              // Tapping elsewhere means listening there, not going round the piece.
              const t = f * duration;
              const p = pieces.find((x) => x.id === heard);
              if (p && (t < p.start || t >= p.end)) stopRegion();
              preview.seek(t);
            }}
            bars={{ grid, sections: sections.map((m) => m.atMs / 1000), duration }}
          />
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {pieces.map((p, i) => (
              <View key={p.id} style={[styles.piece, { left: `${(p.start / duration) * 100}%`, width: `${((p.end - p.start) / duration) * 100}%` }, p.skip ? styles.skipped : p.id === heard ? styles.heard : null]}>
                {i ? <View style={styles.cut} /> : null}
              </View>
            ))}
          </View>
        </View>
        <BarRuler grid={grid} sections={sections} duration={duration} onSeek={(f) => preview.seek(f * duration)} />
      </View>

      <View style={styles.row}>
        <PlayButton playing={preview.playing} buffering={preview.buffering} onPress={preview.toggle} />
        <Text style={styles.time}>
          {exactTime(preview.position)}
          {grid ? <Text variant="caption">{`  bar ${barAt(grid, preview.position)}`}</Text> : null}
        </Text>
        <Button title="Cut here" size="sm" onPress={cutHere} />
        {sections.length ? <Chip label="At every section" onPress={() => cutAt(sections.map((m) => m.atMs / 1000))} /> : null}
        {grid ? <Chip label="Every few bars…" onPress={everyBars} /> : null}
        <View style={{ flex: 1 }} />
        {grid ? <SnapSwitch on={snap} onChange={setSnap} /> : null}
      </View>

      {chopped ? (
        <View style={styles.list}>
          {pieces.map((p, i) => (
            <View key={p.id} style={[styles.line, i > 0 && styles.divider, p.skip && { opacity: 0.45 }]}>
              <Touchable onPress={() => patch(p.id, { skip: !p.skip })} accessibilityRole="checkbox" accessibilityState={{ checked: !p.skip }} accessibilityLabel={`Keep ${names[i]}`} hitSlop={8} style={[styles.box, !p.skip && styles.boxOn]}>
                {p.skip ? null : <Check size={12} color={colors.accentText} strokeWidth={3} />}
              </Touchable>
              <IconButton label={`Play ${names[i]}`} size={30} onPress={() => hear(p)}>
                {heard === p.id && preview.playing ? <Pause size={14} color={colors.text} fill={colors.text} /> : <Play size={14} color={colors.text} fill={colors.text} />}
              </IconButton>
              <View style={{ flex: 1, gap: 1 }}>
                <Text numberOfLines={1}>{names[i]}</Text>
                <Text variant="caption" style={{ fontSize: 12.5, fontVariant: ['tabular-nums'] }}>
                  {exactTime(p.start)} – {exactTime(p.end)}
                  {grid ? ` · ${barText(grid, p.start, p.end)}` : ''}
                </Text>
              </View>
              <IconButton label="Rename" size={30} onPress={() => void rename(p, names[i]!)}>
                <Pencil size={14} color={colors.textDim} strokeWidth={1.8} />
              </IconButton>
              {i ? (
                <IconButton
                  label="Join with the one above"
                  size={30}
                  onPress={() => {
                    stopRegion();
                    setPieces(joinBefore(pieces, p.id));
                  }}>
                  <FoldVertical size={14} color={colors.textDim} strokeWidth={1.8} />
                </IconButton>
              ) : (
                <View style={{ width: 30 }} />
              )}
            </View>
          ))}
        </View>
      ) : (
        <Text variant="caption">No cuts yet.</Text>
      )}

      {chopped ? (
        <View style={styles.row}>
          <Button title={n === 1 ? 'Save 1 song' : `Save ${n} songs`} size="sm" loading={busy === 'songs'} disabled={!n || !!busy} onPress={() => void save('songs')} />
          {canSaveMany || n === 1 ? <Button title={n === 1 ? 'Save the file' : `Save ${n} files`} size="sm" variant="secondary" loading={busy === 'files'} disabled={!n || !!busy} onPress={() => void save('files')} /> : null}
          <Button
            title="Start over"
            size="sm"
            variant="ghost"
            disabled={!!busy}
            onPress={() => {
              stopRegion();
              setPieces(wholeSong(duration));
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  time: { fontFamily: fonts.semibold, fontSize: 15, fontVariant: ['tabular-nums'], minWidth: 120 },
  piece: { position: 'absolute', top: -4, bottom: -4 },
  skipped: { backgroundColor: 'rgba(13,13,15,0.65)' },
  heard: { backgroundColor: 'rgba(242,239,230,0.08)' },
  cut: { position: 'absolute', left: -1, top: 0, bottom: 0, width: 2, backgroundColor: '#F2B880' },
  list: { borderRadius: 14, borderCurve: 'continuous', backgroundColor: colors.surface, paddingHorizontal: 14 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  box: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: colors.textFaint, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
});

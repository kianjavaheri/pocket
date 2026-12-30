// The touch editor's Export button and the sheet it opens. The button shows how far it is, and says when it's done.
import { Check, RotateCw, Upload } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { Button, Divider, Field, haptic, Text, Touchable } from '@/components/primitives';
import { SwitchRow } from '@/components/settingsRows';
import { openTrack } from '@/components/stems';
import { isLocalId } from '@/lib/localLibrary';
import { thisDevice, useUploadTo } from '@/lib/uploadTo';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { cancelExport, type ExportTo, lastKind, lastTo, reset, retryExport, startExport, useExporting } from '../exporting';
import { factsOf, kindsFor } from '../kinds';
import { shapeOf, songsUsed } from '../save';
import { projectName, useEditor } from '../store';

const web = Platform.OS === 'web';

/** `ready`: there's something to export. Without it, it's only there while an export is going on. */
export function ExportButton({ ready }: { ready: boolean }) {
  const { phase, label, progress, error, track } = useExporting();
  if (phase === 'idle') {
    return ready ? (
      <Touchable haptics onPress={openExport} style={[styles.pill, { backgroundColor: colors.accent }]}>
        <Text style={[styles.pillText, { color: colors.accentText }]}>Export</Text>
      </Touchable>
    ) : null;
  }
  const busy = phase === 'making' || phase === 'sending';
  const press = () => {
    if (phase === 'done') {
      reset();
      if (track) openTrack(track);
    } else if (phase === 'failed') {
      ui.actions({
        title: label,
        subtitle: error,
        actions: [
          { label: 'Try again', icon: <RotateCw size={20} color={colors.text} strokeWidth={1.6} />, onPress: retryExport },
          { label: 'Leave it', onPress: cancelExport },
        ],
      });
    } else if (phase === 'sending') ui.actions({ title: label, actions: [{ label: 'Cancel', destructive: true, onPress: cancelExport }] });
  };
  return (
    <Touchable haptics onPress={press} accessibilityLabel={`${label} ${busy ? `${Math.round(progress * 100)}%` : ''}`} style={[styles.pill, { backgroundColor: phase === 'done' ? colors.accent : colors.surfaceHigh }]}>
      {busy ? <View style={[styles.fill, { width: `${progress * 100}%` }]} /> : null}
      {phase === 'done' ? (
        <View>
          <Check size={16} color={colors.accentText} strokeWidth={2.8} />
        </View>
      ) : phase === 'failed' ? <RotateCw size={14} color={colors.danger} strokeWidth={2.4} /> : null}
      <Text style={[styles.pillText, phase === 'done' && { color: colors.accentText }, phase === 'failed' && { color: colors.danger }, busy && styles.percent]}>
        {phase === 'done' ? (track ? 'Open' : 'Done') : phase === 'failed' ? 'Failed' : `${Math.round(progress * 100)}%`}
      </Text>
    </Touchable>
  );
}

const openExport = () => ui.custom({ title: 'Export', centered: true, width: 360, render: () => <Panel /> });

function Panel() {
  const name = useEditor(projectName);
  const edit = useEditor((s) => s.edit);
  const setting = useUploadTo((s) => s.to);
  const songs = songsUsed(edit).slice(0, 4);
  /** 'song', 'file', or the song that gets a new version. */
  const [what, setWhat] = useState<string>(lastTo === 'computer' ? 'file' : 'song');
  const [kinds, setKinds] = useState(() => ({ ...lastKind }));
  const [local, setLocal] = useState(setting === 'device');
  const shape = shapeOf(edit);
  if (!shape) return null;
  const file = what === 'file';
  const song = songs.find((t) => t.id === what);

  const to = file ? 'computer' : 'pocket';
  const choices = kindsFor(shape);
  const kind = choices.find((k) => k.id === kinds[to]) ?? choices[0]!;

  const go = () => {
    ui.dismiss();
    const e: ExportTo = file ? { to: 'computer', kind: kind.id, what: 'file' } : { to: 'pocket', kind: kind.id, what: song ? { versionOf: song.id } : 'song', local };
    void startExport(e);
  };
  const here = !file && (song ? isLocalId(song.id) : local);
  return (
    <View style={{ gap: 14, paddingBottom: web ? 0 : 6 }}>
      <View accessibilityRole="radiogroup" style={styles.card}>
        <Option label="New song in Pocket" on={!file && !song} onPress={() => setWhat('song')} />
        {songs.map((t) => (
          <View key={t.id}>
            <Divider />
            <Option label={`New version of “${t.title}”`} on={song?.id === t.id} onPress={() => setWhat(t.id)} />
          </View>
        ))}
        <Divider />
        <Option label={web ? 'File on this device' : 'Share the file'} on={file} onPress={() => setWhat('file')} />
      </View>
      {song ? null : <Field accessibilityLabel="Name" value={name} placeholder="Name" onChangeText={(t) => useEditor.setState({ name: t })} style={styles.field} />}
      {!file && !song && setting === 'ask' ? (
        <View style={styles.card}>
          <SwitchRow label={`Only on ${thisDevice}`} on={local} onChange={setLocal} />
        </View>
      ) : null}
      <View accessibilityRole="radiogroup" accessibilityLabel="Kind of file" style={styles.kinds}>
        {choices.map((k) => (
          <Touchable
            key={k.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: k === kind }}
            onPress={() => {
              haptic();
              setKinds({ ...kinds, [to]: k.id });
            }}
            style={[styles.kind, k === kind && { backgroundColor: colors.on }]}>
            <Text style={[styles.kindText, k === kind && { color: colors.accentText }]}>{k.short}</Text>
          </Touchable>
        ))}
      </View>
      <Button size="md" pill title={file ? (web ? 'Save the file' : 'Share') : 'Add to Pocket'} icon={<Upload size={16} color={colors.accentText} strokeWidth={2.4} />} onPress={go} />
      <Text variant="caption" style={{ textAlign: 'center' }}>
        {factsOf(kind.id, shape, 0)}{here ? ` · only on ${thisDevice}` : ''}
      </Text>
    </View>
  );
}

function Option({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Touchable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      onPress={() => {
        haptic();
        onPress();
      }}
      style={styles.option}>
      <Text numberOfLines={1} style={styles.optionText}>
        {label}
      </Text>
      <View style={[styles.radio, on && { borderColor: colors.on, backgroundColor: colors.on }]}>{on ? <Check size={13} color={colors.accentText} strokeWidth={3} /> : null}</View>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  kind: { height: 34, borderRadius: 17, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: web ? colors.surfaceHigh : colors.surface },
  kindText: { fontFamily: fonts.medium, fontSize: 13.5, color: colors.textDim },
  pill: { height: 34, minWidth: 68, borderRadius: 17, paddingHorizontal: 14, flexDirection: 'row', gap: 5, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  pillText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.text },
  // Readable over the bar and beside it.
  percent: { fontVariant: ['tabular-nums'], mixBlendMode: 'difference' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: colors.accent },
  card: { backgroundColor: web ? colors.surfaceHigh : colors.surface, borderRadius: 14, borderCurve: 'continuous', paddingHorizontal: 14 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  optionText: { flex: 1, fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.textFaint, alignItems: 'center', justifyContent: 'center' },
  field: { height: 46, fontSize: 16, borderRadius: 12 },
});

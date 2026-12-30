// Who's on the vocals and what was sampled: two quiet lines on a song's page. The name also shows by the title.
import { type Track, vocalistsOf } from '@shared/types';
import { Disc3, MicVocal } from 'lucide-react-native';
import { type ReactNode, useContext, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';

import { partsOf } from '@/lib/links';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom } from './desktop/dom';
import { LinkButton } from './LinkButton';
import { patchAll } from './patchAll';
import { OnColor, SHADE, Text, Touchable } from './primitives';
import { openVocalists } from './producers';

const web = Platform.OS === 'web';
const SAMPLES_MAX = 2000;
const SAMPLES_HINT = 'Where they’re from, links, cleared or not';

const saveSamples = (track: Track, text: string) => {
  const samples = text.trim() || null;
  if (samples !== (track.samples ?? null)) void patchAll([track.id], (t) => ({ optimistic: { ...t, samples }, body: { samples } }));
};

export function Credits({ track }: { track: Track }) {
  const names = vocalistsOf(track).join(', ');
  return (
    <View style={{ gap: web ? 2 : 4 }}>
      <Row icon={MicVocal} label="Vocals" hint={names ? 'Change who’s on the vocals' : 'Add the singer or rapper'} onPress={() => openVocalists(track)}>
        <Text style={[styles.value, !names && styles.empty]}>{names || 'Add a singer or rapper'}</Text>
      </Row>
      <Samples key={track.id} track={track} />
    </View>
  );
}

function Samples({ track }: { track: Track }) {
  const [editing, setEditing] = useState(false);
  const text = track.samples ?? '';
  const edit = async () => {
    if (web) return setEditing(true);
    const next = await ui.prompt({ title: 'Samples', initial: text, placeholder: SAMPLES_HINT, confirmLabel: 'Save', multiline: true, allowEmpty: true });
    if (next !== null) saveSamples(track, next);
  };
  return (
    <Row icon={Disc3} label="Samples" hint={editing ? undefined : text ? 'Click to edit' : 'Write down what you sampled'} onPress={editing ? undefined : () => void edit()}>
      {editing ? (
        <SamplesEditor
          initial={text}
          onDone={(next) => {
            setEditing(false);
            if (next !== null) saveSamples(track, next);
          }}
        />
      ) : (
        <Written text={text} />
      )}
    </Row>
  );
}

/** As it was written, with the links in it as buttons. */
function Written({ text }: { text: string }) {
  const lines = text.split('\n').map(partsOf);
  if (!lines.some((l) => l.some((p) => 'link' in p))) return <Text style={[styles.value, !text && styles.empty]}>{text || 'Add what you sampled'}</Text>;
  return (
    <View style={styles.lines}>
      {lines.map((parts, i) => (
        <View key={i} style={styles.line}>
          {parts.map((p, j) =>
            'link' in p ? (
              <LinkButton key={j} link={p.link} />
            ) : (
              <Text key={j} style={[styles.value, { flexShrink: 1 }]}>
                {p.text}
              </Text>
            ),
          )}
        </View>
      ))}
    </View>
  );
}

/** Computer: right where the text is. Clicking away or Enter saves, Shift+Enter is a new line, Escape leaves it as it was. */
function SamplesEditor({ initial, onDone }: { initial: string; onDone: (text: string | null) => void }) {
  const [text, setText] = useState(initial);
  return (
    <TextInput
      autoFocus
      multiline
      rows={1}
      value={text}
      onChangeText={setText}
      onBlur={() => onDone(text)}
      onKeyPress={(e) => {
        const key = e.nativeEvent as unknown as KeyboardEvent;
        if (key.key === 'Escape') onDone(null);
        else if (key.key === 'Enter' && !key.shiftKey && !key.isComposing) {
          key.preventDefault?.();
          onDone(text);
        }
      }}
      maxLength={SAMPLES_MAX}
      accessibilityLabel="Samples"
      placeholder={SAMPLES_HINT}
      placeholderTextColor={colors.textFaint}
      selectionColor={colors.text}
      style={[styles.value, styles.field]}
    />
  );
}

function Row({ icon: Icon, label, hint, onPress, children }: { icon: typeof Disc3; label: string; hint?: string; onPress?: () => void; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const inside = (
    <>
      <View style={styles.head}>
        <Icon size={web ? 13 : 16} color={colors.textDim} strokeWidth={1.9} />
        <Text style={styles.label}>{label}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>{children}</View>
    </>
  );
  if (!onPress) return <View style={styles.row}>{inside}</View>;
  return (
    <Touchable
      onPress={onPress}
      hint={hint}
      accessibilityLabel={hint ?? label}
      {...(web ? dom({ onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false) }) : null)}
      style={[styles.row, hover && { backgroundColor: colors.hover }]}>
      {inside}
    </Touchable>
  );
}

/** By the title on a computer, beside the producer. */
export function VocalistPill({ track, max }: { track: Track; max: number }) {
  const onColor = useContext(OnColor);
  const names = vocalistsOf(track).join(', ');
  if (!names) return null;
  return (
    <Touchable onPress={() => openVocalists(track)} hint={`Vocals: ${names}`} accessibilityLabel={`Vocals: ${names}. Change`} style={[styles.pill, { maxWidth: max, backgroundColor: onColor ? SHADE : 'rgba(255,255,255,0.08)' }]}>
      <MicVocal size={11} color={onColor ? colors.text : colors.textDim} strokeWidth={2.2} />
      <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 11, color: onColor ? colors.text : '#CBC9C2' }}>
        {names}
      </Text>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, minHeight: web ? 28 : 36, paddingVertical: web ? 5 : 7, borderRadius: 7, marginHorizontal: web ? -8 : 0, paddingHorizontal: web ? 8 : 0 },
  head: { width: web ? 78 : 92, flexDirection: 'row', alignItems: 'center', gap: web ? 7 : 8, height: web ? 18 : 22 },
  label: { fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: colors.textDim },
  value: { fontFamily: fonts.regular, fontSize: web ? 12.5 : 15, lineHeight: web ? 18 : 22, color: colors.text },
  // A button is higher than a line of text: its first one still lines up with the label.
  lines: { gap: 5, marginVertical: web ? -3 : -5 },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 7, rowGap: 5, minHeight: web ? 18 : 22 },
  empty: { color: colors.textFaint },
  field: { padding: 0, borderWidth: 0, backgroundColor: 'transparent', outlineStyle: 'none', resize: 'none', fieldSizing: 'content', overflow: 'hidden' } as object,
  pill: { flexShrink: 1, minWidth: 0, height: 20, paddingHorizontal: 9, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 4 },
});

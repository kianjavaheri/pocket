// What a version is called: its short name (on its button, instead of "v6") and its name (instead of its file's).
import { MAX_VERSION_LABEL, MAX_VERSION_NAME, type TrackVersion } from '@shared/types';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { persistVersionPatch } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors } from '@/theme';
import { Button, Field, Text } from './primitives';

const web = Platform.OS === 'web';

export function openRenameVersion(trackId: string, v: TrackVersion, onChanged: (v: TrackVersion) => void, field: 'label' | 'name' = 'name') {
  ui.custom({
    title: `Rename version ${v.versionNumber}`,
    centered: true,
    width: 380,
    render: () => <RenameVersion trackId={trackId} v={v} onChanged={onChanged} field={field} />,
  });
}

function RenameVersion({ trackId, v, onChanged, field }: { trackId: string; v: TrackVersion; onChanged: (v: TrackVersion) => void; field: 'label' | 'name' }) {
  const number = `v${v.versionNumber}`;
  const [label, setLabel] = useState(v.label ?? number);
  const [name, setName] = useState(v.name ?? v.filename);
  /** Emptied, or as it was: nothing of its own. */
  const own = (text: string, plain: string) => {
    const t = text.replace(/\s+/g, ' ').trim();
    return t && t !== plain ? t : null;
  };
  const save = async () => {
    ui.dismiss();
    const patch = { label: own(label, number), name: own(name, v.filename) };
    if (patch.label === (v.label ?? null) && patch.name === (v.name ?? null)) return;
    const next = await persistVersionPatch(trackId, v.id, patch);
    if (next) onChanged(next);
    else ui.toast('Could not save the name.');
  };
  return (
    <View style={{ gap: 14, paddingTop: 2 }}>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row' }}>
          <Text variant="caption" style={{ flex: 1 }}>
            Short name, for its button
          </Text>
          <Text variant="caption" style={{ color: colors.textFaint, fontVariant: ['tabular-nums'] }}>
            {label.length}/{MAX_VERSION_LABEL}
          </Text>
        </View>
        <Field accessibilityLabel="Short name" value={label} onChangeText={setLabel} maxLength={MAX_VERSION_LABEL} placeholder={number} autoFocus={field === 'label'} selectTextOnFocus onSubmitEditing={() => void save()} returnKeyType="done" />
      </View>
      <View style={{ gap: 6 }}>
        <Text variant="caption">Name</Text>
        <Field accessibilityLabel="Name" value={name} onChangeText={setName} maxLength={MAX_VERSION_NAME} placeholder={v.filename} autoFocus={field === 'name'} selectTextOnFocus onSubmitEditing={() => void save()} returnKeyType="done" />
        <Text variant="caption" style={{ color: colors.textFaint }}>
          Original file: {v.filename}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
        <Button size={web ? 'sm' : 'md'} title="Cancel" variant="secondary" onPress={() => ui.dismiss()} />
        <Button size={web ? 'sm' : 'md'} title="Save" onPress={() => void save()} />
      </View>
    </View>
  );
}

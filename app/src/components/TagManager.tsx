import { Plus } from 'lucide-react-native';
import { useMemo } from 'react';
import { Platform, View } from 'react-native';

import { api } from '@/lib/api';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, tints } from '@/theme';
import { openTagActions } from './actions';
import { Text, Touchable } from './primitives';
import { SheetScroll } from './SheetScroll';

const web = Platform.OS === 'web';

export function openTagManager() {
  ui.custom({ title: 'Tags', render: () => <TagManager /> });
}

export async function createTag() {
  const name = await ui.prompt({ title: 'New tag', placeholder: 'e.g. Jazz, Chill, Needs mix', confirmLabel: 'Create' });
  if (!name) return;
  const n = useLibrary.getState().tags.length;
  api.createTag(name, tints[n % tints.length]!).then(useLibrary.getState().upsertTag, (e: Error) => ui.toast(e.message));
}

function TagManager() {
  const tags = useLibrary((s) => s.tags);
  const tracks = useLibrary((s) => s.tracks);
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const t of tracks) for (const id of t.tagIds) m[id] = (m[id] ?? 0) + 1;
    return m;
  }, [tracks]);
  const row = { flexDirection: 'row', alignItems: 'center', gap: web ? 9 : 14, paddingVertical: web ? 6 : 12, paddingHorizontal: web ? 4 : 0 } as const;
  return (
    <SheetScroll max={420}>
      <Touchable haptics onPress={createTag} style={row}>
        <Plus size={web ? 15 : 20} color={colors.text} strokeWidth={1.6} />
        <Text variant={web ? 'body' : 'label'}>New tag</Text>
      </Touchable>
      {tags.map((t) => (
        <Touchable key={t.id} onPress={() => openTagActions(t.id)} style={row}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.color, margin: web ? 3.5 : 6 }} />
          <Text variant={web ? 'body' : 'label'} style={{ flex: 1 }}>
            {t.name}
          </Text>
          <Text variant="caption">{counts[t.id] ?? 0}</Text>
        </Touchable>
      ))}
      {!tags.length ? (
        <Text variant="caption" style={{ paddingVertical: 6, paddingHorizontal: web ? 4 : 0, lineHeight: 18 }}>
          Tags help you sort ideas — try “Jazz”, “Needs vocals”, or “Send to Leo”.
        </Text>
      ) : null}
    </SheetScroll>
  );
}

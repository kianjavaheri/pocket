// Closing the last tab of a group: does the group go too? Asked, until the answer is always the same.
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { create } from 'zustand';

import { kv } from '@/lib/storage';
import { ui } from '@/stores/ui';
import { colors } from '@/theme';
import { Button, Text } from '../primitives';
import { closeTab, deleteGroup, useTabs } from './tabs';

export type LastInGroup = 'ask' | 'close' | 'keep';
const KEY = 'pocket.tabs.lastInGroup';

export const useLastInGroup = create<{ then: LastInGroup }>(() => ({ then: 'ask' }));
export function setLastInGroup(then: LastInGroup) {
  useLastInGroup.setState({ then });
  void kv.set(KEY, then);
}
void kv.get<LastInGroup>(KEY).then((then) => {
  if (then === 'close' || then === 'keep') useLastInGroup.setState({ then });
});

/** Closes one tab, the way its owner does it (⌘W, its cross). */
export function closeOneTab(id: string) {
  const { tabs, groups } = useTabs.getState();
  const tab = tabs.find((t) => t.id === id);
  const group = tab?.groupId ? groups.find((g) => g.id === tab.groupId) : undefined;
  if (!group || tabs.some((t) => t.id !== id && t.groupId === group.id)) return closeTab(id);
  const close = (withGroup: boolean) => {
    closeTab(id);
    if (withGroup) deleteGroup(group.id);
  };
  const { then } = useLastInGroup.getState();
  if (then !== 'ask') return close(then === 'close');
  ui.custom({ title: 'Close the group too?', centered: true, width: 400, render: () => <Ask name={group.name} close={close} /> });
}

function Ask({ name, close }: { name: string; close: (withGroup: boolean) => void }) {
  const [always, setAlways] = useState(false);
  const answer = (withGroup: boolean) => {
    if (always) setLastInGroup(withGroup ? 'close' : 'keep');
    ui.dismiss();
    close(withGroup);
  };
  return (
    <View style={{ gap: 16 }}>
      <Text style={styles.text}>This is the last tab in {name ? `“${name}”` : 'this group'}.</Text>
      <label style={{ display: 'flex', alignItems: 'center', gap: 9, alignSelf: 'flex-start' }}>
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} style={{ ...box, background: always ? `${colors.accent} ${TICK} center / 12px no-repeat` : UNTICKED }} />
        <Text style={{ fontSize: 13, color: colors.text }}>Don’t ask again</Text>
      </label>
      <View style={styles.buttons}>
        <Button size="sm" title="Cancel" variant="ghost" onPress={() => ui.dismiss()} />
        <View style={{ flex: 1 }} />
        <Button size="sm" title="Keep group" hint="Closes only the tab" variant="secondary" onPress={() => answer(false)} />
        <Button size="sm" title="Close group" autoFocus onPress={() => answer(true)} />
      </View>
    </View>
  );
}

const UNTICKED = '#3A3A40';
const TICK = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='none' stroke='${colors.accentText}' stroke-width='1.9' stroke-linecap='round' stroke-linejoin='round'><path d='M2.6 6.3 5 8.6l4.4-5'/></svg>`)}")`;
/** (The browser's own one has a border.) */
const box = { appearance: 'none', WebkitAppearance: 'none', width: 16, height: 16, margin: 0, borderRadius: 5, flexShrink: 0 } as const;

const styles = StyleSheet.create({
  text: { fontSize: 13, lineHeight: 19, color: colors.textDim },
  buttons: { flexDirection: 'row', gap: 8 },
});

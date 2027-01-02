import { Pressable, StyleSheet, View } from 'react-native';

import { dom } from './dom';

/** On or off, with the mouse. */
export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!on)} {...dom({ role: 'switch', 'aria-checked': on, 'aria-label': label })} style={[styles.toggle, { backgroundColor: on ? '#34C759' : '#3A3A40' }]}>
      <View style={[styles.knob, { transform: [{ translateX: on ? 14 : 0 }] }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toggle: { width: 34, height: 20, borderRadius: 10, padding: 2, cursor: 'default' as 'auto', transitionProperty: 'background-color', transitionDuration: '140ms' } as object,
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#FFFFFF', transitionProperty: 'transform', transitionDuration: '140ms' } as object,
});

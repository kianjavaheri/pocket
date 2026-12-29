// The way to get the tab bar back with the mouse.
import { ChevronDown } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors, fonts } from '@/theme';
import { Text } from '../primitives';
import { dom, noSelect } from './dom';
import { tabBarKeys } from './TabBar';
import { toggleTabBar } from './tabs';

/** With the tabs away: pointing at the middle of the top edge brings out a handle to get them back. */
export function TabsHandle() {
  const [out, setOut] = useState(false);
  const point = { onMouseEnter: () => setOut(true), onMouseLeave: () => setOut(false) };
  return (
    <View pointerEvents="box-none" style={styles.top}>
      <View {...dom({ ...point, dataSet: { tabsEdge: '' } })} style={styles.reach} />
      <View
        {...dom({ ...point, onClick: toggleTabBar, role: 'button', 'aria-label': 'Show tabs', dataSet: { hint: `Show tabs (${tabBarKeys})` } })}
        style={[styles.handle, noSelect, !out && (styles.in as object)]}>
        <ChevronDown size={13} color={colors.textDim} strokeWidth={2.2} />
        <Text style={styles.label}>Show tabs</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30, alignItems: 'center' },
  reach: { position: 'absolute', top: 0, height: 10, width: '50%' },
  handle: {
    height: 22,
    paddingLeft: 9,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderBottomLeftRadius: 9,
    borderBottomRightRadius: 9,
    backgroundColor: colors.surfaceHigh,
    cursor: 'pointer',
    transitionProperty: 'transform, visibility',
    transitionDuration: '140ms',
    transitionTimingFunction: 'ease-out',
  } as object,
  // Not at once, for when the pointer goes past the edge of the window.
  in: { transform: [{ translateY: -24 }], visibility: 'hidden', transitionDelay: '450ms' } as object,
  label: { fontFamily: fonts.medium, fontSize: 11.5, color: colors.textDim },
});

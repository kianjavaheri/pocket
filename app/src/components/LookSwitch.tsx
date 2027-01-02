// A list as rows or as covers, like the view buttons of a file manager.
import { LayoutGrid, List } from 'lucide-react-native';
import { Platform, StyleSheet, View } from 'react-native';

import { colors } from '@/theme';
import { Touchable } from './primitives';

const web = Platform.OS === 'web';
const SIZE = web ? 13 : 16;

/** `back`: what it's on, when that isn't the page itself. */
export function LookSwitch({ covers, back, onChange }: { covers: boolean; back?: string; onChange: (covers: boolean) => void }) {
  return (
    <View role="radiogroup" aria-label="View" style={[styles.pill, back ? { backgroundColor: back } : null]}>
      {[false, true].map((grid) => {
        const on = covers === grid;
        const Icon = grid ? LayoutGrid : List;
        return (
          <Touchable
            key={String(grid)}
            haptics={!on}
            onPress={() => onChange(grid)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, checked: on }}
            accessibilityLabel={grid ? 'Covers' : 'List'}
            hint={grid ? 'Show as covers' : 'Show as a list'}
            hitSlop={web ? undefined : { top: 7, bottom: 7 }}
            style={[styles.item, on && styles.on]}>
            <Icon size={SIZE} color={on ? colors.text : colors.textDim} strokeWidth={2} />
          </Touchable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', flexShrink: 0, padding: 2, borderRadius: web ? 8 : 16, backgroundColor: colors.surface },
  item: { width: web ? 30 : 38, height: web ? 22 : 28, borderRadius: web ? 6 : 14, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: web ? '#36363C' : '#333338' },
});

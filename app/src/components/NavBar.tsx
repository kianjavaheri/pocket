import { SymbolView, type SFSymbol } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useCurrentTrack } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { LIVE_SIDE, NAV_H, NOW_PLAYING_H } from './bottomChrome';
import { NowPlaying } from './GlassTabBar';
import { addAudio, goToTab, TABS } from './phoneTabs';
import { haptic, Text } from './primitives';

const OFF = '#A5A39E';

/** The plain tab bar (Settings → New navigation bar): no shapes, the tab you're on lights up and its icon fills in. */
export function NavBar({ active }: { active: string }) {
  const insets = useSafeAreaInsets();
  const hasTrack = !!useCurrentTrack();
  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      {/* The list fades out under it. */}
      <View pointerEvents="none" style={[styles.fade, { top: hasTrack ? -8 : -28 }]} />
      <View pointerEvents="box-none" style={{ marginHorizontal: LIVE_SIDE, height: hasTrack ? NOW_PLAYING_H : 0, justifyContent: 'flex-end' }}>
        <NowPlaying />
      </View>
      <View accessibilityRole="tablist" style={[styles.row, { height: NAV_H + insets.bottom }]}>
        {TABS.map((t) => (
          <Item key={t.name} label={t.label} icon={t.name === active ? t.iconSelected : t.icon} on={t.name === active} onPress={() => goToTab(t.name)} />
        ))}
        <Item label="Add" icon="plus" onPress={() => void addAudio()} />
      </View>
    </View>
  );
}

/** `on` is left out for a button that isn't a page. */
function Item({ label, icon, on, onPress }: { label: string; icon: SFSymbol; on?: boolean; onPress: () => void }) {
  const color = on ? colors.text : OFF;
  return (
    <Pressable
      accessibilityRole={on === undefined ? 'button' : 'tab'}
      accessibilityState={on === undefined ? undefined : { selected: on }}
      accessibilityLabel={label}
      onPress={() => {
        if (on === false) haptic();
        onPress();
      }}
      style={({ pressed }) => [styles.item, pressed && { transform: [{ scale: 0.94 }], opacity: 0.8 }]}>
      <SymbolView name={icon} size={25} tintColor={color} weight={on ? 'bold' : 'regular'} style={{ width: 28, height: 26 }} />
      <Text numberOfLines={1} style={{ fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 11, color }}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundImage: 'linear-gradient(to bottom, rgba(10,10,11,0), rgba(10,10,11,0.9) 26%, rgb(10,10,11) 42%)' },
  row: { flexDirection: 'row', paddingHorizontal: 6 },
  item: { flex: 1, height: NAV_H, alignItems: 'center', justifyContent: 'center', gap: 5, paddingTop: 5 },
});

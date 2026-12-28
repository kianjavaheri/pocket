import { usePathname } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';
import { useEffect } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { configureSystemTabBar } from '../../../../modules/pocket-tab-bar';
import { bottomOffset, CHROME_GAP, ChromeInset, LIVE_SIDE, TAB_BAR_H } from '@/components/bottomChrome';
import { GlassTabBar, NowPlaying } from '@/components/GlassTabBar';
import { NavBar } from '@/components/NavBar';
import { addAudio, tabOf } from '@/components/phoneTabs';
import { useTabBarStyle } from '@/components/tabBarStyle';
import { useCurrentTrack } from '@/stores/player';
import { colors } from '@/theme';

export default function TabsLayout() {
  const style = useTabBarStyle((s) => s.style);
  const insets = useSafeAreaInsets();
  return <ChromeInset value={insets.bottom}>{style === 'native' ? <NativeTabBarLayout /> : <OwnTabsLayout Bar={style === 'simple' ? NavBar : GlassTabBar} />}</ChromeInset>;
}

/** One of our own bars over expo-router's headless tabs: floating Liquid Glass, or the plain one. */
function OwnTabsLayout({ Bar }: { Bar: typeof GlassTabBar }) {
  const path = usePathname();
  return (
    <Tabs>
      <TabSlot />
      {/* Registers the routes; the visible triggers live in the bar. */}
      <TabList style={{ display: 'none' }}>
        <TabTrigger name="(library)" href="/" />
        <TabTrigger name="collections" href="/collections" />
        <TabTrigger name="profile" href="/profile" />
      </TabList>
      <Bar active={tabOf(path)} />
    </Tabs>
  );
}

/**
 * The system UITabBar. "+" is a prominent tab (iOS 27: drawn on its own glass circle).
 * It's disabled so it never navigates; pressing it opens the file picker instead.
 */
function NativeTabBarLayout() {
  const hasTrack = !!useCurrentTrack();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    configureSystemTabBar();
    const id = setTimeout(configureSystemTabBar, 150);
    return () => clearTimeout(id);
  }, [hasTrack]);
  // Our own now-playing bar floats above the system bar (not NativeTabs.BottomAccessory: iOS
  // sizes that as a fixed thin capsule).
  return (
    <>
      <SystemTabs />
      {/* Always mounted (NowPlaying renders nothing without a track) so it can animate in and out. */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: LIVE_SIDE, right: LIVE_SIDE, bottom: bottomOffset(insets.bottom) + TAB_BAR_H + CHROME_GAP }}>
        <NowPlaying />
      </View>
    </>
  );
}

function SystemTabs() {
  return (
    <NativeTabs tintColor={colors.text} minimizeBehavior="never">
      <NativeTabs.Trigger name="(library)">
        <NativeTabs.Trigger.Icon sf="waveform" />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="collections">
        <NativeTabs.Trigger.Icon sf={{ default: 'square.stack', selected: 'square.stack.fill' }} />
        <NativeTabs.Trigger.Label>Collections</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Icon sf={{ default: 'person', selected: 'person.fill' }} />
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="add" prominent disabled listeners={{ tabPress: () => void addAudio() }}>
        <NativeTabs.Trigger.Icon sf="plus" />
        <NativeTabs.Trigger.Label hidden>Add</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}

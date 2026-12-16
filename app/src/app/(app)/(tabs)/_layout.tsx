import { router, usePathname } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';
import { useEffect } from 'react';

import { configureSystemTabBar } from '../../../../modules/pocket-tab-bar';
import { GlassTabBar, NowPlaying } from '@/components/GlassTabBar';
import { haptic } from '@/components/primitives';
import { useTabBarStyle } from '@/components/tabBarStyle';
import { pickAudio } from '@/lib/pick';
import { useCurrentTrack } from '@/stores/player';
import { useUploads } from '@/stores/uploads';
import { colors } from '@/theme';

export default function TabsLayout() {
  const style = useTabBarStyle((s) => s.style);
  return style === 'native' ? <NativeTabBarLayout /> : <GlassTabsLayout />;
}

/**
 * Floating Liquid Glass bar over expo-router's headless tabs: a full-width 2-tab glass pill
 * paired with a detached "+" glass circle (no gap).
 */
function GlassTabsLayout() {
  const path = usePathname();
  return (
    <Tabs>
      <TabSlot />
      {/* Registers the routes; the visible triggers live in GlassTabBar. */}
      <TabList style={{ display: 'none' }}>
        <TabTrigger name="index" href="/" />
        <TabTrigger name="profile" href="/profile" />
      </TabList>
      <GlassTabBar active={path === '/profile' ? 'profile' : 'index'} />
    </Tabs>
  );
}

async function addAudio() {
  haptic();
  const sources = await pickAudio(true);
  if (sources.length) {
    useUploads.getState().enqueue(sources);
    router.navigate('/');
  }
}

/**
 * The system UITabBar. "+" is a prominent tab (iOS 27: drawn on its own glass circle).
 * It's disabled so it never navigates; pressing it opens the file picker instead.
 */
function NativeTabBarLayout() {
  const hasTrack = !!useCurrentTrack();
  useEffect(() => {
    configureSystemTabBar();
    const id = setTimeout(configureSystemTabBar, 150);
    return () => clearTimeout(id);
  }, [hasTrack]);
  return (
    <NativeTabs tintColor={colors.text} minimizeBehavior="never">
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon sf="waveform" />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Icon sf={{ default: 'person', selected: 'person.fill' }} />
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="add" prominent disabled listeners={{ tabPress: () => void addAudio() }}>
        <NativeTabs.Trigger.Icon sf="plus" />
        <NativeTabs.Trigger.Label hidden>Add</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      {hasTrack ? (
        <NativeTabs.BottomAccessory>
          <NowPlaying bare />
        </NativeTabs.BottomAccessory>
      ) : null}
    </NativeTabs>
  );
}

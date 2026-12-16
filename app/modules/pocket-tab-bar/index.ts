import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';

export interface NativeTabItem {
  label: string;
  icon: string;
  iconSelected: string;
}

export interface PocketTabBarProps extends ViewProps {
  tabs: NativeTabItem[];
  selectedIndex: number;
  onSelectTab?: (event: { nativeEvent: { index: number } }) => void;
  onPressAdd?: () => void;
}

type NativeModule = { configureSystemTabBar?: () => void };

// Optional so a JS bundle newer than the installed iOS native build falls back cleanly until rebuilt.
const nativeModule = Platform.OS === 'ios' ? requireOptionalNativeModule<NativeModule>('PocketTabBar') : null;

export const NativePocketTabBar: ComponentType<PocketTabBarProps> | null = nativeModule
  ? requireNativeViewManager<PocketTabBarProps>('PocketTabBar', 'PocketTabBarView')
  : null;

export function configureSystemTabBar() {
  nativeModule?.configureSystemTabBar?.();
}

// The scrolling part of a dialog. On the phone it reaches the sheet's edges, so the scroll bar runs
// down the margin instead of over the content, and it shrinks to stay on screen above the keyboard.
import { type ReactNode, type Ref, useEffect, useState } from 'react';
import { Keyboard, Platform, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const web = Platform.OS === 'web';
/** Sheet.tsx's side padding. */
const GUTTER = 20;
/** Grabber, title and the space under them. */
const SHEET_HEADER = 62;

export function SheetScroll({
  max,
  reserve = 0,
  ref,
  children,
}: {
  /** Tallest it gets, screen permitting. */
  max: number;
  /** Height of whatever else is in the sheet with it (search field, buttons). */
  reserve?: number;
  ref?: Ref<React.ComponentRef<typeof ScrollView>>;
  children: ReactNode;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [keyboard, setKeyboard] = useState(0);
  useEffect(() => {
    if (web) return;
    const show = Keyboard.addListener('keyboardWillShow', (e) => setKeyboard(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  if (web) {
    return (
      <ScrollView ref={ref} style={{ maxHeight: max }} keyboardShouldPersistTaps="handled">
        {children}
      </ScrollView>
    );
  }
  // Same bottom gap Sheet.tsx leaves: 12 above the keyboard, or the home indicator's space.
  const below = keyboard ? keyboard + 12 : Math.max(insets.bottom, 16) + 8;
  const room = height - insets.top - 12 - SHEET_HEADER - reserve - below;
  return (
    <ScrollView
      ref={ref}
      style={{ maxHeight: Math.max(140, Math.min(max, room)), marginHorizontal: -GUTTER }}
      contentContainerStyle={{ paddingHorizontal: GUTTER }}
      keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

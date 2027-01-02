// Changing a cover by clicking it: a song's, or a collection's.
import { ImageIcon, Pencil, Trash2 } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';
import { create } from 'zustand';

import { ApiError } from '@/lib/api';
import { isPhoneBrowser } from '@/lib/device';
import { type PickedImage, pickImage } from '@/lib/pick';
import { ui } from '@/stores/ui';
import { colors } from '@/theme';
import { Touchable } from './primitives';

/** There's a mouse, and room: a click goes straight to choosing a picture. */
const pointer = Platform.OS === 'web' && !isPhoneBrowser;

/** What its cover is being changed of (a song's or a collection's id). */
export const useCoverBusy = create<{ id: string | null }>(() => ({ id: null }));

/** Ask for a picture (`remove`: don't) and hand it to `save`. */
export async function pickCover(id: string, save: (img: PickedImage | null) => Promise<void>, remove = false) {
  try {
    const img = remove ? null : await pickImage();
    if (!img && !remove) return;
    useCoverBusy.setState({ id });
    await save(img);
  } catch (e) {
    ui.toast(e instanceof ApiError ? e.message : 'Something went wrong.');
  } finally {
    useCoverBusy.setState({ id: null });
  }
}

/** What can be done with it. Without a cover it goes straight to choosing one. */
export function coverMenu(has: boolean, change: (remove?: boolean) => void) {
  if (!has) return change();
  ui.actions({
    title: 'Cover',
    actions: [
      { label: 'Choose another picture…', icon: <ImageIcon size={20} color={colors.text} strokeWidth={1.6} />, onPress: () => change() },
      { label: 'Remove cover', icon: <Trash2 size={20} color={colors.danger} strokeWidth={1.6} />, destructive: true, separatorBefore: true, onPress: () => change(true) },
    ],
  });
}

/** A cover to click: that changes the picture, a right-click (on a phone a tap) also has the way to remove it. */
export function EditableCover({ id, has, change, size, radius, children }: { id: string; has: boolean; change: (remove?: boolean) => void; size: number; radius: number; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const busy = useCoverBusy((s) => s.id === id);
  const small = size < 100;
  return (
    <Touchable
      onPress={() => (pointer ? change() : coverMenu(has, change))}
      haptics={!pointer}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      accessibilityLabel={has ? 'Change the cover' : 'Add a cover'}
      {...(Platform.OS === 'web'
        ? ({
            onContextMenu: (e: MouseEvent) => {
              e.preventDefault();
              coverMenu(has, change);
            },
          } as object)
        : null)}>
      {children}
      {pointer ? null : (
        <View pointerEvents="none" style={[styles.pencil, small && styles.smallPencil]}>
          <Pencil size={small ? 10 : 15} color="#fff" strokeWidth={2} />
        </View>
      )}
      {busy || (hover && pointer) ? (
        <View pointerEvents="none" style={[styles.over, { borderRadius: radius }]}>
          {busy ? <ActivityIndicator size={small ? 'small' : undefined} color={colors.text} /> : <ImageIcon size={small ? 20 : 26} color="#fff" strokeWidth={1.7} />}
        </View>
      ) : null}
    </Touchable>
  );
}

const styles = StyleSheet.create({
  over: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
  pencil: { position: 'absolute', top: 10, right: 10, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  smallPencil: { top: 3, right: 3, width: 20, height: 20, borderRadius: 10 },
});

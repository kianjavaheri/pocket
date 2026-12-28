import { StyleSheet, View } from 'react-native';

import { useCurrentTrack } from '@/stores/player';
import { colors } from '@/theme';
import { LiveBar } from '../LiveBar';
import { useLiveBar } from '../TrackSheet';
import { dom } from './dom';

/** The live bar in a phone's browser. A tap or a swipe up opens the rest (Listen.tsx). */
export function PhoneBar() {
  const track = useCurrentTrack();
  const { open, onPointerDown } = useLiveBar(track?.id);
  if (!track) return null;
  return (
    <View {...dom({ onPointerDown })} style={styles.room}>
      <LiveBar onOpen={open} />
    </View>
  );
}

const styles = StyleSheet.create({
  room: { padding: 8, paddingTop: 4, backgroundColor: colors.bg, touchAction: 'none', userSelect: 'none' } as object,
});

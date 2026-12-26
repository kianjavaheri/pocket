// What the Tools pages and the ways in to them share. Kept light: the sidebar loads this.
import { Film, Scissors, SquareSplitHorizontal } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { fonts } from '@/theme';
import { Text } from '../primitives';

export const TOOLS = [
  { path: '/tools/video', title: 'Audio from video', about: 'Take just the sound out of a screen recording, a phone clip or any other video.', icon: Film },
  { path: '/tools/trim', title: 'Trim', about: 'Cut silence or extra off the start and end of a song. The original stays.', icon: Scissors },
  { path: '/tools/chop', title: 'Chop', about: 'Split a song into pieces, and save each one as a song or a file.', icon: SquareSplitHorizontal },
] as const;

export const BetaTag = () => (
  <View style={styles.beta}>
    <Text style={styles.betaText}>BETA</Text>
  </View>
);

const styles = StyleSheet.create({
  beta: { paddingHorizontal: 5, height: 16, borderRadius: 4, justifyContent: 'center', backgroundColor: 'rgba(242,184,128,0.15)' },
  betaText: { fontFamily: fonts.semibold, fontSize: 9.5, lineHeight: 12, letterSpacing: 0.5, color: '#F2B880' },
});

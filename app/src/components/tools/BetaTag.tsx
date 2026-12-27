import { StyleSheet, View } from 'react-native';

import { fonts } from '@/theme';
import { Text } from '../primitives';

export const BetaTag = () => (
  <View style={styles.beta}>
    <Text style={styles.betaText}>BETA</Text>
  </View>
);

const styles = StyleSheet.create({
  beta: { paddingHorizontal: 5, height: 16, borderRadius: 4, justifyContent: 'center', backgroundColor: 'rgba(242,184,128,0.15)' },
  betaText: { fontFamily: fonts.semibold, fontSize: 9.5, lineHeight: 12, letterSpacing: 0.5, color: '#F2B880' },
});

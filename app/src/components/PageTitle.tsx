import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { colors, fonts } from '@/theme';
import { IconButton, Text } from './primitives';

const web = Platform.OS === 'web';

/**
 * Title row for a page. On iPhone, pages pushed inside a tab get a back chevron (swipe back works
 * too); on desktop the sidebar and tabs handle navigation, so it's just the title.
 */
export function PageTitle({ title, count, right, back }: { title: string; count?: number | string; right?: ReactNode; back?: boolean }) {
  return (
    <View style={web ? styles.webRow : styles.row}>
      {back && !web ? (
        <View style={{ marginLeft: -12, marginRight: -2 }}>
          <IconButton label="Back" size={44} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
            <ChevronLeft size={26} color={colors.text} strokeWidth={2} />
          </IconButton>
        </View>
      ) : null}
      <Text numberOfLines={1} style={[web ? styles.webTitle : styles.title, { flexShrink: 1 }]}>
        {title}
      </Text>
      {count ? <Text style={styles.count}>{count}</Text> : null}
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 48, marginBottom: 6 },
  webRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16, minHeight: 32 },
  title: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: -0.8, color: colors.text },
  webTitle: { fontFamily: fonts.bold, fontSize: 24, letterSpacing: -0.7, color: colors.text },
  count: { fontFamily: fonts.medium, fontSize: web ? 14 : 17, color: colors.textFaint, marginTop: web ? 4 : 3 },
});

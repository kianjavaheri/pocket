import type { ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '@/theme';
import { PageTitle } from '../PageTitle';
import { Text } from '../primitives';
import { BetaTag } from './shared';

const web = Platform.OS === 'web';

export function ToolPage({ title, about, children }: { title: string; about?: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={
          web
            ? { padding: 36, paddingTop: 28, maxWidth: 860, width: '100%', alignSelf: 'center' }
            : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: insets.bottom + 24 }
        }>
        <PageTitle title={title} back right={<BetaTag />} />
        {about ? (
          <Text variant="caption" style={{ marginTop: web ? -8 : 0, marginBottom: 18, lineHeight: 19 }}>
            {about}
          </Text>
        ) : null}
        {children}
      </ScrollView>
    </View>
  );
}

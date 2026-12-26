import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { Text, Touchable } from '@/components/primitives';
import { TOOLS } from '@/components/tools/shared';
import { ToolPage } from '@/components/tools/ToolPage';
import { colors, fonts } from '@/theme';

export default function ToolsScreen() {
  return (
    <ToolPage title="Tools" about="New and still being worked on. Nothing here changes a song you already have: what you make is always saved as something new.">
      <View style={{ gap: 10 }}>
        {TOOLS.map(({ path, title, about, icon: Icon }) => (
          <Touchable key={path} onPress={() => router.push(path)} style={styles.card}>
            <Icon size={22} color={colors.text} strokeWidth={1.7} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ fontFamily: fonts.semibold, fontSize: 16 }}>{title}</Text>
              <Text variant="caption" style={{ lineHeight: 18 }}>
                {about}
              </Text>
            </View>
            <ChevronRight size={16} color={colors.textFaint} strokeWidth={2} />
          </Touchable>
        ))}
      </View>
    </ToolPage>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 16, padding: 18, borderRadius: 16, borderCurve: 'continuous', backgroundColor: colors.surface },
});

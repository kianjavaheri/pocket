import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomChrome } from '@/components/bottomChrome';
import { PageTitle } from '@/components/PageTitle';
import { StemReviewList } from '@/components/StemReview';
import { useStemSuggestions } from '@/stores/library';
import { colors } from '@/theme';

const web = Platform.OS === 'web';

/** "Unsorted": uploads that might be a stem or another version of a song. */
export default function ReviewScreen() {
  const insets = useSafeAreaInsets();
  const bottom = useBottomChrome();
  const count = useStemSuggestions().length;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={
          web ? { padding: 36, paddingTop: 28, maxWidth: 760, width: '100%', alignSelf: 'center' } : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: bottom }
        }>
        <PageTitle title="Unsorted" count={count || undefined} back />
        <StemReviewList />
      </ScrollView>
    </View>
  );
}

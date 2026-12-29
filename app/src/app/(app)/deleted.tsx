import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PageTitle } from '@/components/PageTitle';
import { Button } from '@/components/primitives';
import { DeletedList, emptyTrash, useTrashList } from '@/components/trash';
import { colors } from '@/theme';

const web = Platform.OS === 'web';

/** "Recently deleted", opened from Settings. */
export default function DeletedScreen() {
  const insets = useSafeAreaInsets();
  const items = useTrashList();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView
        contentContainerStyle={
          web
            ? { padding: 36, paddingTop: 28, maxWidth: 760, width: '100%', alignSelf: 'center' }
            : { paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: insets.bottom + 24 }
        }>
        <PageTitle title="Recently deleted" back right={items.length ? <Button title="Delete all" hint="Delete all of these for good" size="sm" variant="ghost" onPress={() => void emptyTrash(items)} /> : null} />
        <DeletedList items={items} />
      </ScrollView>
    </View>
  );
}

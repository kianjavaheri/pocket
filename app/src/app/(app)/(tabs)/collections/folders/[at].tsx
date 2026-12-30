import { useLocalSearchParams } from 'expo-router';

import { FoldersPage } from '@/components/FoldersPage';
import { placeIn } from '@/lib/folderMap';

export default function FolderInside() {
  const { at } = useLocalSearchParams<{ at: string }>();
  return <FoldersPage key={at} place={placeIn(at)} />;
}

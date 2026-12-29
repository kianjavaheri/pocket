import * as DocumentPicker from 'expo-document-picker';

import { dropCopy, pickVideo } from '@/lib/pick';
import { ui } from '@/stores/ui';
import type { LocalFile } from './sources.native';
import { addFiles } from './store';

// (The store takes what this platform's sources.ts opens.)
const add = (files: LocalFile[]) => addFiles(files as unknown as File[]);

export async function pickFiles() {
  await ui.settled();
  const res = await DocumentPicker.getDocumentAsync({ type: ['audio/*', 'public.audio', 'video/*', 'public.movie'], multiple: true, copyToCacheDirectory: true, base64: false });
  if (!res.canceled) add(res.assets.map((a) => ({ uri: a.uri, name: a.name, type: a.mimeType ?? '', size: a.size ?? 0, dispose: () => dropCopy(a.uri) })));
}
export async function pickFromPhotos() {
  const v = await pickVideo('photos');
  if (v?.uri) add([{ uri: v.uri, name: v.name, type: 'video/quicktime', size: v.size, dispose: v.dispose }]);
}

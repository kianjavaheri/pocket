import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { fromBrowserFile, fromUri, type UploadSource } from './source';

export async function pickAudio(multiple = true): Promise<UploadSource[]> {
  const res = await DocumentPicker.getDocumentAsync({
    type: Platform.OS === 'web' ? ['audio/*', '.wav', '.aif', '.aiff', '.flac'] : ['audio/*', 'public.audio'],
    multiple,
    copyToCacheDirectory: true,
    base64: false,
  });
  if (res.canceled) return [];
  return res.assets.map((a) =>
    Platform.OS === 'web' && a.file ? fromBrowserFile(a.file) : fromUri(a.uri, a.name, a.mimeType, a.size),
  );
}

export async function pickImage(): Promise<{ body: Blob | Uint8Array; type: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'], copyToCacheDirectory: true, base64: false });
  if (res.canceled) return null;
  const a = res.assets[0]!;
  const type = a.mimeType ?? 'image/jpeg';
  if (Platform.OS === 'web' && a.file) return { body: a.file, type };
  return { body: await new File(a.uri).bytes(), type };
}

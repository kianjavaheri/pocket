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
  if (Platform.OS === 'web' && a.file) return (await coverJpeg(a.file)) ?? { body: a.file, type };
  return { body: await new File(a.uri).bytes(), type };
}

const COVER_MAX = 1600;

/**
 * Browser: big photos and formats car stereos can't show (WebP, HEIC) become a JPEG up to 1600 px,
 * so the cover can be written into downloaded files. Small JPEGs and PNGs are kept as they are.
 */
async function coverJpeg(file: Blob): Promise<{ body: Blob; type: string } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const big = Math.max(bitmap.width, bitmap.height);
    if ((file.type === 'image/jpeg' || file.type === 'image/png') && big <= COVER_MAX) return null;
    const scale = Math.min(1, COVER_MAX / big);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
    return blob ? { body: blob, type: 'image/jpeg' } : null;
  } catch {
    return null; // the browser can't decode it (e.g. HEIC in Chrome): upload the original
  }
}

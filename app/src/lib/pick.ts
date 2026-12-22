import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { ui } from '@/stores/ui';
import { fromBrowserFile, fromUri, type UploadSource } from './source';

export async function pickAudio(multiple = true): Promise<UploadSource[]> {
  if (Platform.OS !== 'web') await ui.settled();
  const res = await DocumentPicker.getDocumentAsync({
    type: Platform.OS === 'web' ? ['audio/*', '.wav', '.aif', '.aiff', '.flac'] : ['audio/*', 'public.audio'],
    multiple,
    copyToCacheDirectory: true,
    base64: false,
  });
  if (res.canceled) return [];
  // The picker is still sliding away; a sheet of ours opened now would never appear.
  if (Platform.OS !== 'web') await new Promise((r) => setTimeout(r, 600));
  return res.assets.map((a) =>
    // The phone's picker hands over a copy in the cache, which nothing else ever deletes.
    Platform.OS === 'web' && a.file ? fromBrowserFile(a.file) : { ...fromUri(a.uri, a.name, a.mimeType, a.size), dispose: () => dropCopy(a.uri) },
  );
}

function dropCopy(uri: string) {
  try {
    const f = new File(uri);
    if (uri.includes('/DocumentPicker/') && f.exists) f.delete();
  } catch {
    // Best effort: iOS clears the cache when it needs the room.
  }
}

export interface PickedImage {
  body: Blob | Uint8Array;
  type: string;
}

/** Cover art: the photo library on the phone, a file picker on desktop and web. */
export async function pickImage(): Promise<PickedImage | null> {
  if (Platform.OS !== 'web') return pickPhoto();
  const res = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'], base64: false });
  if (res.canceled) return null;
  const a = res.assets[0]!;
  if (!a.file) return null;
  return (await coverJpeg(a.file)) ?? { body: a.file, type: a.mimeType ?? 'image/jpeg' };
}

const COVER_MAX = 1600;

/** iPhone: the system photo picker (it needs no permission). Always hands back a JPEG up to 1600 px. */
async function pickPhoto(): Promise<PickedImage | null> {
  await ui.settled();
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  const a = res.canceled ? null : res.assets[0];
  if (!a) return null;
  const work = ImageManipulator.manipulate(a.uri);
  if (Math.max(a.width, a.height) > COVER_MAX) work.resize(a.width >= a.height ? { width: COVER_MAX } : { height: COVER_MAX });
  const saved = await (await work.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
  return { body: await new File(saved.uri).bytes(), type: 'image/jpeg' };
}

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

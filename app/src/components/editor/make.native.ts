// iPhone: clips as a file, made by the same code that plays them (EditMixer.swift).
import * as E from '@shared/edit';

import { placeFor } from '@/lib/wavFiles';
import { type EditPiece, nativePlayer } from '../../../modules/pocket-player';
import { extOfKind, formatOf, MIME } from './kinds';
import type { Make } from './make';
import { fileAt, sourceOf } from './sources.native';

export const TOO_OLD = 'Update Pocket on this iPhone to use the editor.';

/** What the clips play, as the phone wants it, and what a file of it is like. */
export async function piecesFor(edit: E.Edit): Promise<{ pieces: EditPiece[]; format: ReturnType<typeof E.formatFor>['format'] }> {
  const used = [...new Set(E.segmentsOf(edit, sourceOf).map((s) => s.src))];
  const { format } = E.formatFor(used.map((id) => sourceOf(id).file.wav));
  const uris = new Map(await Promise.all(used.map(async (id) => [id, await fileAt(sourceOf(id), format.rate)] as const)));
  return { format, pieces: E.piecesOf(edit, sourceOf, format.rate).map(({ src, ...p }) => ({ ...p, uri: uris.get(src)! })) };
}

export function maker(): Make {
  return async (edit, name, onBytes, kind) => {
    if (!nativePlayer?.editWrite) throw new Error(TOO_OLD);
    const { pieces, format: from } = await piecesFor(edit);
    const format = formatOf(kind, from);
    const ext = extOfKind(kind);
    if (ext !== 'wav' && !nativePlayer.compress) throw new Error('Update Pocket on this iPhone for this kind of file.');
    const to = placeFor(`${name}.${ext}`, MIME[ext]);
    const wav = ext === 'wav' ? null : placeFor(`${name}.wav`);
    try {
      await nativePlayer.editWrite(pieces, format.rate, format.channels, format.bits, format.float, (wav ?? to).uri);
      if (wav) await nativePlayer.compress!(wav.uri, to.uri);
    } catch (e) {
      to.dispose();
      throw e;
    } finally {
      wav?.dispose();
    }
    const file = to.ready();
    onBytes(file.size);
    // How loud it got isn't told here.
    return { file: { ...file, bars: E.barsOf(edit, sourceOf) }, peak: 0 };
  };
}

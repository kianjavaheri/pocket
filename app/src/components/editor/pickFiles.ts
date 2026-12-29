// Browser and computer: choosing files for the editor. pickFiles.native.ts is the iPhone's.
import { addFiles } from './store';

export function pickFiles() {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.accept = 'audio/*,video/*,.wav,.aif,.aiff,.flac,.mkv,.mov,.m4v';
  input.onchange = () => addFiles([...(input.files ?? [])]);
  input.click();
}
/** Videos from Photos are their own button on the iPhone. A browser asks where from by itself. */
export const pickFromPhotos: (() => Promise<void>) | null = null;

import type { Track } from '@shared/types';
import { create } from 'zustand';

/** Files dropped on the window for the editor, or a song to open in it (from its menu), until its page takes them. */
export const useDroppedFiles = create<{ files: File[]; song: Track | null }>(() => ({ files: [], song: null }));

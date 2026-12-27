import { create } from 'zustand';

/** Files dropped on the window for the editor, until its page takes them (desktop and browser). */
export const useDroppedFiles = create<{ files: File[] }>(() => ({ files: [] }));

import { create } from 'zustand';

/** A video dropped on the window while the "Audio from video" page is open (desktop and browser). */
export const useDroppedVideo = create<{ file: { name: string; size: number; blob: Blob } | null }>(() => ({ file: null }));

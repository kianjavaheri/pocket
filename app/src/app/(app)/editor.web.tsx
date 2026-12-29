import { Editor } from '@/components/editor/Editor';
import { TouchEditor } from '@/components/editor/touch/TouchEditor';
import { isTouchBrowser } from '@/lib/device';

/** By what it's used with, not by its size: a small window on a computer is still the full editor. */
export default isTouchBrowser ? TouchEditor : Editor;

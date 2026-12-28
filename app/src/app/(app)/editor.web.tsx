import { Editor } from '@/components/editor/Editor';
import { OnComputer } from '@/components/editor/OnComputer';
import { isPhoneBrowser } from '@/lib/device';

export default isPhoneBrowser ? OnComputer : Editor;

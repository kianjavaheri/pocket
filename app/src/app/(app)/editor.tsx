import { Stack } from 'expo-router';

import { TouchEditor } from '@/components/editor/touch/TouchEditor';
import { useEditor } from '@/components/editor/store';

/** iPhone. The website's is editor.web.tsx. */
export default function EditorScreen() {
  // Dragging the clips along isn't a swipe back.
  const open = useEditor((s) => s.edit.sources.length > 0);
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: !open }} />
      <TouchEditor />
    </>
  );
}

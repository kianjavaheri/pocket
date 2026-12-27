import { Redirect } from 'expo-router';

/** The editor is only on the computer so far (editor.web.tsx). */
export default function EditorScreen() {
  return <Redirect href="/" />;
}

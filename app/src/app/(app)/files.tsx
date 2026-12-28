import { Redirect } from 'expo-router';

/** The export folder's files are only on the computer (files.web.tsx). */
export default function FilesScreen() {
  return <Redirect href="/" />;
}

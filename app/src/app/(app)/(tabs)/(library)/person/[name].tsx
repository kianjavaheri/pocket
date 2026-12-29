import { Redirect } from 'expo-router';

/** Desktop-only page; on iPhone the Library screen filters in place. */
export default function DesktopOnly() {
  return <Redirect href="/" />;
}

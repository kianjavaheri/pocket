import { Slot } from 'expo-router';

/** Desktop/web: no tab bar — the sidebar shell in (app)/_layout.web.tsx handles navigation. */
export default function TabsLayout() {
  return <Slot />;
}

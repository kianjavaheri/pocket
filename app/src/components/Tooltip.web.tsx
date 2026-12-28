import type { ReactNode } from 'react';
import { View } from 'react-native';

import { dom } from '@/components/desktop/dom';

/** What the app's one tooltip (desktop/tooltips.ts) says about what's inside. */
export function Tooltip({ text, children }: { text: string; children: ReactNode }) {
  return <View {...dom({ dataSet: { hint: text } })}>{children}</View>;
}

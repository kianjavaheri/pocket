import type { ReactNode } from 'react';

/** Desktop/web hover tooltip (see Tooltip.web.tsx); no-op on native. */
export function Tooltip({ children }: { text: string; delay?: number; children: ReactNode }) {
  return <>{children}</>;
}

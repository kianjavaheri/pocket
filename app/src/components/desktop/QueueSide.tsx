// The queue at the right of the window. Closed it's a strip as wide as the folded sidebar on the other side, that looks
// like a part of the page.
import { ChevronLeft } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme';
import { queueKeys } from '../queue';
import { dom } from './dom';
import { QueuePanel } from './QueuePanel';
import { RAIL_W, TAB_BAR_HEIGHT } from './TabBar';
import { useTabs } from './tabs';

/** How far the queue looks out while the strip is pointed at. */
const PEEK = 12;
/**
 * Looking out and going back in, measured from Spotify's: it slides a hair too far and settles, and goes back in slowly at
 * the end. How visible it is changes at a different pace, and is done well before that.
 */
const OUT = { ms: 440, curve: 'linear(0, .045 10%, .16 20%, .32 27%, .51 34%, .69 41%, .85 48%, .945 55%, 1 61%, 1.045 68%, 1.062 77%, 1.064 85%, 1.04 93%, 1)' };
const IN = { ms: 480, curve: 'linear(0, .16 10%, .3 20%, .44 30.5%, .57 41%, .68 52%, .78 62%, .87 72%, .93 82%, .975 91%, 1)' };
const SEEN = { ms: 280, curve: 'cubic-bezier(.45, .2, .8, .85)' };
/** As long as the queue takes to come out. */
const OPEN_MS = 240;

/** It comes out of the side of the window, and the page makes room for it. */
export function QueueSide({ open, width, still }: { open: boolean; width: number; /** An edge is being dragged: no easing, or it lags. */ still: boolean }) {
  const [hover, setHover] = useState(false);
  const out = open || hover;
  const listening = useTabs((s) => s.listening);
  const tabsHidden = useTabs((s) => s.tabsHidden);
  // The queue is there until it's out of sight again.
  const [shown, setShown] = useState(open);
  if (out && !shown) setShown(true);
  useEffect(() => {
    if (out) return;
    const later = setTimeout(() => setShown(false), IN.ms);
    return () => clearTimeout(later);
  }, [out]);
  const panel = useRef<React.ComponentRef<typeof View>>(null);
  // Behind the strip it's only to look at: not for the keyboard either.
  useEffect(() => {
    if (panel.current) (panel.current as unknown as HTMLElement).inert = !open;
  }, [open, shown]);
  return (
    <View style={[styles.side, { width: open ? width : RAIL_W }, still && (styles.still as object)]}>
      <View style={[styles.inner, { backgroundColor: out ? colors.panel : listening ? '#000' : colors.bg }, slide(hover ? OUT : IN), hover && !open && { left: -PEEK }]}>
        {shown ? (
          <View ref={panel} aria-hidden={!open} style={[styles.panel, { width, opacity: open ? 1 : hover ? 0.16 : 0 }]}>
            <QueuePanel />
          </View>
        ) : null}
        {open ? null : (
          <View
            {...dom({
              onClick: () => {
                setHover(false);
                useTabs.setState({ queueOpen: true });
              },
              onMouseEnter: () => setHover(true),
              onMouseLeave: () => setHover(false),
              role: 'button',
              'aria-label': 'Show queue',
              dataSet: { hint: `Show queue (${queueKeys})`, hintSide: 'left' },
            })}
            style={styles.strip as object}>
            <ChevronLeft size={16} color={hover ? colors.text : colors.textDim} strokeWidth={2} />
          </View>
        )}
        {/* Where the tab bar ends. Only as high as that: below it the strip is a part of the page. */}
        {open || tabsHidden ? null : <View style={styles.tabEnd} />}
      </View>
    </View>
  );
}

const slide = ({ ms, curve }: typeof OUT) => ({ transitionDuration: `${ms}ms, ${SEEN.ms}ms`, transitionTimingFunction: `${curve}, ${SEEN.curve}` }) as object;
const ease = 'cubic-bezier(.2,.8,.2,1)';

const styles = StyleSheet.create({
  // Above the page, which it looks out over.
  side: { zIndex: 6, transitionProperty: 'width', transitionDuration: `${OPEN_MS}ms`, transitionTimingFunction: ease } as object,
  still: { transitionProperty: 'none' } as object,
  inner: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden', transitionProperty: 'left, background-color' } as object,
  panel: { position: 'absolute', top: 0, bottom: 0, left: 0, animationKeyframes: { from: { opacity: 0 } }, animationDuration: `${SEEN.ms}ms`, animationTimingFunction: SEEN.curve, transitionProperty: 'opacity', transitionDuration: `${SEEN.ms}ms`, transitionTimingFunction: SEEN.curve } as object,
  strip: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center', cursor: 'pointer' },
  tabEnd: { position: 'absolute', top: 0, left: 0, width: StyleSheet.hairlineWidth, height: TAB_BAR_HEIGHT, backgroundColor: colors.border, pointerEvents: 'none' },
});

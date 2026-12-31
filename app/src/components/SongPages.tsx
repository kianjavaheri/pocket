// What's in the track sheet: a bar at the top that stays put, and under it the song's two views, Listen and Review.
import { ChevronDown, MoreHorizontal } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { interpolate, type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MobileTrackView } from '@/app/(app)/track/[id]';
import { useTrackById } from '@/stores/library';
import { colors } from '@/theme';
import { openTrackActions } from './actions';
import { CoverEdge, CoverFade } from './CoverFade';
import { useCoverColor } from './desktop/coverColor';
import { Listen } from './Listen';
import { IconButton } from './primitives';
import { PullDown } from './PullDown';
import { DialogHost, Toast } from './Sheet';
import { type SheetDrive, useSheetDismiss } from './sheetDismiss';
import { FLIGHT, FlyingCover, REVIEW_COVER_TOP, useSongFlight } from './SongFlight';
import { type SongView, ViewSwitch } from './ViewSwitch';

const web = Platform.OS === 'web';
const BAR_H = 56;
/** What's above these pages in the sheet: the time and the battery. */
export const sheetTop = (inset: number) => Math.max(inset - 6, 10);

export function SongPages({ id, view, at, open, sheet, onClose, onView }: { id: string; view: SongView; at: SharedValue<number>; /** Not just waiting below the screen. */ open: boolean; sheet: SheetDrive; onClose: () => void; onView: (view: SongView) => void }) {
  const track = useTrackById(id);
  const flight = useSongFlight(at);
  const bar = useSheetDismiss(sheet);
  const { scrollY } = flight;
  const onReview = view === 'details';
  const color = useCoverColor(track ?? { title: '', coverUrl: null });
  const above = sheetTop(useSafeAreaInsets().top);
  const colored = web || !flight.topH ? 0 : above + BAR_H + REVIEW_COVER_TOP + flight.topH;

  // Made ready once the sheet is up, so the first switch doesn't have to wait for it. (In a browser it's a page of its own.)
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (web) return;
    const later = setTimeout(
      () => {
        setReady(open);
        if (!open) scrollY.set(0); // it's gone, and starts at the top again
      },
      open ? 500 : 600,
    );
    return () => clearTimeout(later);
  }, [open, scrollY]);
  // Out of sight it doesn't have to follow the song second by second.
  const [resting, setResting] = useState(true);
  useEffect(() => {
    const later = setTimeout(() => setResting(!onReview), onReview ? 0 : FLIGHT.duration + 100);
    return () => clearTimeout(later);
  }, [onReview]);

  // The one that leaves is gone before the other one is all there: two texts over each other can't be read.
  const listenStyle = useAnimatedStyle(() => ({ opacity: interpolate(at.get(), [0, 0.45], [1, 0], 'clamp') }));
  const reviewStyle = useAnimatedStyle(() => ({ opacity: interpolate(at.get(), [0.35, 0.95], [0, 1], 'clamp') }));

  return (
    <View style={{ flex: 1 }}>
      {color && colored ? <CoverFade color={color} top={above} height={colored} scrollY={scrollY} at={at} /> : null}
      <PullDown sheet={sheet} dismiss={bar} style={styles.bar}>
        <View style={styles.grabber} />
        <View style={styles.row}>
          <IconButton label="Close" size={40} onPress={onClose}>
            <ChevronDown size={26} color={colors.text} strokeWidth={1.7} />
          </IconButton>
          <ViewSwitch view={view} at={at} onChange={onView} />
          <IconButton label="More options" size={40} onPress={() => track && openTrackActions(track)}>
            <MoreHorizontal size={22} color={colors.text} strokeWidth={1.8} />
          </IconButton>
        </View>
      </PullDown>

      <View style={styles.body}>
        <Layer on={!onReview} style={listenStyle}>
          <Listen id={id} active={open && !onReview} sheet={sheet} flight={flight} onClose={onClose} />
        </Layer>
        {onReview || ready ? (
          <Layer on={onReview} style={reviewStyle}>
            <MobileTrackView id={id} active={open && onReview} quiet={!onReview && resting} sheet={sheet} flight={flight} onClose={onClose} />
          </Layer>
        ) : null}
        {/* Review scrolls away under the bar. */}
        {web ? null : <CoverEdge color={color} from={above + BAR_H} height={colored} scrollY={scrollY} at={at} />}
        {track && !web ? <FlyingCover title={track.title} url={track.coverUrl} flight={flight} /> : null}
      </View>

      {/* Only claim dialogs and messages while this is what's on screen. */}
      {open ? (
        <>
          <DialogHost scope="track" inline />
          <Toast scope="track" />
        </>
      ) : null}
    </View>
  );
}

function Layer({ on, style, children }: { on: boolean; style: ReturnType<typeof useAnimatedStyle>; children: ReactNode }) {
  return (
    <Animated.View pointerEvents={on ? 'auto' : 'none'} aria-hidden={!on} accessibilityElementsHidden={!on} style={[StyleSheet.absoluteFill, style]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: { height: BAR_H, paddingHorizontal: 14 },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.22)', marginTop: 6, marginBottom: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 44 },
  body: { flex: 1, minHeight: 0, overflow: 'hidden' },
});

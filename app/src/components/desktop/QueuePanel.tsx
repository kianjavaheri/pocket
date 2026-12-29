// The queue beside the page on a computer: what's on, what was added, and the rest of the list. Rows are dragged
// into another order; everything has a fixed height, so each row's place is known and it can glide there.
import { router } from 'expo-router';
import { PanelRight, Play, Shuffle, SquareArrowOutUpRight, SquarePlus, X } from 'lucide-react-native';
import { memo, type ReactNode, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { isDesktop, isMacDesktop } from '@/lib/desktop';
import { findTrack, useLibrary } from '@/stores/library';
import { useCurrentTrack, usePlayer } from '@/stores/player';
import { colors, fonts } from '@/theme';
import { openTrackActions } from '../actions';
import { Cover } from '../Cover';
import { useFromName } from '../fromName';
import { IconButton, Text } from '../primitives';
import { producerText } from '../producers';
import { queueKeys, type Upcoming, useUpcoming } from '../queue';
import { dom, dragRegion, leaveField, noSelect } from './dom';
import { TAB_BAR_HEIGHT } from './TabBar';
import { openTrackInNewTab, useTabs } from './tabs';

const ROW = 58;
const HEADING = 42;
/** Far more than anyone looks through. */
const MAX = 100;
const EDGE = 50;

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
const close = () => useTabs.setState({ queueOpen: false });

interface Drag {
  key: string;
  from: number;
  to: number;
  /** Top of the dragged row, down the list. */
  top: number;
}

export function QueuePanel() {
  const track = useCurrentTrack();
  const from = useFromName();
  const shuffle = usePlayer((s) => s.shuffle);
  const { rows, queued, more } = useUpcoming(MAX);
  const [drag, setDrag] = useState<Drag | null>(null);
  const list = useRef<HTMLElement | null>(null);
  const p = usePlayer.getState();

  const others = drag && drag.from < queued ? queued - 1 : queued;
  // As it will be when it's let go (stores/queue.ts, move).
  const order = drag ? rows.toSpliced(drag.from, 1).toSpliced(drag.to, 0, rows[drag.from]!) : rows;
  const inQueue = drag ? others + (drag.to < others || (drag.to === others && drag.from < queued) ? 1 : 0) : queued;
  const restAt = inQueue ? HEADING + inQueue * ROW + 10 : 0;
  const topOf = (i: number) => (i < inQueue ? HEADING + i * ROW : restAt + HEADING + (i - inQueue) * ROW);
  const places = new Map(order.map((r, i) => [r.key, topOf(i)]));
  const hasRest = order.length > inQueue;
  const height = hasRest ? topOf(order.length) : inQueue ? HEADING + inQueue * ROW : 0;

  // Started over while something moves up by itself: the drag is about rows that may not be there.
  const gone = drag && rows[drag.from]?.key !== drag.key;
  if (gone) setDrag(null);

  const grab = (e: PointerEvent, key: string) => {
    const at = rows.findIndex((r) => r.key === key);
    const el = list.current;
    if (e.button !== 0 || at < 0 || !el || (e.target as HTMLElement).closest('[role="button"], button')) return;
    e.preventDefault();
    leaveField();
    const start = { x: e.clientX, y: e.clientY };
    const rowTop = topOf(at);
    const grabbed = e.clientY - el.getBoundingClientRect().top - rowTop;
    const scroller = el.closest<HTMLElement>('[data-queue-scroll]')?.firstElementChild as HTMLElement | null;
    let y = e.clientY;
    let now: Drag | null = null;
    let frame = 0;
    const follow = () => {
      const top = y - el.getBoundingClientRect().top - grabbed;
      // The nearest place it could have.
      const n = at < queued ? queued - 1 : queued;
      let to = at;
      let near = Infinity;
      for (let i = 0; i < rows.length; i++) {
        const stays = i < n || (i === n && at < queued);
        const slot = stays ? HEADING + i * ROW : (n ? HEADING + n * ROW + 10 : 0) + HEADING + (i - n) * ROW;
        if (Math.abs(top - slot) >= near) continue;
        near = Math.abs(top - slot);
        to = i;
      }
      now = { key, from: at, to, top };
      setDrag(now);
    };
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      if (!scroller || !now) return;
      const box = scroller.getBoundingClientRect();
      const by = y < box.top + EDGE ? y - box.top - EDGE : y > box.bottom - EDGE ? y - box.bottom + EDGE : 0;
      if (!by) return;
      const before = scroller.scrollTop;
      scroller.scrollTop += Math.max(-12, Math.min(12, by / 4));
      if (scroller.scrollTop !== before) follow();
    };
    const move = (ev: PointerEvent) => {
      y = ev.clientY;
      if (!now) {
        if (Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) < 5) return;
        document.body.style.setProperty('cursor', 'grabbing');
        frame = requestAnimationFrame(scroll);
      }
      follow();
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', key_, true);
      cancelAnimationFrame(frame);
      document.body.style.setProperty('cursor', '');
      setDrag(null);
    };
    const up = () => {
      const done = now;
      stop();
      if (done && done.from !== done.to) usePlayer.getState().moveQueued(done.from, done.to, rows[done.from]!.trackId);
    };
    const key_ = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopPropagation();
      stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', key_, true);
  };

  return (
    <View style={[styles.panel, noSelect]} aria-label="Queue" role="complementary">
      {/* Goes on where the tab bar ends, with the same button the sidebar has on the other side. */}
      <View style={styles.head} {...dragRegion}>
        <IconButton label="Close queue" hint={`Close queue (${queueKeys})`} onPress={close}>
          <PanelRight size={15} color={colors.textDim} strokeWidth={1.8} />
        </IconButton>
        <View style={{ flex: 1, alignSelf: 'stretch' }} {...dragRegion} />
        <Left rows={rows} more={more} />
      </View>
      <View {...dom({ dataSet: { queueScroll: '' } })} style={{ flex: 1, minHeight: 0 }}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 20 }}>
          <Text style={styles.title}>Queue</Text>
          {track ? (
            <>
              <Heading>Now playing</Heading>
              <Row id={track.id} on />
              <View style={{ height: 10 }} />
            </>
          ) : null}
          {rows.length ? (
            <View ref={(el) => void (list.current = el as unknown as HTMLElement | null)} style={{ height }}>
              {inQueue ? (
                <Place top={0}>
                  <Heading button={{ label: 'Clear queue', hint: 'Take out the songs you added', onPress: () => p.removeQueued(rows.slice(0, queued).map((r) => r.at), rows.slice(0, queued).map((r) => r.trackId)) }}>Next in queue</Heading>
                </Place>
              ) : null}
              {hasRest ? (
                <Place top={restAt}>
                  <Heading button={shuffle ? { label: 'Reshuffle', hint: 'Shuffle them again', icon: <Shuffle size={12} color={colors.textDim} strokeWidth={2.2} />, onPress: () => p.reshuffle() } : undefined}>{from ? `Next from: ${from}` : 'Next up'}</Heading>
                </Place>
              ) : null}
              {/* In a fixed order, so moving one never takes it out of the page. */}
              {[...rows].sort((a, b) => (a.key < b.key ? -1 : 1)).map((r) => {
                const held = drag?.key === r.key;
                return (
                  <Place key={r.key} top={held ? drag.top : places.get(r.key)!} held={held}>
                    <Row id={r.trackId} at={r.at} held={held} still={!!drag} onGrab={(e) => grab(e, r.key)} />
                  </Place>
                );
              })}
            </View>
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyTitle}>{track ? 'Nothing after this' : 'Your queue is empty'}</Text>
              <Text style={styles.emptyText}>Right-click a song and choose Add to queue.</Text>
            </View>
          )}
          {more ? <Text style={styles.more}>{`And ${more} more ${more === 1 ? 'song' : 'songs'}`}</Text> : null}
        </ScrollView>
      </View>
    </View>
  );
}

/** How much there is to come. */
function Left({ rows, more }: { rows: Upcoming[]; more: number }) {
  const seconds = useLibrary((s) => rows.reduce((n, r) => n + (findTrack(s, r.trackId)?.currentVersion?.durationMs ?? 0) / 1000, 0));
  const n = rows.length + more;
  if (!n) return null;
  const min = Math.max(1, Math.round(seconds / 60));
  const time = more ? null : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
  return <Text style={styles.left}>{[`${n} ${n === 1 ? 'song' : 'songs'} left`, time].filter(Boolean).join(' · ')}</Text>;
}

/** Somewhere down the list, and gliding when that changes. */
const Place = ({ top, held, children }: { top: number; held?: boolean; children: ReactNode }) => (
  <View style={[styles.place, { transform: [{ translateY: top }], zIndex: held ? 2 : 0 }, held ? null : (glide as object)]}>{children}</View>
);

function Heading({ button, children }: { button?: { label: string; hint: string; icon?: ReactNode; onPress: () => void }; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  return (
    <View style={styles.heading}>
      <Text numberOfLines={1} style={styles.headingText}>
        {children}
      </Text>
      {button ? (
        <View
          {...dom({ onClick: button.onPress, onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false), role: 'button', 'aria-label': button.label, title: button.hint })}
          style={[styles.headingButton, hover && { backgroundColor: colors.surfaceHigh }]}>
          {button.icon}
          <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: hover ? colors.text : colors.textDim }}>{button.label}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** `at`: its place in the player's queue; the one that's on doesn't have one. */
const Row = memo(
  function Row({ id, at, on, held, still, onGrab }: { id: string; at?: number; on?: boolean; held?: boolean; /** Something is being dragged. */ still?: boolean; onGrab?: (e: PointerEvent) => void }) {
    const track = useLibrary((s) => findTrack(s, id));
    const [hover, setHover] = useState(false);
    const ref = useRef<React.ComponentRef<typeof View>>(null);
    // A row that glides away under the pointer doesn't say so.
    useEffect(() => {
      if (hover && !(ref.current as unknown as HTMLElement | null)?.matches(':hover')) setHover(false);
    }, [at, hover]);
    if (!track) return <View style={styles.row} />;
    const p = usePlayer.getState();
    const about = track.artist || producerText(track);
    const play = () => at != null && p.playQueued(at, id);
    const remove = () => at != null && p.removeQueued([at], [id]);
    const lit = held || (hover && !still);
    return (
      <View
        ref={ref}
        {...dom({
          onPointerDown: onGrab,
          onClick: (e: MouseEvent) => e.detail === 2 && play(),
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
          onContextMenu: (e: MouseEvent) => {
            e.preventDefault();
            openTrackActions(track, {
              extra: [
                { label: 'Open', icon: <SquareArrowOutUpRight {...ic} />, onPress: () => {
                  useTabs.setState({ listening: false });
                  router.push(`/track/${id}`);
                } },
                { label: 'Open in background tab', icon: <SquarePlus {...ic} />, onPress: () => openTrackInNewTab(id, false) },
                ...(at != null ? [{ label: 'Remove from queue', icon: <X {...ic} />, onPress: remove }] : []),
              ],
            });
          },
          'aria-label': track.title,
          dataSet: { queueRow: on ? 'on' : String(at) },
        })}
        style={[styles.row, lit && { backgroundColor: held ? colors.surfaceHigh : colors.hover }, held && (styles.held as object)]}>
        <View>
          <Cover title={track.title} url={track.coverUrl} size={42} radius={6} />
          {hover && !still && at != null ? (
            <View {...dom({ onClick: (e: MouseEvent) => (e.stopPropagation(), play()), role: 'button', 'aria-label': `Play ${track.title}`, title: `Play ${track.title}` })} style={styles.over}>
              <Play size={16} color="#FFF" fill="#FFF" strokeWidth={0} />
            </View>
          ) : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: 13.5, color: on ? colors.on : colors.text }}>
            {track.title}
          </Text>
          {about ? (
            <Text numberOfLines={1} style={{ fontSize: 12, color: colors.textDim, marginTop: 2 }}>
              {about}
            </Text>
          ) : null}
        </View>
        {hover && !still && at != null ? (
          <IconButton label="Remove from queue" size={26} onPress={remove}>
            <X size={14} color={colors.textDim} strokeWidth={2} />
          </IconButton>
        ) : null}
      </View>
    );
  },
  (a, b) => a.id === b.id && a.at === b.at && a.on === b.on && a.held === b.held && a.still === b.still,
);

const glide = { transitionProperty: 'transform', transitionDuration: '180ms', transitionTimingFunction: 'cubic-bezier(.2,.8,.2,1)' };

const styles = StyleSheet.create({
  panel: { flex: 1, backgroundColor: colors.panel, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border },
  head: { height: TAB_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 16, paddingTop: isDesktop && !isMacDesktop ? 4 : 0 },
  left: { fontSize: 12, color: colors.textDim, fontVariant: ['tabular-nums'] },
  title: { fontFamily: fonts.bold, fontSize: 20, letterSpacing: -0.6, color: colors.text, paddingHorizontal: 8, paddingTop: 16, paddingBottom: 4 },
  heading: { height: HEADING, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8, paddingRight: 2 },
  headingText: { flex: 1, fontFamily: fonts.semibold, fontSize: 13.5, letterSpacing: -0.2, color: colors.text },
  headingButton: { height: 26, borderRadius: 6, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 5, cursor: 'default' as 'auto' },
  place: { position: 'absolute', left: 0, right: 0, top: 0 },
  row: { height: ROW, flexDirection: 'row', alignItems: 'center', gap: 11, paddingLeft: 8, paddingRight: 8, borderRadius: 8, cursor: 'default' as 'auto' },
  held: { boxShadow: '0 8px 24px rgba(0,0,0,0.5)' },
  over: { ...StyleSheet.absoluteFill, borderRadius: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  empty: { paddingHorizontal: 8, paddingTop: 14, gap: 4 },
  emptyTitle: { fontFamily: fonts.semibold, fontSize: 13.5, color: colors.text },
  emptyText: { fontSize: 12.5, lineHeight: 18, color: colors.textDim },
  more: { textAlign: 'center', fontSize: 12, color: colors.textFaint, paddingVertical: 12 },
});

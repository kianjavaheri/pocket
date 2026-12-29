// The queue on a phone (the app and a browser): what's on, and under it everything that comes next, to drag around.
import { Pause, Play, Repeat, Repeat1, Shuffle, Trash2 } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { findTrack, useLibrary } from '@/stores/library';
import { useCurrentTrack, usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { Cover } from './Cover';
import { useFromName } from './fromName';
import { haptic, Text, Touchable } from './primitives';
import { producerText } from './producers';
import { useUpcoming } from './queue';
import { QueueIcon } from './QueueIcon';
import { ReorderRows } from './ReorderList';
import { SelectTick } from './SelectMode';

const ROW_H = 60;
/** Further down than anyone drags. */
const MAX = 60;
const FOOT_H = 74;

export const openQueueSheet = () => ui.custom({ sheet: true, swipe: true, render: () => <QueueSheet /> });

function QueueSheet() {
  const { height } = useWindowDimensions();
  const from = useFromName();
  const track = useCurrentTrack();
  const { rows, more } = useUpcoming(MAX);
  const shuffle = usePlayer((s) => s.shuffle);
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = rows.filter((r) => picked.includes(r.key));
  const by = new Map(rows.map((r) => [r.key, r]));
  const p = usePlayer.getState();

  const edit = (on: boolean) => {
    setEditing(on);
    setPicked([]);
  };
  const press = (key: string) => {
    haptic();
    const r = by.get(key);
    if (!r) return;
    if (editing) setPicked((x) => (x.includes(key) ? x.filter((k) => k !== key) : [...x, key]));
    else p.playQueued(r.at, r.trackId);
  };
  const remove = () => {
    p.removeQueued(chosen.map((r) => r.at), chosen.map((r) => r.trackId));
    edit(false);
  };

  return (
    <View style={{ height: Math.round(height * 0.86) - 50 }}>
      <View style={styles.head}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.title}>Queue</Text>
          <Text numberOfLines={1} style={styles.from}>
            {from ? (
              <>
                Playing <Text style={{ fontSize: 14.5, fontFamily: fonts.semibold, color: colors.text }}>{from}</Text>
              </>
            ) : track ? (
              'Playing one song'
            ) : (
              'Nothing playing'
            )}
          </Text>
        </View>
        {rows.length ? (
          <Touchable haptics onPress={() => edit(!editing)} style={[styles.edit, editing && { backgroundColor: colors.text }]}>
            <Text style={[styles.editText, editing && { color: colors.accentText }]}>{editing ? 'Done' : 'Edit'}</Text>
          </Touchable>
        ) : null}
      </View>

      {track ? <Current id={track.id} /> : null}

      <View style={styles.list}>
        {rows.length ? (
          <ReorderRows
            ids={rows.map((r) => r.key)}
            rowHeight={ROW_H}
            bottom={shuffle && !editing ? 64 : 12}
            label={(key) => `Drag ${titleOf(by.get(key)?.trackId)}`}
            onOrder={(order, key) => {
              const [was, now] = [rows.findIndex((r) => r.key === key), order.indexOf(key)];
              const r = rows[was];
              if (r && was !== now) p.moveQueued(was, now, r.trackId);
            }}
            renderRow={(key) => (
              <Pressable onPress={() => press(key)} accessibilityLabel={titleOf(by.get(key)?.trackId)} accessibilityState={editing ? { selected: picked.includes(key) } : undefined} style={styles.press}>
                <SelectTick open={editing} on={picked.includes(key)} />
                <Song id={by.get(key)?.trackId} queued={!!p.queue[by.get(key)?.at ?? -1]?.added} />
              </Pressable>
            )}
            footer={more ? <Text style={styles.more}>{`And ${more} more ${more === 1 ? 'song' : 'songs'}`}</Text> : null}
          />
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>{track ? 'Nothing after this' : 'Your queue is empty'}</Text>
            <Text style={styles.emptyText}>Swipe a song to the right in your library to add it.</Text>
          </View>
        )}
        {shuffle && !editing && rows.length > 1 ? (
          <View pointerEvents="box-none" style={styles.float}>
            <Touchable haptics onPress={() => p.reshuffle()} style={styles.reshuffle}>
              <Shuffle size={16} color={colors.text} strokeWidth={2.1} />
              <Text style={styles.editText}>Reshuffle</Text>
            </Touchable>
          </View>
        ) : null}
      </View>

      <View style={styles.foot}>
        {editing ? (
          <View style={{ flex: 1 }}>
            <Big label={chosen.length ? `Remove ${chosen.length} ${chosen.length === 1 ? 'song' : 'songs'}` : 'Pick songs to remove'} disabled={!chosen.length} onPress={remove}>
              <Trash2 size={22} color={chosen.length ? colors.danger : colors.textDim} strokeWidth={1.9} />
            </Big>
          </View>
        ) : (
          <Modes />
        )}
      </View>
    </View>
  );
}

const titleOf = (id: string | undefined) => (id ? (findTrack(useLibrary.getState(), id)?.title ?? '') : '');

/** Cover, name and who it's by. `queued`: added by hand. */
function Song({ id, queued, on }: { id: string | undefined; queued?: boolean; on?: boolean }) {
  const track = useLibrary((s) => findTrack(s, id));
  if (!track) return null;
  const about = track.artist || producerText(track);
  return (
    <>
      <Cover title={track.title} url={track.coverUrl} size={46} radius={7} />
      <View style={{ flex: 1, minWidth: 0, marginLeft: 12 }}>
        <Text numberOfLines={1} style={[styles.name, on && { color: colors.on }]}>
          {track.title}
        </Text>
        {about || queued ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
            {queued ? <QueueIcon size={13} color={colors.on} strokeWidth={2.2} /> : null}
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, color: colors.textDim }}>
              {about || 'In queue'}
            </Text>
          </View>
        ) : null}
      </View>
    </>
  );
}

function Current({ id }: { id: string }) {
  const playing = usePlayer((s) => s.playing || s.buffering);
  return (
    <View style={styles.current}>
      <Song id={id} on />
      <Touchable haptics onPress={() => usePlayer.getState().toggle()} accessibilityLabel={playing ? 'Pause' : 'Play'} hitSlop={8} style={styles.play}>
        {playing ? <Pause size={17} color={colors.accentText} fill={colors.accentText} /> : <Play size={17} color={colors.accentText} fill={colors.accentText} style={{ marginLeft: 2 }} />}
      </Touchable>
    </View>
  );
}

function Modes() {
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const p = usePlayer.getState();
  const Again = repeat === 'one' ? Repeat1 : Repeat;
  return (
    <>
      <Big label="Shuffle" on={shuffle} hint={shuffle ? 'Shuffle is on' : 'Shuffle is off'} onPress={() => p.toggleShuffle()}>
        <Shuffle size={22} color={shuffle ? colors.on : colors.text} strokeWidth={2} />
      </Big>
      <Big label={repeat === 'one' ? 'Repeat song' : 'Repeat'} on={repeat !== 'off'} hint={repeat === 'off' ? 'Repeat is off' : repeat === 'one' ? 'Repeating this song' : 'Repeating the list'} onPress={() => p.cycleRepeat()}>
        <Again size={22} color={repeat !== 'off' ? colors.on : colors.text} strokeWidth={2} />
      </Big>
    </>
  );
}

function Big({ label, hint, on, disabled, onPress, children }: { label: string; hint?: string; on?: boolean; disabled?: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <Touchable haptics disabled={disabled} onPress={onPress} accessibilityLabel={hint ?? label} accessibilityState={{ selected: !!on }} style={[styles.big, on && { backgroundColor: `${colors.on}1F` }]}>
      {children}
      <Text style={{ fontFamily: fonts.medium, fontSize: 13, color: on ? colors.on : colors.text }}>{label}</Text>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 10 },
  title: { fontFamily: fonts.bold, fontSize: 25, letterSpacing: -0.7, color: colors.text },
  from: { fontSize: 14.5, color: colors.textDim, marginTop: 3 },
  edit: { height: 34, borderRadius: 17, paddingHorizontal: 16, marginTop: 2, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceHigh },
  editText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.text },
  current: { height: ROW_H + 4, flexDirection: 'row', alignItems: 'center' },
  play: { width: 38, height: 38, borderRadius: 19, marginLeft: 12, marginRight: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.accent },
  // ReorderRows has a margin of its own.
  list: { flex: 1, minHeight: 0, marginHorizontal: -16 },
  press: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center' },
  name: { fontFamily: fonts.semibold, fontSize: 15, letterSpacing: -0.2, color: colors.text },
  more: { textAlign: 'center', fontSize: 13, color: colors.textFaint, paddingVertical: 14 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 40, paddingBottom: 40 },
  emptyTitle: { fontFamily: fonts.semibold, fontSize: 17, color: colors.text },
  emptyText: { fontSize: 14, lineHeight: 20, textAlign: 'center', color: colors.textDim },
  float: { position: 'absolute', left: 0, right: 0, bottom: 10, alignItems: 'center' },
  reshuffle: { height: 40, borderRadius: 20, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#2E2E33', boxShadow: '0 4px 18px rgba(0,0,0,0.5)' },
  foot: { flexDirection: 'row', gap: 10, height: FOOT_H, paddingTop: 10 },
  big: { flex: 1, borderRadius: 16, borderCurve: 'continuous', alignItems: 'center', justifyContent: 'center', gap: 5, backgroundColor: colors.surfaceHigh },
});

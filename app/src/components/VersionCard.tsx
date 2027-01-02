// A song's versions: a row for each, newest on top, straight on the page. The one that's on is lit.
import { type Track, type TrackVersion, versionFile, versionTag } from '@shared/types';
import { MoreHorizontal, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { isPhoneBrowser } from '@/lib/device';
import { colors, fonts, formatDuration } from '@/theme';
import { dom } from './desktop/dom';
import { useTabs } from './desktop/tabs';
import { Flares } from './flares';
import { IconButton, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
/** A mouse: the row's menu is there when it's pointed at. */
const pointer = web && !isPhoneBrowser;
/** Before the rest is behind "Show all". */
const FEW = 5;
/** Narrower than this the date goes on the second line. */
const ROOMY = 285;

/** "Dec 29", or "Dec 2025" in another year. */
const shortDate = (ms: number) => {
  const d = new Date(ms);
  const now = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, now ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' });
};
const fullDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
const sizeOf = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

type CardProps = {
  track: Track;
  versions: TrackVersion[];
  /** The one that's on. */
  onId?: string;
  notesOn: (v: TrackVersion) => number;
  onPlay: (v: TrackVersion) => void;
  onMenu: (v: TrackVersion) => void;
  /** By double-clicking one of its names. */
  onRename: (v: TrackVersion, field: 'label' | 'name') => void;
  onUpload: () => void;
};

export function VersionCard({ track, versions, onId, notesOn, onPlay, onMenu, onRename, onUpload }: CardProps) {
  const all = useTabs((s) => s.versionsOpen);
  const [width, setWidth] = useState(ROOMY);
  const many = versions.length > FEW;
  const first = versions.slice(0, FEW);
  const on = versions.find((v) => v.id === onId);
  // The one that's on is always among them.
  const shown = !many || all ? versions : !on || first.includes(on) ? first : [...first.slice(0, -1), on];
  return (
    <View>
      <View style={styles.head}>
        <Text style={styles.title}>Versions</Text>
        {versions.length > 1 ? <Text style={styles.count}>{versions.length}</Text> : null}
        <View style={{ flex: 1 }} />
        <Touchable onPress={onUpload} accessibilityLabel="New version" hint="Upload a newer export of this song" hitSlop={8} style={styles.add}>
          <Plus size={web ? 14 : 16} color={colors.textDim} strokeWidth={2} />
          <Text style={styles.quiet}>New version</Text>
        </Touchable>
      </View>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={styles.rows}>
        {shown.map((v) => (
          <Row
            key={v.id}
            v={v}
            on={v.id === onId}
            // Only worth saying when it isn't simply the newest.
            current={v.id === track.currentVersion?.id && v.id !== versions[0]?.id}
            notes={notesOn(v)}
            roomy={width >= ROOMY}
            onPress={() => onPlay(v)}
            onMenu={() => onMenu(v)}
            onRename={(field) => onRename(v, field)}
          />
        ))}
        {many ? (
          <Touchable onPress={() => useTabs.setState({ versionsOpen: !all })} hint="" accessibilityLabel={all ? 'Show fewer versions' : `Show all ${versions.length} versions`} accessibilityState={{ expanded: all }} style={styles.all}>
            <Text style={styles.quiet}>{all ? 'Show fewer' : `Show all ${versions.length}`}</Text>
          </Touchable>
        ) : null}
      </View>
      {track.versionCount === 1 ? <Text style={styles.hint}>Export again with the same name to add a version.</Text> : null}
    </View>
  );
}

function Row({ v, on, current, notes, roomy, onPress, onMenu, onRename }: { v: TrackVersion; on: boolean; current: boolean; notes: number; roomy: boolean; onPress: () => void; onMenu: () => void; onRename: (field: 'label' | 'name') => void }) {
  const [hover, setHover] = useState(false);
  const name = versionTag(v);
  const date = shortDate(v.createdAt);
  const under = [current ? 'Current' : null, roomy ? null : date, versionFile(v)].filter(Boolean).join(' · ');
  const about = [
    v.label ? `Version ${v.versionNumber}` : null,
    // Renamed: what the file is called.
    v.name ? v.filename : null,
    fullDate(v.createdAt),
    sizeOf(v.sizeBytes),
    notes ? `${notes} ${notes === 1 ? 'note' : 'notes'}` : null,
  ].filter(Boolean).join(' · ');
  const menu = (
    <View style={pointer && !hover && { opacity: 0 }}>
      <IconButton label={`Options for ${v.label || `version ${v.versionNumber}`}`} onPress={onMenu} size={web ? (pointer ? 24 : 34) : 34}>
        <MoreHorizontal size={pointer ? 15 : 18} color={colors.textDim} />
      </IconButton>
    </View>
  );
  const body = (
    <>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={styles.first}>
          <Text numberOfLines={1} {...(web ? dom({ dataSet: { badge: '' } }) : null)} style={[styles.name, on && { color: colors.on }]}>
            {name}
          </Text>
          <Flares version={v} />
        </View>
        <Text numberOfLines={1} style={styles.file}>
          {under}
        </Text>
      </View>
      {roomy ? <Text style={styles.fact}>{date}</Text> : null}
      <Text style={[styles.fact, { minWidth: web ? 27 : 32 }]}>{formatDuration(v.durationMs)}</Text>
      {menu}
    </>
  );
  if (!pointer) {
    return (
      <Touchable onPress={onPress} onLongPress={onMenu} hint="" accessibilityLabel={`Play ${name}`} accessibilityState={{ selected: on }} style={[styles.row, on && styles.on]}>
        {body}
      </Touchable>
    );
  }
  return (
    <View
      {...dom({
        onClick: (e: MouseEvent) => {
          if (e.detail === 2) onRename((e.target as Element).closest('[data-badge]') ? 'label' : 'name');
          else if (e.detail < 2) onPress();
        },
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          e.stopPropagation();
          onPress();
        },
        onContextMenu: (e: MouseEvent) => {
          e.preventDefault();
          onMenu();
        },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
        tabIndex: 0,
        'aria-label': `Play ${name}`,
        'aria-pressed': on,
        title: `${about}. Double-click a name to change it`,
      })}
      style={[styles.row, hover && { backgroundColor: 'rgba(255,255,255,0.03)' }, on && styles.on]}>
      {body}
    </View>
  );
}

/** The light goes this far past the text, which is in line with the title. */
const PAST = 10;

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 24, marginBottom: 8 },
  title: { fontFamily: fonts.semibold, fontSize: web ? 12 : 13, color: colors.textDim },
  count: { fontFamily: fonts.medium, fontSize: web ? 12 : 13, color: colors.textFaint, marginLeft: 8, fontVariant: ['tabular-nums'] },
  add: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  quiet: { fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: colors.textDim },
  rows: { marginHorizontal: -PAST, gap: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: pointer ? 12 : 10, minHeight: pointer ? 46 : 54, paddingLeft: PAST, paddingRight: pointer ? 6 : 4, borderRadius: web ? 8 : 10, borderCurve: 'continuous', cursor: 'default' } as object,
  on: { backgroundColor: pointer ? 'rgba(255,255,255,0.055)' : 'rgba(255,255,255,0.08)' },
  first: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, fontFamily: fonts.medium, fontSize: pointer ? 13 : 15, color: colors.text },
  file: { fontSize: pointer ? 11.5 : 12.5, color: colors.textDim, marginTop: 1 },
  fact: { fontSize: pointer ? 11.5 : 12.5, color: colors.textDim, textAlign: 'right', fontVariant: ['tabular-nums'] },
  all: { height: pointer ? 32 : 42, alignSelf: 'flex-start', paddingHorizontal: PAST, justifyContent: 'center' },
  hint: { fontSize: web ? 11.5 : 13, lineHeight: 17, color: colors.textFaint, marginTop: 10 },
});

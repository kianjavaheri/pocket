// Sharing a song, two versions of it, or a collection: what they'll see on top, a tile for each thing the link can have,
// and the link itself.
import { type Note, type Share, type ShareSettings, type TrackVersion, versionTag, versionTagSaid } from '@shared/types';
import * as Clipboard from 'expo-clipboard';
import { ChevronDown, ChevronUp, Clock, Download, Layers, Lock, type LucideIcon, MessageCircle, Pencil, Share as ShareIcon } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, Share as RNShare, StyleSheet, useWindowDimensions, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { isPhoneBrowser } from '@/lib/device';
import { isLocalId } from '@/lib/localLibrary';
import { trackById, useLibrary, useTrackById } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';
import { abOf } from './ABSwitch';
import { PasswordField } from './PasswordField';
import { haptic, Text, Touchable } from './primitives';
import { type Preview, SharePreview } from './SharePreview';
import { SheetScroll } from './SheetScroll';

const browser = Platform.OS === 'web';
/** A mouse. In a phone's browser it's a sheet from the bottom, with everything as big as in the app. */
const web = browser && !isPhoneBrowser;
const DAY = 86_400_000;
const EXPIRY: { label: string; ms: number | null }[] = [
  { label: 'Never', ms: null },
  { label: '1 day', ms: DAY },
  { label: '7 days', ms: 7 * DAY },
  { label: '30 days', ms: 30 * DAY },
];

/** `kind: 'pack'` shares a collection. */
export function openShareSheet(trackId: string, title: string, kind: 'track' | 'pack' = 'track') {
  ui.custom({ width: 340, sheet: true, render: () => <ShareSheet trackId={trackId} title={title} kind={kind} /> });
}

function ShareSheet({ trackId, title, kind }: { trackId: string; title: string; kind: 'track' | 'pack' }) {
  const [compare, setCompare] = useState(false);
  const [picked, setPicked] = useState<[string, string] | null>(null);
  const { files, notes } = useSong(kind === 'track' ? trackId : null);
  /** Known before its files are, so the tabs don't come in later. */
  const several = useLibrary((s) => kind === 'track' && ((trackById(trackId)?.versionCount ?? 0) > 1 || s.tracks.some((t) => t.parentId === trackId)));
  const pair = picked ?? firstPair(trackId, files);
  const [a, b] = (compare && pair) || [];

  // The song's link and that of each pair are links of their own, with their own options.
  const wanted = a && b ? `${a} ${b}` : compare ? null : 'song';
  const [got, setGot] = useState<{ of: string; share: Share } | null>(null);
  const [failed, setFailed] = useState<{ of: string; message: string } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    api.createShare(trackId, {}, kind, a && b ? [a, b] : undefined).then(
      (share) => alive && setGot({ of: wanted, share }),
      (e) => alive && setFailed({ of: wanted, message: e instanceof ApiError ? e.message : "Couldn't create a link." }),
    );
    return () => {
      alive = false;
    };
  }, [trackId, kind, a, b, wanted]);
  /** While the other tab's link is on its way the last one's options stay up, but it can't be copied. */
  const share = got?.share ?? null;
  const ready = !!got && got.of === wanted;
  const error = failed && failed.of === wanted && !ready ? failed.message : null;

  /** False when it didn't go through, so nothing looks saved that isn't. */
  const update = async (settings: ShareSettings): Promise<boolean> => {
    if (!got || !ready) return false;
    try {
      const next = await api.updateShare(got.share.token, settings);
      setGot((now) => (now?.share.token === next.token ? { ...now, share: next } : now));
      return true;
    } catch (e) {
      ui.toast(e instanceof ApiError ? e.message : 'Could not save.');
      return false;
    }
  };

  const preview = usePreview({ trackId, title, kind, share, compare, files, notes, pair });

  const { height } = useWindowDimensions();
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  /** The password's field is near the end: above the keyboard once that's up. (A browser does this itself.) */
  const showTyping = () => browser || setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 350);

  const menu = (
    // A tap next to the controls puts the keyboard away.
    <Pressable accessible={false} disabled={browser} onPress={Keyboard.dismiss} style={{ gap: web ? 11 : 14, paddingTop: web ? 6 : 4, paddingHorizontal: web ? 7 : 0, paddingBottom: web ? 6 : 0, cursor: 'auto' }}>
      {several ? (
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: web ? 17 : 22 }}>
          {['The song', 'A/B test'].map((label, i) => {
            const on = compare === !!i;
            return (
              <Pressable
                key={label}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                hitSlop={8}
                onPress={() => {
                  if (on) return;
                  haptic();
                  setCompare(!!i);
                }}
                style={({ hovered }: { hovered?: boolean }) => [styles.tab, hovered && !on && { opacity: 0.8 }]}>
                <Text style={{ fontFamily: fonts.medium, fontSize: web ? 13.5 : 16, color: on ? colors.text : colors.textDim }}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {compare ? <Pair files={files} pair={pair} onPick={setPicked} /> : null}
      <SharePreview p={preview} />
      {error ? (
        <Text style={styles.say}>{error}</Text>
      ) : (
        <>
          <Options key={compare ? 'pair' : 'song'} share={share} compare={compare} update={update} onTyping={showTyping} />
          {kind === 'pack' ? <Missing id={trackId} /> : null}
          <Copy share={ready ? share : null} title={title} />
          <Foot share={share} />
        </>
      )}
    </Pressable>
  );
  // With everything open it's higher than a small phone. (On a computer the menu scrolls by itself.)
  return web ? menu : (
    <SheetScroll ref={scroller} max={browser ? height * 0.92 - 50 : height}>
      {menu}
    </SheetScroll>
  );
}

/** The link, and the button most people came for. */
function Copy({ share, title }: { share: Share | null; title: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const later = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(later);
  }, [copied]);
  const copy = async () => {
    if (!share) return;
    await Clipboard.setStringAsync(share.url);
    setCopied(true);
  };
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={styles.link}>
        <Text numberOfLines={1} selectable style={{ flex: 1, fontSize: web ? 12.5 : 15, color: colors.textDim }}>
          {share ? shortLink(share.url) : ' '}
        </Text>
        <Touchable onPress={() => void copy()} disabled={!share} haptics hint="" accessibilityLabel={copied ? 'Link copied' : 'Copy link'} style={styles.copy}>
          <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 15, color: colors.accentText }}>{copied ? 'Copied' : 'Copy'}</Text>
        </Touchable>
      </View>
      {browser ? null : (
        <Touchable onPress={() => share && void RNShare.share({ url: share.url, message: Platform.OS === 'ios' ? undefined : share.url, title })} disabled={!share} haptics accessibilityLabel="Send the link" style={styles.send}>
          <ShareIcon size={19} color={colors.text} strokeWidth={1.9} />
        </Touchable>
      )}
    </View>
  );
}
/** "pocket…workers.dev/s/_KhG9BQul": its end is what tells one from another. */
const shortLink = (url: string) => {
  const [host = '', ...path] = url.replace(/^https?:\/\//, '').split('/');
  const parts = host.split('.');
  const rest = path.join('/');
  return `${parts.length > 3 ? `${parts[0]}…${parts.slice(-2).join('.')}` : host}/${rest.length > 12 ? `${rest.slice(0, 11)}…` : rest}`;
};

/** Songs in a collection that aren't in the cloud. */
function Missing({ id }: { id: string }) {
  const missing = useLibrary((s) => s.collections.find((c) => c.id === id)?.trackIds.filter(isLocalId).length ?? 0);
  if (!missing) return null;
  return <Text style={styles.say}>{missing === 1 ? 'One song in here is only on a device, not in the cloud. It isn’t part of the link.' : `${missing} songs in here are only on a device, not in the cloud. They aren’t part of the link.`}</Text>;
}

/** A and B, each with a list of what can go in it. */
function Pair({ files, pair, onPick }: { files: File[]; pair: [string, string] | null; onPick: (pair: [string, string]) => void }) {
  const [side, setSide] = useState<0 | 1 | null>(null);
  const put = (id: string) => {
    if (!pair || side === null) return;
    const other = pair[1 - side]!;
    // The one that's in the other: they change places.
    const rest = other === id ? pair[side]! : other;
    if (id !== pair[side]) onPick(side ? [rest, id] : [id, rest]);
    setSide(null);
  };
  return (
    <View style={{ gap: GAP }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {([0, 1] as const).map((i) => {
          const on = side === i;
          const name = files.find((f) => f.id === pair?.[i])?.name;
          return (
            <Touchable key={i} onPress={() => setSide(on ? null : i)} disabled={!pair} haptics hint="" accessibilityLabel={`${'AB'[i]}: ${name ?? ''}. Choose another`} accessibilityState={{ expanded: on }} style={[styles.side, on && { backgroundColor: LIFT }]}>
              <Text style={styles.letter}>{'AB'[i]}</Text>
              <Text numberOfLines={1} style={{ flex: 1, fontFamily: fonts.medium, fontSize: web ? 12.5 : 14.5, color: colors.text }}>
                {name ?? ' '}
              </Text>
              {on ? <ChevronUp size={13} color={colors.textDim} strokeWidth={2.2} /> : <ChevronDown size={13} color={colors.textDim} strokeWidth={2.2} />}
            </Touchable>
          );
        })}
      </View>
      {side !== null && pair ? (
        <ScrollView nestedScrollEnabled accessibilityRole="radiogroup" accessibilityLabel={`What goes in ${'AB'[side]}`} style={styles.list}>
          {files.map((f) => {
            const at = pair.indexOf(f.id);
            return (
              <Pressable key={f.id} accessibilityRole="radio" accessibilityState={{ checked: at === side }} onPress={() => put(f.id)} style={({ hovered }: { hovered?: boolean }) => [styles.file, (hovered || at === side) && { backgroundColor: LIFT }]}>
                <Text numberOfLines={1} style={{ flex: 1, fontSize: web ? 12.5 : 15, color: colors.text }}>
                  {f.name}
                </Text>
                {at >= 0 ? <Text style={[styles.letter, at !== side && { color: colors.textDim }]}>{'AB'[at]}</Text> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );
}

/** What the link can have, each a tile that's lit when it does. Two of them ask something first, in a row under the tiles. */
function Options({ share, compare, update, onTyping }: { share: Share | null; compare: boolean; update: (settings: ShareSettings) => Promise<boolean>; onTyping: () => void }) {
  const [asking, setAsking] = useState<'password' | 'end' | null>(null);
  const [pw, setPw] = useState('');
  /** What was picked here. (A link from before says when it ends, not how long it was given.) */
  const [expiry, setExpiry] = useState<number | null | undefined>(undefined);
  const ask = (what: 'password' | 'end') => {
    setPw('');
    setAsking(asking === what ? null : what);
    if (what === 'password' && asking !== what) onTyping();
  };
  const savePassword = async (password: string | null) => {
    if (!(await update({ password }))) return;
    setPw('');
    setAsking(null);
  };
  const left = share?.expiresAt ? (leftOf(share.expiresAt) ?? 'Ended') : null;
  const at = expiry !== undefined ? EXPIRY.findIndex((o) => o.ms === expiry) : share && share.expiresAt == null ? 0 : -1;
  const tiles: TileProps[] = [
    { icon: Download, label: 'Downloads', on: !!share?.allowDownload, onPress: () => void update({ allowDownload: !share?.allowDownload }) },
    { icon: MessageCircle, label: 'Comments', on: !!share?.allowComments, onPress: () => void update({ allowComments: !share?.allowComments }) },
    { icon: Pencil, label: 'My notes', hint: 'They see your notes and unfinished to-dos, and what others wrote', on: !!share?.showNotes, onPress: () => void update({ showNotes: !share?.showNotes }) },
    // (An A/B link always says what it compares.)
    ...(compare ? [] : [{ icon: Layers, label: 'Version name', hint: 'The page says which version it is, like v2', on: !!share?.showVersion, onPress: () => void update({ showVersion: !share?.showVersion }) }]),
    { icon: Lock, label: 'Password', on: !!share?.hasPassword, open: asking === 'password', onPress: () => ask('password') },
    { icon: Clock, label: left ?? 'No end date', name: left ? `Works for ${left}` : 'No end date', on: !!left, open: asking === 'end', onPress: () => ask('end') },
  ];
  return (
    <View style={{ gap: GAP }}>
      {[tiles.slice(0, 3), tiles.slice(3)].map((row, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: GAP }}>
          {row.map((t) => (
            <Tile key={t.open === undefined ? t.label : t.icon === Lock ? 'password' : 'end'} {...t} />
          ))}
        </View>
      ))}
      {asking === 'password' ? (
        <View style={styles.ask}>
          <View style={{ flex: 1 }}>
            <PasswordField
              autoFocus
              value={pw}
              onChangeText={setPw}
              // Put away with nothing typed: it stays as it was.
              onBlur={() => browser || pw || share?.hasPassword || setAsking(null)}
              placeholder={share?.hasPassword ? 'New password' : 'Choose a password'}
              autoComplete="off"
              returnKeyType="done"
              onSubmitEditing={() => pw.trim() && void savePassword(pw.trim())}
              style={{ backgroundColor: DEEP }}
            />
          </View>
          {share?.hasPassword && !pw.trim() ? (
            <Touchable onPress={() => void savePassword(null)} haptics hint="Then the link is enough" accessibilityLabel="Remove the password" style={[styles.set, { backgroundColor: LIFT }]}>
              <Text style={[styles.setText, { color: colors.text }]}>Remove</Text>
            </Touchable>
          ) : (
            <Touchable onPress={() => void savePassword(pw.trim())} disabled={!pw.trim()} haptics hint="" accessibilityLabel="Set password" style={styles.set}>
              <Text style={styles.setText}>Set</Text>
            </Touchable>
          )}
        </View>
      ) : asking === 'end' ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="The link works for" style={styles.ask}>
          {EXPIRY.map((o, i) => (
            <Pressable
              key={o.label}
              accessibilityRole="radio"
              accessibilityState={{ checked: i === at }}
              onPress={() => {
                haptic();
                const before = expiry;
                setExpiry(o.ms);
                setAsking(null);
                void update({ expiresInMs: o.ms }).then((ok) => ok || setExpiry(before));
              }}
              style={({ hovered }: { hovered?: boolean }) => [styles.after, (i === at || hovered) && { backgroundColor: LIFT }]}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: i === at ? colors.text : colors.textDim }}>
                {o.label}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

type TileProps = { icon: LucideIcon; label: string; /** Read out instead of the label. */ name?: string; /** The tooltip. */ hint?: string; on: boolean; /** It asks something: whether that's there now. */ open?: boolean; onPress: () => void };
function Tile({ icon: Icon, label, name = label, hint, on, open, onPress }: TileProps) {
  const ink = on ? colors.on : open ? colors.text : colors.textDim;
  return (
    <Pressable
      accessibilityRole={open === undefined ? 'switch' : 'button'}
      accessibilityLabel={name}
      aria-checked={open === undefined ? on : undefined}
      aria-expanded={open}
      {...(browser && hint ? ({ dataSet: { hint } } as object) : null)}
      onPress={() => {
        haptic();
        onPress();
      }}
      style={({ hovered, pressed }: { hovered?: boolean; pressed: boolean }) => [styles.tile, on ? { backgroundColor: LIT } : open || hovered ? { backgroundColor: LIFT } : null, pressed && { opacity: 0.6 }]}>
      <Icon size={web ? 17 : 21} color={ink} strokeWidth={1.9} />
      <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 13.5, color: ink }}>
        {label}
      </Text>
    </Pressable>
  );
}

function Foot({ share }: { share: Share | null }) {
  const stop = async () => {
    if (!share) return;
    const ok = await ui.confirm({ title: 'Stop sharing?', message: 'The link stops working for everyone who has it.', confirmLabel: 'Stop sharing', destructive: true });
    if (!ok) return;
    api.revokeShare(share.token).then(
      () => {
        // On the desktop the options are still open behind the question; that link is dead now.
        ui.dismiss();
        ui.toast('Link turned off');
      },
      () => ui.toast('Could not turn off the link.'),
    );
  };
  return (
    <View style={styles.foot}>
      <Text style={{ fontSize: web ? 12 : 13.5, color: colors.textDim }}>{share ? `Created ${dayOf(share.createdAt)}` : ' '}</Text>
      <Touchable onPress={() => void stop()} disabled={!share} hint="The link stops working for everyone who has it" hitSlop={10}>
        <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 14, color: colors.danger }}>Stop sharing</Text>
      </Touchable>
    </View>
  );
}

type File = { id: string; name: string; version: TrackVersion };
/** A song's files (what can go in A and B): its versions, newest first, and its stems. And what's written on it. */
function useSong(songId: string | null) {
  const [files, setFiles] = useState<File[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(() => {
    if (!songId) return;
    let alive = true;
    const byNumber = (x: { versionNumber: number }, y: { versionNumber: number }) => y.versionNumber - x.versionNumber;
    Promise.all([api.versions(songId), api.stemFiles(songId).catch(() => [])]).then(
      ([versions, stems]) => {
        if (!alive) return;
        const many = new Set(stems.filter((s) => stems.some((o) => o.trackId === s.trackId && o.id !== s.id)).map((s) => s.trackId));
        setFiles([
          ...[...versions].sort(byNumber).map((v) => ({ id: v.id, name: versions.length > 1 ? versionTagSaid(v) : 'Song', version: v })),
          ...[...stems].sort((x, y) => x.trackId.localeCompare(y.trackId) || byNumber(x, y)).map((s) => ({ id: s.id, name: `${trackById(s.trackId)?.title ?? 'Stem'}${many.has(s.trackId) ? ` ${versionTag(s)}` : ''}`, version: s })),
        ]);
      },
      () => {},
    );
    api.notes(songId).then((n) => alive && setNotes(n), () => {});
    return () => {
      alive = false;
    };
  }, [songId]);
  return { files, notes };
}

/** What's in A and B on the song's page, or else the newest two. */
function firstPair(songId: string, files: File[]): [string, string] | null {
  const there = abOf(songId);
  if (there?.every((id) => files.some((f) => f.id === id))) return there;
  return files.length > 1 ? [files[0]!.id, files[1]!.id] : null;
}

function usePreview({ trackId, title, kind, share, compare, files, notes, pair }: { trackId: string; title: string; kind: 'track' | 'pack'; share: Share | null; compare: boolean; files: File[]; notes: Note[]; pair: [string, string] | null }): Preview {
  const pack = useLibrary((s) => (kind === 'pack' ? s.collections.find((c) => c.id === trackId) : undefined));
  const songs = (pack?.trackIds ?? []).filter((id) => !isLocalId(id)).flatMap((id) => trackById(id) ?? []);
  const own = useTrackById(kind === 'track' ? trackId : null);
  const track = own ?? songs[0];
  const [a, b] = pair ? pair.map((id) => files.find((f) => f.id === id)) : [];
  const version = (compare ? a?.version : null) ?? track?.currentVersion;
  const ms = version?.durationMs ?? null;
  const left = share?.expiresAt ? leftOf(share.expiresAt) : null;
  const facts = compare
    ? [`A: ${a?.name ?? ''}`, `B: ${b?.name ?? ''}`]
    : pack
      ? [songs.length === 1 ? '1 song' : `${songs.length} songs`]
      : [share?.showVersion && version ? versionTagSaid(version) : null, formatDuration(ms)];
  // As the page has them: what's said about a moment in this version, without what's been done.
  const seen = share?.showNotes && ms ? notes.filter((n) => !n.parentId && !n.general && !(n.kind === 'todo' && n.doneAt) && (n.versionId ?? track?.currentVersion?.id) === version?.id).sort((x, y) => x.atMs - y.atMs) : [];
  return {
    title,
    cover: pack?.coverUrl ? { title, coverUrl: pack.coverUrl } : { title: track?.title ?? title, coverUrl: track?.coverUrl ?? null },
    line: [...facts, left ? `${left} left` : null].filter(Boolean).join(' · '),
    peaks: version?.peaks ?? null,
    durationMs: ms,
    notes: { at: seen.map((n) => Math.min(1, n.atMs / ms!)), first: seen[0] ? { time: formatDuration(seen[0].atMs), body: seen[0].body } : null },
    songs: pack ? songs.slice(0, share?.allowComments ? 1 : 3).map((t) => ({ title: t.title, version: share?.showVersion && t.currentVersion ? versionTagSaid(t.currentVersion) : null })) : [],
    download: share?.allowDownload ?? false,
    comments: share?.allowComments ?? false,
  };
}

const dayOf = (ms: number) => {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
/** "6 days", counted as the link's page does it (api/src/share/page.js). Null: it's over. */
const leftOf = (ms: number) => {
  const min = Math.ceil((ms - Date.now()) / 60_000);
  const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  return min <= 0 ? null : min < 60 ? `${min} min` : min < 48 * 60 ? some(Math.round(min / 60), 'hour') : some(Math.round(min / 1440), 'day');
};

/** Lighter or darker than the menu, whatever that is here. */
const LIFT = 'rgba(255,255,255,0.1)';
const DEEP = 'rgba(0,0,0,0.28)';
const LIT = `${colors.on}1A`;
const GAP = web ? 6 : 8;
const R = web ? 10 : 14;

const styles = StyleSheet.create({
  tab: { height: web ? 20 : 26, justifyContent: 'center' },
  side: { flex: 1, minWidth: 0, height: web ? 32 : 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 11, paddingRight: 9, borderRadius: web ? 8 : 11, borderCurve: 'continuous', backgroundColor: DEEP },
  letter: { fontFamily: fonts.semibold, fontSize: web ? 12.5 : 14.5, color: colors.on },
  /** Five and a half, so it can be seen that there are more. */
  list: { maxHeight: web ? 165 : 232, borderRadius: web ? 8 : 11, borderCurve: 'continuous', backgroundColor: DEEP },
  file: { height: web ? 30 : 42, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 11 },
  tile: { flex: 1, flexBasis: 0, minWidth: 0, height: web ? 62 : 74, alignItems: 'center', justifyContent: 'center', gap: web ? 6 : 8, paddingHorizontal: 4, borderRadius: R, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.05)', cursor: 'pointer' },
  ask: { flexDirection: 'row', alignItems: 'center', gap: GAP },
  after: { flex: 1, height: web ? 30 : 40, borderRadius: web ? 8 : 11, alignItems: 'center', justifyContent: 'center' },
  set: { height: web ? 32 : 42, paddingHorizontal: web ? 13 : 17, borderRadius: web ? 8 : 11, justifyContent: 'center', backgroundColor: colors.accent },
  setText: { fontFamily: fonts.medium, fontSize: web ? 12.5 : 14.5, color: colors.accentText },
  link: { flex: 1, minWidth: 0, height: web ? 38 : 50, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: web ? 12 : 15, paddingRight: 4, borderRadius: R, borderCurve: 'continuous', backgroundColor: DEEP },
  copy: { height: web ? 30 : 42, minWidth: web ? 56 : 72, paddingHorizontal: web ? 12 : 16, alignItems: 'center', justifyContent: 'center', borderRadius: R - (web ? 2 : 4), borderCurve: 'continuous', backgroundColor: colors.accent },
  send: { width: 50, height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: R, borderCurve: 'continuous', backgroundColor: LIFT },
  say: { fontSize: web ? 13 : 15, lineHeight: web ? 19 : 22, color: colors.textDim, paddingHorizontal: 2 },
  foot: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 1 },
});

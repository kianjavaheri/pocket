// One search bar over everything (⌘K, or the magnifier in the sidebar): type to find a song, a page or something to
// do. Only the bar until there's something typed. (⌘F searches the list that's on screen.)
import { type Collection, producersOf, type Track, TRACK_STATUSES, versionFile } from '@shared/types';
import { AudioLines, Folder, FolderPlus, History, Layers, Library, ListTodo, MessageSquare, PanelLeft, PanelTop, Pause, Play, Plus, Settings, Shuffle, SkipBack, SkipForward, Tag as TagIcon, Trash2, UserRound } from 'lucide-react-native';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text as Plain, TextInput, View } from 'react-native';

import { isDesktop, modKey, shiftKeys } from '@/lib/desktop';
import { isPhoneBrowser } from '@/lib/device';
import { recentlyPlayed } from '@/lib/history';
import { trackById, useLibrary, useStemSuggestions } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { CollectionCover, createCollection, playCollection } from '../collections';
import { favoritesOf } from '../favorites';
import { Cover } from '../Cover';
import { ListenIcon } from '../ListenIcon';
import { Text } from '../primitives';
import { partsOf, peopleIn, personPath, songsWith } from '../producers';
import { queueKeys, toggleQueue } from '../queue';
import { QueueIcon } from '../QueueIcon';
import { StatusIcon } from '../StatusIcon';
import { createTag } from '../TagManager';
import { dom, noSelect } from './dom';
import { closePalette, usePalette } from './paletteStore';
import { goTo, importFiles, playAllSongs, playPerson, playRecent, playStatus, playTag } from './Sidebar';
import { tabBarKeys } from './TabBar';
import { openListening, openInTab, personOf, toggleSidebar, toggleTabBar, trackIdOf, useTabs } from './tabs';

/** How many it lists; about this many fit without scrolling. */
const MAX = 40;
const FIT = 8;
const ROW = 46;
const ART = 30;

interface Item {
  key: string;
  title: string;
  /** Beside the title. (A function: only worked out for what's found.) */
  about?: string | (() => string);
  /** At the right: what it is, or its keys. */
  kind: string;
  /** Also found by these. */
  words?: string;
  /** What its files are called. Found by one of those, that's shown beside the title. */
  files?: string[];
  /** The song it's a stem of. With only that typed, the song will do. */
  of?: string;
  /** Goes before others that match as well. */
  weight: number;
  icon: () => ReactNode;
  /** A page. A song's or a person's has a tab of its own. */
  path?: string;
  /** Something to do. */
  run?: () => void;
  play?: () => void;
}

/** Without capitals and accents: "Café" is found with "cafe". */
const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f’']/g, '');

/** How well it fits what was typed: every word has to be in there somewhere. 0: not at all. */
function fit(title: string, words: string, typed: string): number {
  const parts = typed.split(/\s+/).filter(Boolean);
  const all = `${title} ${words}`;
  if (!parts.every((p) => all.includes(p))) return 0;
  if (title === typed) return 100;
  if (title.startsWith(typed)) return 80;
  const starts = (s: string, p: string) => s.startsWith(p) || new RegExp(`[^\\p{L}\\p{N}]${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(s);
  if (parts.every((p) => starts(title, p))) return 60;
  if (parts.every((p) => title.includes(p))) return 40;
  return parts.every((p) => starts(all, p)) ? 25 : 10;
}

const icon = (Icon: typeof Library) =>
  function PaletteIcon() {
    return <Icon size={18} color={colors.text} strokeWidth={1.7} />;
  };
const page = (path: string, title: string, Icon: typeof Library, words = '', play?: () => void): Item => ({ key: path, title, kind: 'Page', words, weight: 6, icon: icon(Icon), path, play });
const deed = (title: string, what: () => ReactNode, run: () => void, words = '', keys = ''): Item => ({ key: `do:${title}`, title, kind: keys || 'Command', words, weight: 4, icon: what, run });

const playOne = (id: string) => void usePlayer.getState().playTracks([id]);

function songItem(t: Track, weight = 10): Item {
  const of = t.parentId ? trackById(t.parentId) : undefined;
  return {
    key: t.id,
    title: t.title,
    about: of?.title ?? t.artist ?? undefined,
    kind: of ? 'Stem' : 'Song',
    of: of?.title,
    words: [of?.title, t.artist, t.album, producersOf(t).join(' '), t.vocalist].filter(Boolean).join(' '),
    files: t.files ?? (t.currentVersion ? [t.currentVersion.filename, versionFile(t.currentVersion)] : []),
    weight: of ? 2 : weight,
    icon: () => <Cover title={t.title} url={t.coverUrl ?? of?.coverUrl ?? null} size={ART} radius={6} />,
    path: `/track/${t.id}`,
    play: () => playOne(t.id),
  };
}

const collectionItem = (c: Collection): Item => ({
  key: c.id,
  title: c.name,
  about: c.trackIds.length ? `${c.trackIds.length} ${c.trackIds.length === 1 ? 'song' : 'songs'}` : undefined,
  kind: 'Collection',
  weight: 8,
  icon: () => <CollectionCover collection={c} size={ART} />,
  path: `/collections/${c.id}`,
  play: c.trackIds.length ? () => playCollection(c) : undefined,
});

/** What there is to do, as things are now. */
function deeds(): Item[] {
  const p = usePlayer.getState();
  const s = useTabs.getState();
  const on = p.queue.length > 0;
  return [
    deed('Import audio', icon(Plus), () => void importFiles(), 'add upload song file open', `${modKey}O`),
    deed('New collection', icon(FolderPlus), () => void createCollection(), 'add create make folder pack playlist'),
    deed('New tag', icon(TagIcon), createTag, 'add create make'),
    ...(on
      ? [
          deed(p.playing ? 'Pause' : 'Play', icon(p.playing ? Pause : Play), p.toggle, 'stop resume', 'Space'),
          deed('Next song', icon(SkipForward), () => void p.next(), 'skip', `${modKey}→`),
          deed('Previous song', icon(SkipBack), () => void p.previous(), 'back', `${modKey}←`),
        ]
      : []),
    deed(p.shuffle ? 'Turn off shuffle' : 'Turn on shuffle', icon(Shuffle), p.toggleShuffle, 'random mix'),
    ...(on ? [deed('Listen', () => <ListenIcon size={18} color={colors.text} strokeWidth={1.7} />, openListening, 'full screen cover mode', shiftKeys('L'))] : []),
    deed(s.queueOpen ? 'Close the queue' : 'Open the queue', () => <QueueIcon size={18} color={colors.text} strokeWidth={1.7} />, toggleQueue, 'show hide up next', queueKeys),
    deed(s.sidebarOpen ? 'Fold up the sidebar' : 'Open the sidebar', icon(PanelLeft), () => toggleSidebar(), 'show hide', `${modKey}B`),
    deed(s.tabsHidden ? 'Show tabs' : 'Hide tabs', icon(PanelTop), toggleTabBar, 'tab bar', tabBarKeys),
    deed('Settings', icon(Settings), () => useUi.setState({ settings: 'general' }), 'preferences options account password profile export folder storage sign out app icon playback', `${modKey},`),
  ];
}

export function Palette() {
  const asked = usePalette((s) => s.asked);
  if (!asked || isPhoneBrowser) return null;
  return <Bar key={`${!!asked.tab} ${asked.groupId ?? ''}`} tab={!!asked.tab} groupId={asked.groupId} />;
}

function Bar({ tab, groupId }: { tab: boolean; groupId?: string }) {
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const collections = useLibrary((s) => s.collections);
  const tags = useLibrary((s) => s.tags);
  const unsorted = useStemSuggestions().length;
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);

  // Back to what was being typed in before, if it's still there.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => {
      if (before?.isConnected && before !== document.body && (document.activeElement === document.body || !document.activeElement)) before.focus();
    };
  }, []);

  const all = useMemo(() => {
    const places = [
      { ...page('/', 'Library', Library, 'all songs home', playAllSongs), kind: `${modKey}L` },
      ...(isDesktop ? [{ ...page('/files', 'Files', Folder, 'export folder finder'), kind: shiftKeys('F') }] : []),
      page('/comments', 'Comments', MessageSquare, 'comments links shared listeners feedback'),
      { ...page('/todo', 'To-do', ListTodo, 'todo tasks notes list'), kind: shiftKeys('T') },
      { ...page('/recent', 'Recently played', History, 'history last', playRecent), kind: `${modKey}R` },
      { ...page('/editor', 'Editor', AudioLines, 'cut trim chop arrange'), kind: `${modKey}E` },
      ...(unsorted ? [page('/review', 'Unsorted', Layers, 'stems review')] : []),
      page('/deleted', 'Recently deleted', Trash2, 'trash bin restore'),
    ];
    const items = [
      ...tracks.map((t) => songItem(t)),
      ...stems.map((t) => songItem(t)),
      // Only songs and people have tabs.
      ...(tab ? [] : [{ ...collectionItem(favoritesOf(tracks)), words: 'starred liked star' }, ...collections.map(collectionItem)]),
      ...(tab ? [] : places),
      ...(tab ? [] : TRACK_STATUSES).map((s): Item => ({ key: s.id, title: s.label, kind: 'Status', weight: 5, icon: () => <StatusIcon status={s.id} size={18} />, path: `/status/${s.id}`, play: () => playStatus(s.id) })),
      ...(tab ? [] : tags).map((t): Item => ({ key: t.id, title: t.name, kind: 'Tag', weight: 5, icon: () => <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.color }} />, path: `/tag/${t.id}`, play: () => playTag(t.id) })),
      ...peopleIn([...tracks, ...stems]).map((p): Item => ({ key: `person:${p.name}`, title: p.name, about: () => partsOf(p.name, songsWith(p.name, { tracks, stems })), kind: 'Person', weight: 9, icon: icon(UserRound), path: personPath(p.name), play: () => playPerson(p.name) })),
      ...(tab ? [] : deeds()),
    ];
    return items.map((item) => ({ item, title: plain(item.title), words: plain([item.words, ...(item.files ?? [])].join(' ')), files: item.files?.map((f) => ({ name: f, plain: plain(f) })), of: plain(item.of ?? '') }));
  }, [tracks, stems, collections, tags, unsorted, tab]);

  const typed = plain(text).trim();
  const found = useMemo(() => {
    if (!typed) {
      if (!tab) return [];
      // For a new tab: what was on last.
      const open = new Set(useTabs.getState().tabs.map((t) => t.path));
      const last = recentlyPlayed().flatMap((id) => trackById(id) ?? []).filter((t) => !open.has(`/track/${t.id}`));
      return last.slice(0, 6).map((t) => songItem(t));
    }
    return all
      .map((x) => ({ x, item: x.item, score: x.of.includes(typed) && !x.title.includes(typed) ? 0 : fit(x.title, x.words, typed) }))
      .filter((x) => x.score)
      .sort((a, b) => b.score + b.item.weight - a.score - a.item.weight || a.item.title.length - b.item.title.length)
      .slice(0, MAX)
      .map(({ x, item }) => {
        // Found by a file's name: which one, or it's a riddle why it's here.
        const parts = typed.split(/\s+/).filter((p) => !x.title.includes(p) && !plain(item.words ?? '').includes(p));
        const file = parts.length ? x.files?.find((f) => parts.every((p) => f.plain.includes(p))) : undefined;
        return file ? { ...item, about: file.name } : item;
      });
  }, [all, typed, tab]);

  useEffect(() => {
    const box = scroller.current as unknown as HTMLElement | null;
    if (!box) return;
    const top = at * ROW;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + ROW > box.scrollTop + box.clientHeight) box.scrollTop = top + ROW - box.clientHeight;
  }, [at, found]);

  const go = (item: Item, behind: boolean) => {
    closePalette();
    if (item.run) return item.run();
    const path = item.path!;
    const own = trackIdOf(path) !== null || personOf(path) !== null;
    if (own && behind) return openInTab(path, false, groupId);
    useUi.setState({ settings: null });
    if (own) openInTab(path, true, groupId);
    else goTo(path);
  };
  const play = (item: Item) => {
    if (!item.play) return go(item, false);
    closePalette();
    item.play();
  };
  const type = (v: string) => {
    setText(v);
    setAt(0);
  };
  const onKey = (e: KeyboardEvent & { nativeEvent: KeyboardEvent }) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!found.length) return;
      const by = e.key === 'ArrowDown' ? 1 : -1;
      setAt((at + by + found.length) % found.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = found[at];
      if (!item) return;
      if (e.shiftKey) play(item);
      else go(item, e.metaKey || e.ctrlKey);
    } else if (e.key === 'Tab') e.preventDefault();
  };

  const nothing = !!typed && !found.length;
  return (
    <View style={styles.layer}>
      {/* A click beside it puts it away, and does nothing else. */}
      <View {...dom({ onPointerDown: (e: PointerEvent) => { e.preventDefault(); closePalette(); } })} style={StyleSheet.absoluteFill} />
      <View {...dom({ role: 'dialog', 'aria-label': tab ? 'New tab' : 'Search', dataSet: { palette: '' } })} style={styles.panel}>
        <SearchField value={text} onChange={type} onKey={onKey} placeholder={tab ? 'Open a song or person in a new tab' : 'Search or do anything'} count={found.length} at={at} />
        {found.length ? (
          <ScrollView ref={scroller} nativeID="palette-list" {...({ role: 'listbox' } as object)} keyboardShouldPersistTaps="always" style={styles.list} contentContainerStyle={{ paddingBottom: 9 }}>
            {found.map((item, i) => (
              <Row
                key={item.key}
                item={item}
                n={i}
                on={i === at}
                onPoint={() => setAt(i)}
                onOpen={(own) => go(item, own)}
                onPlay={() => play(item)}
              />
            ))}
          </ScrollView>
        ) : nothing ? (
          <Text style={styles.nothing}>Nothing called “{text.trim()}”</Text>
        ) : null}
      </View>
    </View>
  );
}

/** The browser's own cursor can't shine, so this draws one where that one would be. */
function SearchField({ value, onChange, onKey, placeholder, count, at }: { value: string; onChange: (v: string) => void; onKey: (e: KeyboardEvent & { nativeEvent: KeyboardEvent }) => void; placeholder: string; count: number; at: number }) {
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  const before = useRef<React.ComponentRef<typeof Plain>>(null);
  const cursor = useRef<React.ComponentRef<typeof View>>(null);
  const place = useCallback(() => {
    const field = input.current as unknown as HTMLInputElement | null;
    const ruler = before.current as unknown as HTMLElement | null;
    const line = cursor.current as unknown as HTMLElement | null;
    if (!field || !ruler || !line) return;
    const { selectionStart: from, selectionEnd: to } = field;
    ruler.textContent = field.value.slice(0, to ?? field.value.length);
    line.style.transform = `translateX(${ruler.getBoundingClientRect().width - field.scrollLeft}px)`;
    line.style.visibility = from === to && document.activeElement === field ? 'visible' : 'hidden';
    // It stays lit while it moves, and blinks once it's still.
    for (const a of line.getAnimations()) a.currentTime = 0;
  }, []);
  useLayoutEffect(place, [place, value]);
  useEffect(() => {
    const field = input.current as unknown as HTMLInputElement;
    // The letters may only just have loaded, and then they're another width.
    void document.fonts?.ready.then(place);
    document.addEventListener('selectionchange', place);
    for (const e of ['scroll', 'focus', 'blur']) field.addEventListener(e, place);
    return () => {
      document.removeEventListener('selectionchange', place);
      for (const e of ['scroll', 'focus', 'blur']) field.removeEventListener(e, place);
    };
  }, [place]);
  return (
    <View>
      <TextInput
        ref={input}
        autoFocus
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor="rgba(255,255,255,0.62)"
        onKeyPress={onKey as never}
        blurOnSubmit={false}
        autoCorrect={false}
        autoCapitalize="none"
        spellCheck={false}
        {...({ role: 'combobox', 'aria-label': 'Search', 'aria-expanded': count > 0, 'aria-controls': 'palette-list', 'aria-activedescendant': count ? `palette-${at}` : undefined } as object)}
        style={[styles.letters, styles.input]}
      />
      <Plain ref={before} aria-hidden style={[styles.letters, styles.before]} />
      <View ref={cursor} aria-hidden style={styles.cursor} />
    </View>
  );
}

function Row({ item, n, on, onPoint, onOpen, onPlay }: { item: Item; n: number; on: boolean; onPoint: () => void; onOpen: (own: boolean) => void; onPlay: () => void }) {
  return (
    <View
      {...dom({
        role: 'option',
        id: `palette-${n}`,
        'aria-selected': on,
        // Only by moving the mouse, not when the rows change under it.
        onMouseMove: (e: MouseEvent) => (e.movementX || e.movementY) && onPoint(),
        onMouseDown: (e: MouseEvent) => e.preventDefault(), // the cursor stays in the field
        onClick: (e: MouseEvent) => onOpen(e.metaKey || e.ctrlKey),
        onAuxClick: (e: MouseEvent) => e.button === 1 && onOpen(true),
      })}
      style={[styles.row, noSelect, on && styles.on]}>
      <View style={styles.art}>
        {item.icon()}
      </View>
      <View style={styles.names}>
        <Text numberOfLines={1} style={styles.title}>
          {item.title}
        </Text>
        {item.about ? (
          <Text numberOfLines={1} style={styles.about}>
            {typeof item.about === 'function' ? item.about() : item.about}
          </Text>
        ) : null}
      </View>
      {on && item.play ? (
        <View
          {...dom({
            role: 'button',
            'aria-label': `Play ${item.title}`,
            title: 'Play  ⇧↵',
            onClick: (e: MouseEvent) => {
              e.stopPropagation();
              onPlay();
            },
          })}
          style={styles.play}>
          <Play size={13} color={colors.text} fill={colors.text} />
        </View>
      ) : null}
      <Text style={styles.kind}>{item.kind}</Text>
    </View>
  );
}

// Black glass: what's behind it shines through softly, and light catches its edge. What you type is amber.
const SHEER = 'blur(26px) saturate(1.35) brightness(1.15)';
const BAR = 72;
const SIDE = 32;
const CURSOR = 30;
const styles = StyleSheet.create({
  layer: { position: 'fixed' as 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 950, alignItems: 'center', paddingHorizontal: 20, paddingTop: '17vh' as unknown as number },
  panel: {
    width: '100%',
    maxWidth: 640,
    borderRadius: BAR / 2,
    overflow: 'hidden',
    backgroundImage: 'linear-gradient(180deg, rgba(3,3,4,0.84), rgba(20,20,22,0.76) 72px)',
    backdropFilter: SHEER,
    WebkitBackdropFilter: SHEER,
    boxShadow: '0 0 0 0.5px rgba(0,0,0,0.7), inset 0 0 0 0.5px rgba(255,255,255,0.12), inset 0 1px 0.5px rgba(255,255,255,0.13), inset 0 -1px 0.5px rgba(255,255,255,0.2), 0 28px 80px rgba(0,0,0,0.6)',
    animationKeyframes: { from: { opacity: 0 } },
    animationDuration: '90ms',
  } as object,
  letters: { fontFamily: fonts.regular, fontSize: 25, letterSpacing: -0.4, color: colors.on },
  input: { height: BAR, paddingHorizontal: SIDE, backgroundColor: 'transparent', borderWidth: 0, outlineStyle: 'none', caretColor: 'transparent' } as object,
  /** What's before the cursor, unseen: its width is where the cursor goes. */
  before: { position: 'absolute', top: 0, left: 0, whiteSpace: 'pre', visibility: 'hidden', pointerEvents: 'none' } as object,
  cursor: {
    position: 'absolute',
    left: SIDE - 1,
    top: (BAR - CURSOR) / 2,
    width: 2,
    height: CURSOR,
    borderRadius: 1,
    pointerEvents: 'none',
    backgroundColor: '#FFE0A3',
    boxShadow: `0 0 4px ${colors.on}D9, 0 0 13px ${colors.on}80`,
    animationKeyframes: { '0%, 50%': { opacity: 1 }, '62%, 88%': { opacity: 0 }, '100%': { opacity: 1 } },
    animationDuration: '1150ms',
    animationIterationCount: 'infinite',
  } as object,
  list: { maxHeight: ROW * FIT + 9, paddingHorizontal: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW, paddingHorizontal: 15, borderRadius: 20, cursor: 'default' as 'auto' },
  on: { backgroundColor: 'rgba(255,255,255,0.11)' },
  art: { width: ART, height: ART, alignItems: 'center', justifyContent: 'center' },
  names: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 9 },
  title: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 14.5, color: colors.text },
  about: { flexShrink: 3, fontFamily: fonts.regular, fontSize: 13, color: 'rgba(255,255,255,0.45)' },
  kind: { fontSize: 12, color: 'rgba(255,255,255,0.42)' },
  play: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', paddingLeft: 1, backgroundColor: 'rgba(255,255,255,0.14)' },
  nothing: { paddingHorizontal: SIDE, paddingBottom: 24, fontSize: 13.5, color: 'rgba(255,255,255,0.5)' },
});

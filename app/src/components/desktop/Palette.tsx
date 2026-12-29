// One search bar over everything (⌘K, or the magnifier in the sidebar): type to find a song, a page or something to
// do. Only the bar until there's something typed. (⌘F searches the list that's on screen.)
import { type Collection, producersOf, type Track, TRACK_STATUSES, versionFile } from '@shared/types';
import { AudioLines, Folder, FolderPlus, History, Layers, Library, ListTodo, PanelLeft, PanelTop, Pause, Play, Plus, Settings, Shuffle, SkipBack, SkipForward, Tag as TagIcon, Trash2 } from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { isDesktop, modKey, shiftKeys } from '@/lib/desktop';
import { isPhoneBrowser } from '@/lib/device';
import { recentlyPlayed } from '@/lib/history';
import { trackById, useLibrary, useStemSuggestions } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { CollectionCover, createCollection, playCollection } from '../collections';
import { Cover } from '../Cover';
import { ListenIcon } from '../ListenIcon';
import { Text } from '../primitives';
import { queueKeys, toggleQueue } from '../queue';
import { QueueIcon } from '../QueueIcon';
import { StatusIcon } from '../StatusIcon';
import { createTag } from '../TagManager';
import { dom, noSelect } from './dom';
import { closePalette, usePalette } from './paletteStore';
import { goTo, importFiles, playAllSongs, playRecent, playStatus, playTag } from './Sidebar';
import { tabBarKeys } from './TabBar';
import { openListening, openTrackInNewTab, toggleSidebar, toggleTabBar, trackIdOf, useTabs } from './tabs';

/** How many it lists; about this many fit without scrolling. */
const MAX = 40;
const FIT = 8;
const ROW = 46;
const ART = 30;

interface Item {
  key: string;
  title: string;
  /** Beside the title. */
  about?: string;
  /** At the right: what it is, or its keys. */
  kind: string;
  /** Also found by these. */
  words?: string;
  /** The song it's a stem of. With only that typed, the song will do. */
  of?: string;
  /** Goes before others that match as well. */
  weight: number;
  icon: () => ReactNode;
  /** A page. A song's has a tab of its own. */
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
    words: [of?.title, t.artist, t.album, producersOf(t).join(' '), t.currentVersion && versionFile(t.currentVersion)].filter(Boolean).join(' '),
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
      ...(isDesktop ? [page('/files', 'Files', Folder, 'export folder finder')] : []),
      page('/todo', 'To-do', ListTodo, 'todo tasks notes list'),
      page('/recent', 'Recently played', History, 'history last', playRecent),
      page('/editor', 'Editor', AudioLines, 'cut trim chop arrange'),
      ...(unsorted ? [page('/review', 'Unsorted', Layers, 'stems review')] : []),
      page('/deleted', 'Recently deleted', Trash2, 'trash bin restore'),
    ];
    const items = [
      ...tracks.map((t) => songItem(t)),
      ...stems.map((t) => songItem(t)),
      // Only songs have tabs.
      ...(tab ? [] : collections.map(collectionItem)),
      ...(tab ? [] : places),
      ...(tab ? [] : TRACK_STATUSES).map((s): Item => ({ key: s.id, title: s.label, kind: 'Status', weight: 5, icon: () => <StatusIcon status={s.id} size={18} />, path: `/status/${s.id}`, play: () => playStatus(s.id) })),
      ...(tab ? [] : tags).map((t): Item => ({ key: t.id, title: t.name, kind: 'Tag', weight: 5, icon: () => <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.color }} />, path: `/tag/${t.id}`, play: () => playTag(t.id) })),
      ...(tab ? [] : deeds()),
    ];
    return items.map((item) => ({ item, title: plain(item.title), words: plain(item.words ?? ''), of: plain(item.of ?? '') }));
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
      .map((x) => ({ item: x.item, score: x.of.includes(typed) && !x.title.includes(typed) ? 0 : fit(x.title, x.words, typed) }))
      .filter((x) => x.score)
      .sort((a, b) => b.score + b.item.weight - a.score - a.item.weight || a.item.title.length - b.item.title.length)
      .slice(0, MAX)
      .map((x) => x.item);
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
    const song = trackIdOf(path);
    if (song && behind) return openTrackInNewTab(song, false, groupId);
    useUi.setState({ settings: null });
    if (song) openTrackInNewTab(song, true, groupId);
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
        <TextInput
          autoFocus
          value={text}
          onChangeText={type}
          placeholder={tab ? 'Open a song in a new tab' : 'Search or do anything'}
          placeholderTextColor={DIM_AMBER}
          onKeyPress={onKey as never}
          blurOnSubmit={false}
          autoCorrect={false}
          autoCapitalize="none"
          spellCheck={false}
          {...({ role: 'combobox', 'aria-label': 'Search', 'aria-expanded': found.length > 0, 'aria-controls': 'palette-list', 'aria-activedescendant': found.length ? `palette-${at}` : undefined } as object)}
          style={[styles.input, { outlineStyle: 'none', caretColor: colors.on } as object]}
        />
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
            {item.about}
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

// Almost black glass with amber in it, so it's Pocket's own and not a copy of the Mac's.
const SHEER = 'blur(40px) saturate(1.5)';
const DIM_AMBER = `${colors.on}80`;
const styles = StyleSheet.create({
  layer: { position: 'fixed' as 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 950, alignItems: 'center', paddingHorizontal: 20, paddingTop: '17vh' as unknown as number },
  panel: {
    width: '100%',
    maxWidth: 640,
    borderRadius: 29,
    overflow: 'hidden',
    backgroundColor: 'rgba(7,7,8,0.8)',
    backdropFilter: SHEER,
    WebkitBackdropFilter: SHEER,
    boxShadow: '0 0 0 0.5px rgba(0,0,0,0.6), inset 0 0 0 1px rgba(255,255,255,0.09), 0 28px 80px rgba(0,0,0,0.6)',
    animationKeyframes: { from: { opacity: 0 } },
    animationDuration: '90ms',
  } as object,
  input: { height: 58, paddingHorizontal: 24, fontFamily: fonts.regular, fontSize: 22, letterSpacing: -0.3, color: colors.on, backgroundColor: 'transparent', borderWidth: 0 },
  list: { maxHeight: ROW * FIT + 9, paddingHorizontal: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, height: ROW, paddingHorizontal: 13, borderRadius: 14, cursor: 'default' as 'auto' },
  on: { backgroundColor: 'rgba(255,255,255,0.11)' },
  art: { width: ART, height: ART, alignItems: 'center', justifyContent: 'center' },
  names: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 9 },
  title: { flexShrink: 1, fontFamily: fonts.medium, fontSize: 14.5, color: colors.text },
  about: { flexShrink: 3, fontFamily: fonts.regular, fontSize: 13, color: 'rgba(255,255,255,0.45)' },
  kind: { fontSize: 12, color: 'rgba(255,255,255,0.42)' },
  play: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', paddingLeft: 1, backgroundColor: 'rgba(255,255,255,0.14)' },
  nothing: { paddingHorizontal: 24, paddingBottom: 20, fontSize: 13.5, color: 'rgba(255,255,255,0.5)' },
});

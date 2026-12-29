// Settings on desktop and in the browser: a window over the app, sections on the left, their settings on the right.
// (The phone has pages instead: app/(app)/(tabs)/profile.tsx and app/(app)/settings.tsx.)
import { router } from 'expo-router';
import { ChevronDown, CirclePlay, CircleUser, FolderSync, HardDrive, Info, Search, SlidersHorizontal, X } from 'lucide-react-native';
import { type ReactNode, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { AppIconPicker } from '@/components/AppIconPicker';
import { Avatar } from '@/components/Cover';
import { UPLOAD_TO_LABELS } from '@/components/localSongs';
import { openPassword, passwordLabel } from '@/components/PasswordSheet';
import { Button, Field, IconButton, Text } from '@/components/primitives';
import { useSeekStyle } from '@/components/seekStyle';
import { askToSignOut, fmtBytes, renameMe, REPEAT_OPTIONS, storageOf } from '@/components/settingsActions';
import { setSpelling, type Spelling, useSpelling } from '@/components/tempoKeyFilter';
import { API_URL } from '@/lib/api';
import { isDesktop, isMacDesktop, loadBackground, setBackground, useBackground } from '@/lib/desktop';
import { askAboutExisting, chooseWatchFolder, clearWatchFolder, useWatcher } from '@/lib/exportWatcher';
import { inMenu, type Sort, SORT_LABEL, sortChoices, useSort } from '@/lib/libraryView';
import { useOutbox } from '@/lib/outbox';
import { thisDevice, type UploadTo, useUploadTo } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { useLibrary } from '@/stores/library';
import { type RepeatMode, usePlayer } from '@/stores/player';
import { type SettingsSection, ui, useUi } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom, noSelect } from './dom';

interface Item {
  label: string;
  description?: string;
  /** Other words to find it by. */
  words?: string;
  icon?: ReactNode;
  /** What's on the right: text, or a control. */
  control?: ReactNode;
  error?: string | null;
}

interface Section {
  id: SettingsSection;
  group: string;
  label: string;
  icon: typeof Info;
  cards: { title?: string; items: Item[] }[];
}

const close = () => useUi.setState({ settings: null });

function useSections(): Section[] {
  const user = useAuth((s) => s.user);
  const tracks = useLibrary((s) => s.tracks);
  const waiting = useOutbox((s) => s.waiting);
  const watcher = useWatcher();
  const background = useBackground();
  const seek = useSeekStyle();
  const upload = useUploadTo();
  const sort = useSort();
  const spelling = useSpelling((s) => s.spelling);
  const repeat = usePlayer((s) => s.repeat);
  const stay = usePlayer((s) => s.stayOnTrack);
  const follow = usePlayer((s) => s.followPlayback);
  const storage = storageOf(tracks);

  const general: Section = {
    id: 'general',
    group: 'Preferences',
    label: 'General',
    icon: SlidersHorizontal,
    cards: [
      {
        title: 'Library',
        items: [
          {
            label: 'Sort songs by',
            description: 'Collections keep their own order.',
            words: 'order newest oldest name default',
            control: <Select<Sort> label="Sort songs by" value={inMenu(sort.sort)} options={sortChoices(sort.sort).map((id) => ({ id, label: SORT_LABEL[id] }))} onChange={sort.set} />,
          },
          {
            label: 'Black keys in the key filter',
            words: 'sharps flats notes music spelling',
            control: (
              <Select<Spelling>
                label="Black keys in the key filter"
                value={spelling}
                options={[
                  { id: 'sharps', label: 'Sharps (C#, F#)' },
                  { id: 'flats', label: 'Flats (Db, Gb)' },
                ]}
                onChange={setSpelling}
              />
            ),
          },
          {
            label: 'Add new songs to',
            description: `Songs kept only ${isDesktop ? 'on' : 'in'} ${thisDevice} don’t play on your other devices and can’t be shared.`,
            words: 'upload cloud local device import',
            control: (
              <Select<UploadTo>
                label="Add new songs to"
                value={upload.to}
                options={(['cloud', 'device', 'ask'] as const).map((id) => ({ id, label: UPLOAD_TO_LABELS[id] }))}
                onChange={upload.set}
              />
            ),
          },
        ],
      },
      ...(isDesktop
        ? [
            {
              title: 'Startup and background',
              items: [
                {
                  label: 'Open Pocket when you log in',
                  description: background.keepRunning ? 'It starts quietly, without opening its window.' : undefined,
                  words: 'startup launch start boot automatically login',
                  control: <Toggle label="Open Pocket when you log in" on={background.openAtLogin} onChange={(on) => void setBackground({ openAtLogin: on })} />,
                },
                {
                  label: 'Keep running when the window is closed',
                  description: `Music keeps playing and new exports keep uploading. Get the window back from the ${isMacDesktop ? 'Dock' : 'Pocket icon by the clock'}, and quit there too.`,
                  words: 'background close quit tray dock minimize',
                  control: <Toggle label="Keep running when the window is closed" on={background.keepRunning} onChange={(on) => void setBackground({ keepRunning: on })} />,
                },
              ],
            },
          ]
        : []),
      ...(isDesktop
        ? [{ title: 'Appearance', items: [{ label: 'App icon', description: 'In the Dock or taskbar.', words: 'dark light logo', control: <AppIconPicker bare /> }] }]
        : []),
    ],
  };

  const playback: Section = {
    id: 'playback',
    group: 'Preferences',
    label: 'Playback',
    icon: CirclePlay,
    cards: [
      {
        items: [
          {
            label: 'When a song ends',
            words: 'next stay stop autoplay continue',
            control: (
              <Select<'next' | 'stay'>
                label="When a song ends"
                value={stay ? 'stay' : 'next'}
                options={[
                  { id: 'next', label: 'Play the next one' },
                  { id: 'stay', label: 'Stay on that song' },
                ]}
                onChange={(id) => (id === 'stay') !== stay && usePlayer.getState().toggleStayOnTrack()}
              />
            ),
          },
          { label: 'Repeat', words: 'loop again', control: <Select<RepeatMode> label="Repeat" value={repeat} options={REPEAT_OPTIONS} onChange={usePlayer.getState().setRepeat} /> },
          {
            label: 'Follow the playing song',
            description: 'An open song page switches to whatever is playing.',
            words: 'tab page track',
            control: <Toggle label="Follow the playing song" on={follow} onChange={() => usePlayer.getState().toggleFollowPlayback()} />,
          },
          {
            label: 'Show waveform on songs',
            description: 'Off shows a plain line you can drag instead.',
            words: 'seek line progress player',
            control: <Toggle label="Show waveform on songs" on={seek.style === 'waveform'} onChange={(on) => seek.set(on ? 'waveform' : 'line')} />,
          },
        ],
      },
    ],
  };

  const folder: Section = {
    id: 'export',
    group: 'Preferences',
    label: 'Export folder',
    icon: FolderSync,
    cards: [
      {
        items: [
          {
            label: watcher.folder ? 'Folder' : 'Watch an export folder',
            description: watcher.folder ?? 'Pick the folder FL Studio renders to. New exports in it, and in the folders inside it, upload by themselves.',
            words: 'watch fl studio render bounce export',
            error: watcher.error,
            control: <Button hint="Choose the folder you export to" title={watcher.folder ? 'Change' : 'Choose folder'} variant={watcher.folder ? 'secondary' : 'primary'} onPress={() => void chooseWatchFolder()} />,
          },
          ...(watcher.folder
            ? [
                {
                  label: 'Upload',
                  description: 'The same name in the same folder becomes a new version. The same name in another folder is a song of its own.',
                  words: 'watch existing new exports',
                  control: (
                    <Dropdown
                      label="Choose what to upload"
                      value={watcher.mode === 'all' ? 'Everything in the folder' : 'New exports only'}
                      onPress={() => void askAboutExisting(true)}
                    />
                  ),
                },
                {
                  label: 'Status',
                  description: watcher.active ? 'Watching for new exports.' : watcher.error ? 'Not watching.' : 'Paused.',
                  words: 'watch stop',
                  control: <Button title="Stop watching" hint="New exports aren’t added any more" variant="secondary" onPress={clearWatchFolder} />,
                },
              ]
            : []),
        ],
      },
    ],
  };

  const library: Section = {
    id: 'storage',
    group: 'Library',
    label: 'Storage',
    icon: HardDrive,
    cards: [
      {
        items: [
          { label: 'Songs', words: 'tracks count', control: String(storage.tracks) },
          { label: 'Cloud storage', words: 'space size used', control: fmtBytes(storage.cloudBytes) },
          ...(storage.here ? [{ label: `Only ${isDesktop ? 'on' : 'in'} ${thisDevice}`, words: 'local', control: `${storage.here} · ${fmtBytes(storage.hereBytes)}` }] : []),
          ...(waiting ? [{ label: 'Waiting to sync', words: 'offline changes', control: `${waiting} ${waiting === 1 ? 'change' : 'changes'}` }] : []),
        ],
      },
      {
        items: [
          {
            label: 'Recently deleted',
            description: 'Deleted songs can be brought back for 30 days.',
            words: 'trash restore undo',
            control: (
              <Button
                title="Open"
                variant="secondary"
                onPress={() => {
                  close();
                  router.push('/deleted');
                }}
              />
            ),
          },
        ],
      },
    ],
  };

  const account: Section = {
    id: 'profile',
    group: 'Account',
    label: 'Profile',
    icon: CircleUser,
    cards: [
      {
        items: [
          {
            label: user?.displayName ?? '',
            description: user?.email ?? (user?.hasApple ? 'Signed in with Apple' : undefined),
            words: 'display name email rename',
            icon: <Avatar name={user?.displayName ?? ''} size={36} />,
            control: <Button title="Rename" hint="Change your name" variant="secondary" onPress={() => void renameMe()} />,
          },
          {
            label: 'Password',
            description: user?.hasPassword === false ? 'You sign in with Apple' : undefined,
            words: 'change reset forgot security',
            control: <Button title={passwordLabel(user?.hasPassword)} variant="secondary" onPress={openPassword} />,
          },
        ],
      },
      { items: [{ label: `Sign out of ${thisDevice}`, words: 'log out logout', control: <Button title="Sign out" hint="Your songs stay in your account" variant="secondary" onPress={() => void askToSignOut()} /> }] },
    ],
  };

  const about: Section = {
    id: 'about',
    group: 'Account',
    label: 'About',
    icon: Info,
    cards: [
      {
        items: [
          { label: 'App', words: 'platform version', control: isDesktop ? 'Desktop' : 'Web' },
          { label: 'Server', words: 'address url', control: API_URL.replace(/^https?:\/\//, '') || window.location.host },
          { label: 'Pocket on your iPhone', description: 'Songs you add here show up there right away, and play offline once downloaded.', words: 'phone ios offline download' },
        ],
      },
    ],
  };

  return [general, playback, ...(isDesktop ? [folder] : []), library, account, about];
}

export function SettingsWindow() {
  const open = useUi((s) => s.settings);
  return open ? <Window open={open} /> : null;
}

function Window({ open }: { open: SettingsSection }) {
  const { width, height } = useWindowDimensions();
  const sections = useSections();
  // Read again each time: the login item can also be turned off in the system's own settings.
  useEffect(() => void loadBackground().catch(() => {}), []);
  const [query, setQuery] = useState('');
  const narrow = width < 680;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  const found = words.length
    ? sections
        .map((s) => {
          const hit = (i: Item, title = '') => words.every((w) => `${i.label} ${i.description ?? ''} ${i.words ?? ''} ${title} ${s.label}`.toLowerCase().includes(w));
          return { ...s, cards: s.cards.map((c) => ({ ...c, title: undefined, items: c.items.filter((i) => hit(i, c.title)) })).filter((c) => c.items.length) };
        })
        .filter((s) => s.cards.length)
    : null;
  const section = sections.find((s) => s.id === open) ?? sections[0]!;
  const go = (id: SettingsSection) => {
    setQuery('');
    useUi.setState({ settings: id });
  };

  const search = (
    <View style={[styles.search, narrow && { flex: 1 }]}>
      <Search size={13} color={colors.textFaint} strokeWidth={2} style={styles.searchIcon} />
      <Field value={query} onChangeText={setQuery} placeholder="Search…" accessibilityLabel="Search settings" style={styles.searchField} />
      {query ? (
        <View style={styles.searchClear}>
          <IconButton label="Clear search" size={22} onPress={() => setQuery('')}>
            <X size={11} color={colors.textDim} />
          </IconButton>
        </View>
      ) : null}
    </View>
  );
  const nav = (found ?? sections).map((s, i, all) => (
    <View key={s.id}>
      {!narrow && s.group !== all[i - 1]?.group ? <Text style={[styles.navGroup, i > 0 && { marginTop: 16 }]}>{s.group}</Text> : null}
      <NavRow section={s} active={!found && s.id === section.id} compact={narrow} onPress={() => go(s.id)} />
    </View>
  ));
  const x = (
    <IconButton label="Close settings" size={28} onPress={close}>
      <X size={15} color={colors.textDim} strokeWidth={2} />
    </IconButton>
  );

  return (
    <View style={styles.layer}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, fadeIn]} />
      <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close settings" />
      <View pointerEvents="box-none" style={[styles.center, narrow && { padding: 12 }]}>
        <Animated.View
          {...dom({ role: 'dialog', 'aria-modal': true, 'aria-label': 'Settings' })}
          style={[styles.window, { flexDirection: narrow ? 'column' : 'row', height: Math.min(680, height - (narrow ? 24 : 64)) }, popIn]}>
          {narrow ? (
            <View style={styles.top}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {search}
                {x}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 4 }}>
                {nav}
              </ScrollView>
            </View>
          ) : (
            <View style={styles.nav}>
              {search}
              <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 12 }}>
                {nav}
              </ScrollView>
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            <ScrollView key={found ? 'search' : section.id} style={{ flex: 1 }} contentContainerStyle={[styles.page, narrow && { paddingHorizontal: 16, paddingTop: 16 }]}>
              <Text style={styles.title}>{found ? (found.length ? 'Results' : 'No settings found') : section.label}</Text>
              {(found ?? [section]).map((s) => (
                <View key={s.id} style={{ gap: 20 }}>
                  {found ? <Text style={[styles.cardTitle, { marginBottom: -10 }]}>{s.label}</Text> : null}
                  {s.cards.map((c, i) => (
                    <View key={i} style={{ gap: 10 }}>
                      {c.title ? <Text style={styles.cardTitle}>{c.title}</Text> : null}
                      <View style={styles.card}>
                        {c.items.map((item, n) => (
                          <Row key={n} item={item} first={n === 0} />
                        ))}
                      </View>
                    </View>
                  ))}
                </View>
              ))}
            </ScrollView>
            {narrow ? null : <View style={styles.x}>{x}</View>}
          </View>
        </Animated.View>
      </View>
    </View>
  );
}

const SECTION_HINTS: Record<SettingsSection, string> = {
  general: 'Sorting, new songs, startup and the app icon',
  playback: 'What happens when a song ends, repeat and seeking',
  export: 'The folder new songs are added from',
  storage: 'How much space your songs take',
  profile: 'Your name, password and signing out',
  about: 'Version and other details',
};

function NavRow({ section, active, compact, onPress }: { section: Section; active: boolean; compact: boolean; onPress: () => void }) {
  const Icon = section.icon;
  return (
    <Pressable
      onPress={onPress}
      accessibilityState={{ selected: active }}
      {...dom({ title: SECTION_HINTS[section.id] })}
      style={({ hovered }: { hovered?: boolean }) => [
        styles.navRow,
        compact && { height: 28, paddingRight: 11 },
        active ? { backgroundColor: ACTIVE } : hovered ? { backgroundColor: HOVER } : null,
      ]}>
      <Icon size={14} color={active ? colors.text : colors.textDim} strokeWidth={1.9} />
      <Text numberOfLines={1} style={[noSelect, { fontFamily: fonts.medium, fontSize: 13, color: active ? colors.text : colors.textDim }]}>
        {section.label}
      </Text>
    </Pressable>
  );
}

function Row({ item, first }: { item: Item; first: boolean }) {
  return (
    <View style={[styles.row, !first && styles.line]}>
      {item.icon}
      <View style={styles.rowText}>
        <Text style={{ fontFamily: fonts.medium, fontSize: 13.5, color: colors.text }}>{item.label}</Text>
        {item.description ? <Text style={styles.description}>{item.description}</Text> : null}
        {item.error ? <Text style={[styles.description, { color: colors.danger }]}>{item.error}</Text> : null}
      </View>
      {typeof item.control === 'string' ? <Text style={{ fontSize: 13, color: colors.textDim, flexShrink: 1 }}>{item.control}</Text> : item.control}
    </View>
  );
}

/** A button that shows the current choice; its menu opens right under it. */
function Dropdown({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={`${label}: ${value}`}
      {...dom({ dataSet: { menuAnchor: 'right' }, 'aria-haspopup': 'menu' })}
      style={({ hovered }: { hovered?: boolean }) => [styles.dropdown, hovered && { backgroundColor: '#2A2A2F' }]}>
      <Text numberOfLines={1} style={[noSelect, { fontFamily: fonts.medium, fontSize: 12.5, color: colors.text }]}>
        {value}
      </Text>
      <ChevronDown size={13} color={colors.textDim} strokeWidth={2} />
    </Pressable>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <Dropdown
      label={label}
      value={options.find((o) => o.id === value)?.label ?? ''}
      onPress={() => ui.actions({ actions: options.map((o) => ({ label: o.label, selected: o.id === value, onPress: () => onChange(o.id) })) })}
    />
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Pressable
      onPress={() => onChange(!on)}
      {...dom({ role: 'switch', 'aria-checked': on, 'aria-label': label })}
      style={[styles.toggle, { backgroundColor: on ? '#34C759' : '#3A3A40' }]}>
      <View style={[styles.knob, { transform: [{ translateX: on ? 14 : 0 }] }]} />
    </Pressable>
  );
}

const popIn = {
  animationName: { from: { opacity: 0, transform: [{ scale: 0.98 }] }, to: { opacity: 1, transform: [{ scale: 1 }] } },
  animationDuration: '140ms',
  animationTimingFunction: 'ease-out',
} as const;
const fadeIn = { animationName: { from: { opacity: 0 }, to: { opacity: 1 } }, animationDuration: '120ms' } as const;

const LINE = '#26262B';
const ACTIVE = '#232327';
const HOVER = '#19191C';
const styles = StyleSheet.create({
  // Under the dialogs (1000), so a menu or question opened from here shows on top.
  layer: { position: 'fixed' as 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 900 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.55)' },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: 32 },
  window: {
    width: '100%',
    maxWidth: 940,
    backgroundColor: '#111113',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#34343A',
    boxShadow: '0 32px 90px rgba(0,0,0,0.65)',
    overflow: 'hidden',
  },
  nav: { width: 216, padding: 12, gap: 14, backgroundColor: '#0B0B0D', borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: LINE },
  top: { padding: 12, gap: 10, backgroundColor: '#0B0B0D', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: LINE },
  search: { justifyContent: 'center' },
  searchIcon: { position: 'absolute', left: 11, zIndex: 1, pointerEvents: 'none' },
  searchField: { height: 32, borderRadius: 16, paddingLeft: 31, paddingRight: 30, backgroundColor: '#17171A', borderColor: LINE },
  searchClear: { position: 'absolute', right: 5 },
  navGroup: { fontFamily: fonts.medium, fontSize: 11.5, color: colors.textFaint, paddingHorizontal: 9, marginBottom: 4 },
  navRow: { height: 30, flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 9, borderRadius: 7, marginBottom: 1, cursor: 'default' as 'auto' },
  page: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: 32, paddingTop: 44, paddingBottom: 40, gap: 20 },
  title: { fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.5, color: colors.text, marginBottom: 2 },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 14, letterSpacing: -0.2, color: colors.text, marginTop: 6 },
  card: { backgroundColor: '#18181B', borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: LINE },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 52, paddingHorizontal: 16, paddingVertical: 11 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: LINE },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  description: { fontSize: 12.5, lineHeight: 17, color: colors.textDim, overflowWrap: 'anywhere' } as object,
  x: { position: 'absolute', top: 12, right: 12 },
  dropdown: {
    height: 30,
    maxWidth: 220,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 11,
    paddingRight: 8,
    borderRadius: 7,
    backgroundColor: colors.surfaceHigh,
    cursor: 'default' as 'auto',
  },
  toggle: { width: 34, height: 20, borderRadius: 10, padding: 2, cursor: 'default' as 'auto', transitionProperty: 'background-color', transitionDuration: '140ms' } as object,
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#FFFFFF', transitionProperty: 'transform', transitionDuration: '140ms' } as object,
});

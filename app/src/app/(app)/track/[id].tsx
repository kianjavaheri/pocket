import { barAt, barText, gridOf, mapTime, snapLoop } from '@shared/bars';
import type { Note, NoteKind, Track, TrackVersion } from '@shared/types';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowUpRight, CalendarDays, Check, ChevronDown, CloudDownload, Layers, Link2, ListFilter, ListTodo, MessageCircle, Metronome, MessageSquarePlus, MoreHorizontal, Pause, Pencil, Play, Plus, Share, SkipBack, SkipForward, Tag as TagIcon, Trash2, Upload } from 'lucide-react-native';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, type LongPressGesture, ScrollView as GHScrollView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openStemActions, openTagPicker, openTrackActions, renameTrack, saveTrackTitle, shareLink, uploadNewVersion, withStems } from '@/components/actions';
import { Chip } from '@/components/Chip';
import { BarRuler } from '@/components/BarRuler';
import { useBarsShown } from '@/components/barsShown';
import { DownloadButton } from '@/components/DownloadControl';
import { useGlide } from '@/components/glide';
import { GeneralNotes } from '@/components/GeneralNotes';
import { Avatar, Cover } from '@/components/Cover';
import { DialogHost, Toast } from '@/components/Sheet';
import { type SheetDrive, useSheetDismiss } from '@/components/sheetDismiss';
import { ShuffleButton } from '@/components/ShuffleButton';
import { COVER_RADIUS, REVIEW_COVER_TOP, reviewCoverSize, type SongFlight, useLanded } from '@/components/SongFlight';
import { ProducerPill } from '@/components/ProducerPill';
import { openProducers, producerText } from '@/components/producers';
import { openCoverMenu, openSongInfo, useCoverBusy } from '@/components/SongInfo';
import { dom } from '@/components/desktop/dom';
import { ListenPage } from '@/components/desktop/ListenPage';
import { setTabView, useSongView } from '@/components/desktop/songView';
import { followTrackInActiveTab } from '@/components/desktop/tabs';
import { Button, Field, IconButton, Text, Touchable } from '@/components/primitives';
import { openTrack, playStems, splitVersion } from '@/components/stems';
import { ABPill, BarsButton, InfoButton, LoopButton, openTempoKeyMenu, StatusPill, TempoKey } from '@/components/trackBits';
import { KEPT, toastDeleted } from '@/components/trash';
import { ViewSwitch } from '@/components/ViewSwitch';
import { type WaveMark, Waveform } from '@/components/Waveform';
import { api, ApiError } from '@/lib/api';
import { isPhoneBrowser } from '@/lib/device';
import { fillBars } from '@/lib/fileBars';
import { useLive } from '@/lib/live';
import { isLocalId } from '@/lib/localLibrary';
import { useAuth } from '@/stores/auth';
import { findTrack, useLibrary, useStems, useTrackById } from '@/stores/library';
import { keepVersion, prefetchVersion, useFollowPlayback, usePlayer } from '@/stores/player';
import { useTodos } from '@/stores/todos';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';

const web = Platform.OS === 'web';
const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
/** "Added Dec 3, 2026", plus when the current version landed if that was another day. */
const dates = (t: Track) => {
  const added = fmtDate(t.createdAt);
  const latest = t.currentVersion ? fmtDate(t.currentVersion.createdAt) : added;
  return latest === added ? `Added ${added}` : `Added ${added} · Updated ${latest}`;
};
const fmtSize = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;

export default function TrackScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTrack(id);
  const followPlayback = usePlayer((s) => s.followPlayback);
  useFollowPlayback(web ? null : id, (next) => router.setParams({ id: next }));
  // Desktop: when "Follow playing song" is on, any track change updates this tab in place.
  useEffect(() => {
    if (!web || !followPlayback) return;
    return usePlayer.subscribe((s, prev) => {
      const now = s.queue[s.index]?.trackId;
      const before = prev.queue[prev.index]?.trackId;
      // Not when the last song is put back as Pocket opens: that isn't playing.
      if (now && now !== before && now !== id && (s.playing || s.buffering)) followTrackInActiveTab(now);
    });
  }, [followPlayback, id]);
  if (!t.track) {
    return (
      <View style={[styles.screen, { alignItems: 'center', justifyContent: 'center' }]}>
        <Text variant="caption">This track was deleted.</Text>
      </View>
    );
  }
  return web ? isPhoneBrowser ? <DesktopTrack key={id} {...t} track={t.track} /> : <DesktopSong {...t} track={t.track} /> : <MobileTrack {...t} track={t.track} />;
}

/** Interactive iOS Track sheet content, mounted inside TrackSheetOverlay for finger-driven swipe-up. */
export function MobileTrackView({ id, onClose, active = true, quiet, sheet, flight }: { id: string; onClose: () => void; active?: boolean; /** Out of sight: it doesn't follow the song. */ quiet?: boolean; sheet?: SheetDrive; flight?: SongFlight }) {
  const t = useTrack(id, onClose, quiet);
  // The song went away while it was open (deleted elsewhere, folded into another): an empty sheet would block the app.
  const gone = active && !t.track;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!t.track) return null;
  return <MobileTrack {...t} track={t.track} onClose={onClose} active={active} sheet={sheet} flight={flight} />;
}

// ---------------------------------------------------------------- data

/** Keep the To-do tab in step with edits made here. */
const syncTodos = () => {
  if (useTodos.getState().loaded) void useTodos.getState().refresh();
};

function useTrack(id: string, onDeleted?: () => void, quiet?: boolean) {
  const track = useLibrary((s) => findTrack(s, id));
  const item = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === id);
  const buffering = usePlayer((s) => s.buffering && s.queue[s.index]?.trackId === id);
  /** Where the song is right now. The page doesn't follow it: drawn anew five times a second, everything on it would lag. */
  const position = () => {
    const s = usePlayer.getState();
    return s.queue[s.index]?.trackId === id ? s.position : 0;
  };
  const playerDuration = usePlayer((s) => (s.queue[s.index]?.trackId === id ? s.duration : 0));

  const [allVersions, setVersions] = useState<TrackVersion[]>([]);
  const [allNotes, setNotes] = useState<Note[]>([]);
  const [noteFilter, setNoteFilter] = useState(ALL_NOTES);
  /** Note being edited inline (desktop). */
  const [editing, setEditing] = useState<string | null>(null);
  /** The version A/B flips to: whichever one you came from. */
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const loop = usePlayer((s) => (s.loop?.trackId === id ? s.loop : null));
  // The phone's sheet stays mounted and moves from song to song: never show the last song's
  // versions or notes under this one while its own are on the way.
  const [shownId, setShownId] = useState(id);
  if (shownId !== id) {
    setShownId(id);
    setVersions([]);
    setNotes([]);
    setNoteFilter(ALL_NOTES);
    setEditing(null);
    setPartnerId(null);
  }

  const versionCount = track?.versionCount;
  const currentId = track?.currentVersion?.id;
  const liveTick = useLive((s) => s.tick); // another device changed something
  useEffect(() => {
    if (!id) return;
    let alive = true;
    Promise.all([api.versions(id), api.notes(id)])
      .then(([v, n]) => {
        if (!alive) return;
        setVersions(v);
        setNotes(n);
      })
      .catch(() => {}); // offline — show what we have
    return () => {
      alive = false;
    };
  }, [id, versionCount, currentId, liveTick]);

  // Offline (or still loading): at least the version we know about.
  const versions = allVersions.length || !track?.currentVersion ? allVersions : [track.currentVersion];

  // Tempo and sections written in the files, for every version: switching needs both sides.
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const v of allVersions) {
        if (!alive) return;
        const read = await fillBars(id, v);
        if (!read) continue;
        keepVersion(id, read);
        setVersions((p) => p.map((x) => (x.id === read.id ? { ...x, bars: read.bars, bpm: read.bpm } : x)));
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, allVersions]);

  const playingVersion = item?.version ?? track?.currentVersion ?? undefined;
  const grid = useMemo(() => gridOf(playingVersion), [playingVersion]);
  const barsOn = useBarsShown((s) => s.on);
  // A note made on another version sits at the same bar in this one.
  const noteAt = (n: Note, ms: number) => {
    const from = n.versionId && n.versionId !== playingVersion?.id ? versions.find((v) => v.id === n.versionId) : undefined;
    return from ? Math.round(mapTime(ms / 1000, from, playingVersion) * 1000) : ms;
  };
  const songNotes = allNotes.filter((n) => n.trackId === id);
  const notes = songNotes
    .filter((n) => passes(n, noteFilter))
    .map((n) => ({ ...n, atMs: noteAt(n, n.atMs), endMs: n.endMs != null ? noteAt(n, n.endMs) : null }))
    .sort((a, b) => a.atMs - b.atMs);
  const duration = playerDuration || (playingVersion?.durationMs ?? 0) / 1000;

  const playPause = () => {
    if (!track) return;
    if (item) usePlayer.getState().toggle();
    else void usePlayer.getState().playTracks([track.id]);
  };

  const seek = (f: number) => {
    if (!track) return;
    if (item) usePlayer.getState().seek(f * duration);
    else if (track.currentVersion) void usePlayer.getState().playVersion(track.id, track.currentVersion, f * ((track.currentVersion.durationMs ?? 0) / 1000));
  };

  // Keep the playhead when switching versions (on the same bar, if the intro changed) — makes A/B-ing two mixes easy.
  const playVersion = (v: TrackVersion) => {
    if (!track) return;
    if (playingVersion && playingVersion.id !== v.id) setPartnerId(playingVersion.id);
    void usePlayer.getState().playVersion(track.id, v, item ? mapTime(position(), playingVersion, v) : 0);
  };

  const sorted = [...versions].sort((a, b) => a.versionNumber - b.versionNumber);
  const abPartner =
    versions.length > 1 && playingVersion
      ? (versions.find((v) => v.id === partnerId && v.id !== playingVersion.id) ??
        sorted.filter((v) => v.versionNumber < playingVersion.versionNumber).pop() ??
        sorted.find((v) => v.versionNumber > playingVersion.versionNumber))
      : undefined;

  // While this track plays, have the A/B partner loaded so the switch is instant.
  const partnerToLoad = item ? abPartner : undefined;
  useEffect(() => prefetchVersion(partnerToLoad), [partnerToLoad]);

  /** Where a new note goes: the loop if one is set (a range note), else the playhead. */
  const noteSpot = (at = position()) => (loop ? { atMs: Math.round(loop.start * 1000), endMs: Math.round(loop.end * 1000) } : { atMs: Math.round(at * 1000), endMs: null });

  /** False when it couldn't be saved. */
  const saveNote = async (body: string, kind: NoteKind, spot = noteSpot()): Promise<boolean> => {
    if (!track) return false;
    try {
      const n = await api.addNote({ trackId: track.id, versionId: playingVersion?.id ?? null, ...spot, body, kind });
      setNotes((prev) => [...prev, n].sort((a, b) => a.atMs - b.atMs));
      // A note you just wrote never disappears behind the filter.
      if (!passes(n, noteFilter)) setNoteFilter(ALL_NOTES);
      syncTodos();
      return true;
    } catch (e) {
      ui.toast(e instanceof ApiError ? e.message : 'Could not save note.');
      return false;
    }
  };

  /** The note as it's saved: the ones on screen may be moved to this version's bars. */
  const saved = (n: Note) => allNotes.find((x) => x.id === n.id) ?? n;

  const patchNote = async (shown: Note, patch: { done?: boolean; kind?: NoteKind; body?: string }) => {
    const n = saved(shown);
    const optimistic = { ...n, ...(patch.kind ? { kind: patch.kind } : {}), ...(patch.body ? { body: patch.body } : {}), ...(patch.done !== undefined ? { doneAt: patch.done ? Date.now() : null } : {}) };
    setNotes((p) => p.map((x) => (x.id === n.id ? optimistic : x)));
    try {
      const now = await api.updateNote(n.id, patch);
      setNotes((p) => p.map((x) => (x.id === n.id ? now : x)));
      syncTodos();
    } catch (e) {
      setNotes((p) => p.map((x) => (x.id === n.id ? n : x)));
      ui.toast(e instanceof ApiError ? e.message : 'Could not save note.');
    }
  };
  const toggleDone = (n: Note) => void patchNote(n, { done: !isDone(n) });

  const onVersionChanged = (v: TrackVersion) => setVersions((p) => p.map((x) => (x.id === v.id ? v : x)));

  const marks: WaveMark[] = duration
    ? notes.map((n) => ({ at: n.atMs / 1000 / duration, end: n.endMs != null ? n.endMs / 1000 / duration : null, color: n.kind === 'todo' ? TODO_COLOR : COMMENT_COLOR, dim: isDone(n) }))
    : [];
  const loopFrac = loop && duration ? { start: loop.start / duration, end: Math.min(1, loop.end / duration) } : null;
  const onLoopChange = (start: number, end: number, final: boolean) => {
    if (!track) return;
    const at = { start: start * duration, end: end * duration };
    const moved = loop && Math.abs(at.start - loop.start) > Math.abs(at.end - loop.end) ? 'start' : 'end';
    usePlayer.getState().setLoop({ trackId: track.id, ...(grid && barsOn ? snapLoop(grid, at, duration, moved) : at) }, !final);
  };
  const markers = playingVersion?.bars?.markers;
  const bars = useMemo(() => ({ grid: barsOn ? grid : null, sections: (markers ?? []).map((m) => m.atMs / 1000).filter((s) => s < duration), duration }), [grid, barsOn, markers, duration]);
  /** "bar 33" when the bars are known, else "1:04". */
  const spanText = (atMs: number, endMs: number | null) => (grid && barsOn ? barText(grid, atMs / 1000, endMs != null ? endMs / 1000 : null) : timeText(atMs, endMs));
  const noteTime = (n: Note) => spanText(n.atMs, n.endMs);

  const deleteNote = async (shown: Note) => {
    const n = saved(shown);
    const ok = await ui.confirm({ title: 'Delete note?', message: n.body, confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    setEditing(null);
    setNotes((p) => p.filter((x) => x.id !== n.id));
    api.deleteNote(n.id).then(syncTodos, () => {
      setNotes((p) => [...p, n].sort((a, b) => a.atMs - b.atMs));
      ui.toast('Could not delete note.');
    });
  };

  const editNote = async (shown: Note, body: string) => {
    const n = saved(shown);
    const next = body.trim();
    if (!next || next === n.body) return;
    setNotes((p) => p.map((x) => (x.id === n.id ? { ...x, body: next } : x)));
    try {
      await api.updateNote(n.id, { body: next });
      syncTodos();
    } catch (e) {
      setNotes((p) => p.map((x) => (x.id === n.id ? n : x)));
      ui.toast(e instanceof ApiError ? e.message : 'Could not save note.');
    }
  };

  const promptEditNote = async (n: Note) => {
    let todo = n.kind === 'todo';
    const toggle = { label: TODO_LABEL, icon: <TodoIcon />, on: todo, onChange: (on: boolean) => void (todo = on) };
    const body = await ui.prompt({ title: `Note at ${noteTime(n)}`, initial: n.body, confirmLabel: 'Save', multiline: true, toggle });
    if (!body) return;
    const kind = todo ? 'todo' : 'comment';
    if (body !== n.body || kind !== n.kind) await patchNote(n, { body, kind });
  };

  const filterMenu = () => {
    const who = (value: NoteFilter['who'], label: string) => ({ label, selected: noteFilter.who === value, onPress: () => setNoteFilter({ ...noteFilter, who: value }) });
    const kind = (value: NoteFilter['kind'], label: string) => ({ label, selected: noteFilter.kind === value, onPress: () => setNoteFilter({ ...noteFilter, kind: value }) });
    ui.actions({
      title: 'Show notes',
      actions: [
        who('all', 'From everyone'),
        who('others', 'From others'),
        who('mine', 'Not from others'),
        { ...kind('all', 'To-dos and comments'), separatorBefore: true },
        kind('todo', 'To-dos'),
        kind('open', 'Unfinished to-dos'),
        kind('comment', 'Comments'),
      ],
    });
  };

  const kindAction = (n: Note, ic: object) =>
    n.kind === 'todo'
      ? { label: 'Not a to-do', icon: <MessageCircle {...ic} />, onPress: () => void patchNote(n, { kind: 'comment' }) }
      : { label: 'Make it a to-do', icon: <ListTodo {...ic} />, onPress: () => void patchNote(n, { kind: 'todo' }) };

  const noteMenu = (n: Note) => {
    const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
    ui.actions({
      title: `Note at ${noteTime(n)}`,
      subtitle: n.body.length > 60 ? `${n.body.slice(0, 60)}…` : n.body,
      actions: [
        { label: 'Edit', icon: <Pencil {...ic} />, onPress: () => void promptEditNote(n) },
        kindAction(n, ic),
        { label: 'Delete', icon: <Trash2 {...ic} color={colors.danger} />, destructive: true, separatorBefore: true, onPress: () => void deleteNote(n) },
      ],
    });
  };

  const noteMenuDesktop = (n: Note) => {
    const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
    ui.actions({
      actions: [
        { label: 'Edit note', icon: <Pencil {...ic} />, onPress: () => setEditing(n.id) },
        kindAction(n, ic),
        { label: 'Delete note', icon: <Trash2 {...ic} color={colors.danger} />, destructive: true, separatorBefore: true, onPress: () => void deleteNote(n) },
      ],
    });
  };

  const versionMenu = (v: TrackVersion) => {
    if (!track) return;
    const isCurrent = v.id === track.currentVersion?.id;
    const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
    ui.actions({
      title: `Version ${v.versionNumber}`,
      subtitle: `${v.filename} · ${fmtSize(v.sizeBytes)}`,
      actions: [
        { label: 'Play this version', icon: <Play {...ic} />, onPress: () => playVersion(v) },
        { label: 'Tempo, key and bars', icon: <Metronome {...ic} />, onPress: () => openTempoKeyMenu(track.id, v, onVersionChanged) },
        ...(isCurrent
          ? []
          : [
              {
                label: 'Make current version',
                icon: <CloudDownload {...ic} />,
                onPress: () => void api.setCurrentVersion(track.id, v.id).then(useLibrary.getState().upsertTrack, (e: Error) => ui.toast(e.message)),
              },
            ]),
        // Filed wrong? Only while another version stays behind to be the song.
        ...(track.versionCount > 1
          ? [
              {
                label: track.parentId ? 'Change to a separate stem' : 'Change to a stem',
                icon: <Layers {...ic} />,
                separatorBefore: true,
                onPress: () => void splitVersion(track, v, 'stem'),
              },
              { label: 'Make its own song', icon: <ArrowUpRight {...ic} />, onPress: () => void splitVersion(track, v, 'song') },
            ]
          : []),
        {
          label: 'Delete version',
          destructive: true,
          separatorBefore: true,
          icon: <Trash2 {...ic} color={colors.danger} />,
          onPress: async () => {
            const ok = await ui.confirm({
              title: `Delete version ${v.versionNumber}?`,
              message: `${track.versionCount === 1 ? `This is the only version, so the whole track${withStems([track.id])} will be deleted. ` : ''}${KEPT}`,
              confirmLabel: 'Delete',
              destructive: true,
            });
            if (!ok) return;
            try {
              const t = await api.deleteVersion(track.id, v.id);
              if (t) useLibrary.getState().upsertTrack(t);
              else {
                useLibrary.getState().removeTrack(track.id);
                if (onDeleted) onDeleted();
                else if (web) router.replace('/');
                else if (router.canGoBack()) router.back();
              }
              toastDeleted(t ? `Deleted version ${v.versionNumber}` : 'Track deleted', [t ? v.id : track.id]);
            } catch (e) {
              ui.toast(e instanceof ApiError ? e.message : 'Could not delete.');
            }
          },
        },
      ],
    });
  };

  return {
    track, item, playing, buffering, quiet, duration, versions, notes, playingVersion, playPause, seek, playVersion, saveNote, deleteNote, editNote,
    promptEditNote, noteMenu, noteMenuDesktop, editing, setEditing, versionMenu, abPartner, loop, noteSpot, toggleDone, onVersionChanged, marks, loopFrac, onLoopChange,
    grid, bars, spanText, noteTime, noteFilter, filterMenu, noteTotal: songNotes.length, showAllNotes: () => setNoteFilter(ALL_NOTES),
  };
}

/** For what has to follow the song. `quiet`: out of sight. */
const usePosition = ({ track, quiet }: TrackData) => usePlayer((s) => (!quiet && s.queue[s.index]?.trackId === track.id ? s.position : 0));

type TrackData = Omit<ReturnType<typeof useTrack>, 'track'> & { track: Track };

// ---------------------------------------------------------------- iPhone sheet

function MobileTrack(
  d: TrackData & {
    onClose?: () => void;
    active?: boolean;
    /** Set when shown in the swipe-up sheet: swiping down anywhere closes it. */
    sheet?: SheetDrive;
    /** In the sheet: the way to the song's other view, the one for listening. */
    flight?: SongFlight;
  },
) {
  const { track, item, playing, buffering, duration, versions, notes, playingVersion, onClose, active = true, sheet, flight } = d;
  const dismiss = useSheetDismiss(sheet);
  /** In the sheet the top has no rubber band (a pull there moves the sheet); the bottom keeps it. */
  const [bounces, setBounces] = useState(false);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const coverBusy = useCoverBusy((s) => s.id === track.id);
  const tags = useLibrary((s) => s.tags);
  const queueLen = usePlayer((s) => s.queue.length);
  const coverSize = reviewCoverSize(width);
  const landed = useLanded(flight, 1);
  const close = onClose ?? (() => (router.canGoBack() ? router.back() : router.replace('/')));

  /** Remembered while this song is open, for adding several in a row. */
  const [asTodo, setAsTodo] = useState(false);
  const addNote = async () => {
    const spot = d.noteSpot();
    let todo = asTodo;
    const toggle = () => ({
      label: TODO_LABEL,
      icon: <TodoIcon />,
      on: todo,
      onChange: (on: boolean) => {
        todo = on;
        setAsTodo(on);
      },
    });
    const kind = () => (todo ? 'todo' : 'comment');
    const body = await ui.prompt({ title: `Note at ${d.spanText(spot.atMs, spot.endMs)}`, placeholder: 'e.g. kick too loud, love this part…', confirmLabel: 'Add', multiline: true, toggle: toggle() });
    if (!body || (await d.saveNote(body, kind(), spot))) return;
    // Not saved (offline?): hand the words back instead of losing them.
    const again = await ui.prompt({ title: 'Not saved yet', initial: body, confirmLabel: 'Try again', multiline: true, toggle: toggle() });
    if (again) await d.saveNote(again, kind(), spot);
  };
  const trackTags = tags.filter((t) => track.tagIds.includes(t.id));

  const scroller = useRef<React.ComponentRef<typeof GHScrollView>>(null);
  const scrolled = useRef(0);
  /** The point being written stays above the keyboard. (Coming up, the keyboard moves the page itself.) */
  const reveal = (row: React.ComponentRef<typeof View>) =>
    row.measureInWindow((_x, y, _w, h) => {
      const top = Keyboard.metrics()?.screenY;
      const under = top ? y + h + 52 - top : 0;
      if (under > 0) scroller.current?.scrollTo({ y: scrolled.current + under, animated: true });
    });
  // Put away with a swipe, or on to Listen: done writing.
  useEffect(() => {
    if (!active) Keyboard.dismiss();
  }, [active]);

  const header = (
    <>
      {/* The sheet has its own bar (SongPages.tsx). */}
      {sheet ? null : (
        <View style={styles.mTop}>
          <IconButton label="Close" onPress={close}>
            <ChevronDown size={26} color={colors.text} strokeWidth={1.7} />
          </IconButton>
          <IconButton label="More options" onPress={() => openTrackActions(track)}>
            <MoreHorizontal size={22} color={colors.text} strokeWidth={1.8} />
          </IconButton>
        </View>
      )}

      <View style={{ alignItems: 'center' }}>
        <Touchable haptics onPress={() => openCoverMenu(track)} accessibilityLabel="Change cover">
          <Animated.View style={landed}>
            <Cover title={track.title} url={track.coverUrl} size={coverSize} radius={COVER_RADIUS} />
            {coverBusy ? (
              <View style={styles.coverBusy}>
                <ActivityIndicator color={colors.text} />
              </View>
            ) : null}
          </Animated.View>
          <CoverPencil flight={flight} />
        </Touchable>
      </View>

      <View style={{ marginTop: 22, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, gap: 8 }}>
          <Touchable onPress={() => void renameTrack(track)} accessibilityLabel="Rename track" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 22, letterSpacing: -0.6, color: colors.text, flexShrink: 1 }} numberOfLines={2}>
              {track.title}
            </Text>
            <Pencil size={14} color={colors.textFaint} strokeWidth={1.8} />
          </Touchable>
          {track.artist ? (
            <Text numberOfLines={1} style={{ fontSize: 15, color: colors.textDim, marginTop: -4 }}>
              {track.artist}
            </Text>
          ) : null}
          {track.producer ? (
            <Touchable onPress={() => openProducers([track.id])} accessibilityLabel={`Produced by ${track.producer}. Change`} hitSlop={6}>
              <Text numberOfLines={1} style={{ fontSize: 14, color: colors.textDim, marginTop: -4 }}>
                {producerText(track)}
              </Text>
            </Touchable>
          ) : null}
          <View style={styles.subline}>
            {track.parentId ? <StemOf track={track} /> : <StatusPill track={track} />}
            {track.versionCount > 1 ? (
              <View style={styles.subline}>
                <Text variant="caption" style={{ fontSize: 14 }}>
                  v{playingVersion?.versionNumber} of {track.versionCount}
                </Text>
                <ABPill partner={d.abPartner} onPress={() => d.abPartner && d.playVersion(d.abPartner)} />
              </View>
            ) : null}
            <TempoKey trackId={track.id} version={playingVersion} onChanged={d.onVersionChanged} />
          </View>
          <Text style={{ fontSize: 13, color: colors.textDim }}>{dates(track)}</Text>
        </View>
        <View style={{ marginRight: -8 }}>
          <DownloadButton track={track} />
        </View>
      </View>
    </>
  );

  return (
    <SheetScreen
      pan={dismiss.enabled ? dismiss.pan : null}
      overlay={
        // The sheet has its own. Only claim them while this is actually open.
        active && !sheet ? (
          <>
            <DialogHost scope="track" inline />
            <Toast scope="track" />
          </>
        ) : null
      }>
      <GHScrollView
        ref={scroller}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: sheet ? REVIEW_COVER_TOP : 8, paddingBottom: insets.bottom + 32 }}
        bounces={!dismiss.enabled || bounces}
        scrollEnabled={!dismiss.locked}
        scrollEventThrottle={16}
        onScroll={(e) => {
          const y = e.nativeEvent.contentOffset.y;
          scrolled.current = y;
          dismiss.onScrollY(y);
          flight?.scrollY.set(y);
          if (y > 40 !== bounces) setBounces(y > 40);
        }}
        simultaneousWith={dismiss.enabled ? dismiss.pan : undefined}
        onGestureUpdate_CAN_CAUSE_INFINITE_RERENDER={dismiss.enabled ? dismiss.onScrollGesture : undefined}>
        {header}

        <MobileSeek d={d} hold={dismiss.hold} />

        <View style={styles.mControls}>
          <IconButton label="Add note at playhead" onPress={addNote} size={44}>
            <MessageSquarePlus size={22} color={colors.text} strokeWidth={1.7} />
          </IconButton>
          <IconButton label="Previous" onPress={() => usePlayer.getState().previous()} size={48}>
            <SkipBack size={24} color={item ? colors.text : colors.textFaint} fill={item ? colors.text : colors.textFaint} />
          </IconButton>
          <Touchable onPress={d.playPause} haptics accessibilityLabel={playing ? 'Pause' : 'Play'} style={styles.mPlay}>
            {buffering && !playing ? (
              <ActivityIndicator color={colors.accentText} />
            ) : playing ? (
              <Pause size={26} color={colors.accentText} fill={colors.accentText} />
            ) : (
              <Play size={26} color={colors.accentText} fill={colors.accentText} style={{ marginLeft: 3 }} />
            )}
          </Touchable>
          <IconButton label="Next" onPress={() => usePlayer.getState().next()} size={48}>
            <SkipForward size={24} color={item && queueLen > 1 ? colors.text : colors.textFaint} fill={item && queueLen > 1 ? colors.text : colors.textFaint} />
          </IconButton>
          <IconButton label="Share link" onPress={() => shareLink(track.id, track.title)} size={44}>
            <Share size={21} color={colors.text} strokeWidth={1.7} />
          </IconButton>
        </View>

        <View style={styles.pills}>
          {trackTags.map((t) => (
            <Chip key={t.id} label={t.name} dot={t.color} onPress={() => openTagPicker(track)} />
          ))}
          {trackTags.length ? (
            <Chip label="Edit tags" iconOnly icon={<Plus size={15} color="#B9B7B1" strokeWidth={2} />} onPress={() => openTagPicker(track)} />
          ) : (
            <Chip label="Add tags" icon={<TagIcon size={13} color="#B9B7B1" strokeWidth={1.8} />} onPress={() => openTagPicker(track)} />
          )}
        </View>

        <View style={{ marginTop: 28 }}>
          <GeneralNotes track={track} reveal={reveal} />
        </View>

        <Section title="Timestamped notes" extra={d.noteTotal ? <NoteFilterButton d={d} /> : null} action={{ label: 'Add', onPress: addNote }}>
            {notes.length ? null : d.noteTotal ? (
              <NothingShown d={d} />
            ) : (
              <Touchable onPress={addNote} style={{ paddingVertical: 5 }}>
                <Text style={{ color: colors.textDim }}>Write one where the song is now. It can be a to-do.</Text>
              </Touchable>
            )}
            {notes.map((n) => (
              <Touchable key={n.id} onPress={() => d.seek(duration ? n.atMs / 1000 / duration : 0)} onLongPress={() => d.noteMenu(n)} style={styles.noteRow}>
                <NoteMark note={n} onToggle={() => d.toggleDone(n)} />
                <Text numberOfLines={1} style={[styles.noteTime, (d.grid || n.endMs != null) && { width: 'auto', minWidth: d.grid ? 54 : 44 }]}>{d.noteTime(n)}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[{ fontSize: 15, lineHeight: 20, color: colors.text }, isDone(n) && styles.doneText]}>{n.body}</Text>
                  <NoteCaption note={n} track={track} versions={versions} />
                </View>
                <View style={{ marginVertical: -7, marginRight: -6 }}>
                  <IconButton label="Options for this note" onPress={() => d.noteMenu(n)} size={34}>
                    <MoreHorizontal size={18} color={colors.textDim} />
                  </IconButton>
                </View>
              </Touchable>
            ))}
          </Section>

        <Section title="Versions" action={{ label: 'Upload new', onPress: () => uploadNewVersion(track) }}>
          {versions.map((v) => (
            <VersionRow key={v.id} v={v} track={track} playingId={item?.version.id} onPress={() => d.playVersion(v)} onMenu={() => d.versionMenu(v)} />
          ))}
        </Section>

        <StemsSection song={track} />
      </GHScrollView>
    </SheetScreen>
  );
}

/** On the corner of the cover. It comes in once the cover has landed. */
function CoverPencil({ flight }: { flight?: SongFlight }) {
  const still = useSharedValue(1);
  const at = flight?.at ?? still;
  const style = useAnimatedStyle(() => ({ opacity: at.get() === 1 ? withTiming(1, { duration: 160 }) : 0 }));
  return (
    <Animated.View pointerEvents="none" style={[styles.coverPencil, style]}>
      <Pencil size={15} color="#fff" strokeWidth={2} />
    </Animated.View>
  );
}

/** Waveform (or line) with the times under it. Scrub state lives here so a drag doesn't redraw the whole page. */
function MobileSeek({ d, hold }: { d: TrackData; hold: LongPressGesture }) {
  const { track, duration, playingVersion } = d;
  const position = usePosition(d);
  const [scrub, setScrub] = useState<number | null>(null);
  const at = useGlide({ position, duration, running: d.playing && !d.buffering && !d.quiet, until: d.loop?.end, held: scrub });
  return (
    <View style={{ marginTop: 22 }}>
      {/* A finger on the waveform scrubs or drags the loop; it never pulls the sheet. */}
      <GestureDetector gesture={hold}>
        <View>
          <Waveform
            height={56}
            peaks={playingVersion?.peaks ?? null}
            progress={duration ? position / duration : 0}
            at={at}
            onSeek={d.seek}
            onScrub={setScrub}
            marks={d.marks}
            bars={d.bars}
            loop={d.loopFrac}
            onLoopChange={d.onLoopChange}
            holdGesture={hold}
          />
        </View>
      </GestureDetector>
      <BarRuler grid={d.bars.grid} sections={playingVersion?.bars?.markers ?? []} duration={duration} onSeek={d.seek} />
      <View style={styles.times}>
        <Text style={[styles.time, scrub != null && { color: colors.text }]}>{formatDuration((scrub != null ? scrub * duration : position) * 1000)}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18 }}>
          <ShuffleButton size={32} iconSize={16} />
          <LoopButton trackId={track.id} position={position} duration={duration} version={playingVersion} size={16} />
          <BarsButton version={playingVersion} size={17} />
          <InfoButton version={playingVersion} size={16} />
        </View>
        <Text style={styles.time}>{formatDuration(duration * 1000)}</Text>
      </View>
    </View>
  );
}

/** The phone track screen. In the sheet, a swipe down anywhere on the content (not the dialogs above it) closes it. */
function SheetScreen({ pan, overlay, children }: { pan: SheetPan | null; overlay: ReactNode; children: ReactNode }) {
  return (
    <View style={[styles.screen, pan && { backgroundColor: '#000' }]}>
      {pan ? (
        <GestureDetector gesture={pan}>
          <View style={{ flex: 1 }}>{children}</View>
        </GestureDetector>
      ) : (
        children
      )}
      {overlay}
    </View>
  );
}
type SheetPan = ReturnType<typeof useSheetDismiss>['pan'];

// ---------------------------------------------------------------- desktop workspace

function DesktopSeek({ d }: { d: TrackData }) {
  const { track, duration, playingVersion } = d;
  const position = usePosition(d);
  const [scrub, setScrub] = useState<number | null>(null);
  const at = useGlide({ position, duration, running: d.playing && !d.buffering && !d.quiet, until: d.loop?.end, held: scrub });
  return (
    <View style={styles.wavePanel}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12, minHeight: 20 }}>
        {track.versionCount > 1 ? (
          <>
            <Text style={styles.colTitle}>Version {playingVersion?.versionNumber}</Text>
            <ABPill partner={d.abPartner} onPress={() => d.abPartner && d.playVersion(d.abPartner)} />
          </>
        ) : null}
        <View style={{ flex: 1 }} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 24, marginRight: 8 }}>
          <LoopButton trackId={track.id} position={position} duration={duration} version={playingVersion} />
          <BarsButton version={playingVersion} />
        </View>
        <InfoButton version={playingVersion} />
        <Text style={[styles.time, { color: colors.textDim, marginLeft: 8 }]}>
          {d.bars.grid ? `Bar ${barAt(d.bars.grid, scrub != null ? scrub * duration : position)}  ·  ` : ''}
          {formatDuration((scrub != null ? scrub * duration : position) * 1000)} / {formatDuration(duration * 1000)}
        </Text>
      </View>
      <Waveform
        height={88}
        peaks={playingVersion?.peaks ?? null}
        progress={duration ? position / duration : 0}
        at={at}
        onSeek={d.seek}
        onScrub={setScrub}
        marks={d.marks}
        bars={d.bars}
        loop={d.loopFrac}
        onLoopChange={d.onLoopChange}
      />
      <BarRuler grid={d.bars.grid} sections={playingVersion?.bars?.markers ?? []} duration={duration} onSeek={d.seek} />
    </View>
  );
}

/** Narrower than this there's no room for the switch beside the title: the cover goes above it. */
const SMALL = 640;

/** A song in a tab: Listen or Review, with the switch for this tab in the same corner of both. */
function DesktopSong(d: TrackData) {
  const view = useSongView();
  const at = useSharedValue(view === 'listen' ? 0 : 1);
  /** Review scrolls, and takes the switch along. */
  const scrolled = useSharedValue(0);
  useEffect(() => {
    at.set(withTiming(view === 'listen' ? 0 : 1, { duration: 180 }));
    scrolled.set(0);
  }, [view, d.track.id, at, scrolled]);
  const corner = useAnimatedStyle(() => ({ transform: [{ translateY: -scrolled.get() }] }));
  const [narrow, setNarrow] = useState(false);
  return (
    <View style={[styles.screen, { overflow: 'hidden' }]} onLayout={(e) => setNarrow(e.nativeEvent.layout.width < SMALL)}>
      {view === 'listen' ? <ListenPage track={d.track} /> : <DesktopTrack key={d.track.id} {...d} onScroll={(y) => scrolled.set(y)} />}
      <Animated.View pointerEvents="box-none" style={[styles.corner, narrow && { paddingHorizontal: 20 }, corner]}>
        <View pointerEvents="box-none" style={styles.cornerInner}>
          <ViewSwitch view={view} at={at} onChange={setTabView} />
        </View>
      </Animated.View>
    </View>
  );
}

function DesktopTrack(d: TrackData & { /** There's a switch in the top right corner. */ onScroll?: (y: number) => void }) {
  const { track, item, playing, buffering, duration, versions, notes, playingVersion } = d;
  const owner = useAuth((s) => s.user?.displayName ?? '');
  const tags = useLibrary((s) => s.tags);
  const [width, setWidth] = useState(900);
  const twoCol = width >= 760;
  /** Phone-sized window: the cover goes above the title. */
  const small = width < (d.onScroll ? SMALL : 500);
  const trackTags = tags.filter((t) => track.tagIds.includes(t.id));
  const ic = { size: 14, color: colors.text, strokeWidth: 1.8 };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: small ? 20 : 36, paddingTop: 20 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} scrollEventThrottle={16} onScroll={(e) => d.onScroll?.(e.nativeEvent.contentOffset.y)}>
      <Animated.View style={[{ maxWidth: 1080, width: '100%', alignSelf: 'center' }, enter]}>
        <View style={[styles.hero, small && { flexDirection: 'column', alignItems: 'flex-start', gap: 16 }]}>
          <Touchable
            onPress={() => (isPhoneBrowser ? openCoverMenu(track) : openSongInfo(track))}
            onLongPress={() => openCoverMenu(track)}
            accessibilityLabel={isPhoneBrowser ? 'Change cover' : 'Edit song info'}
            {...(web ? ({ dataSet: { hint: 'Edit song info' } } as object) : null)}>
            <Cover title={track.title} url={track.coverUrl} size={width > 640 ? 152 : isPhoneBrowser ? 132 : 96} radius={10} />
            {isPhoneBrowser ? <CoverPencil /> : null}
          </Touchable>
          <View style={small ? { alignSelf: 'stretch', gap: 8 } : { flex: 1, minWidth: 0, gap: 8, justifyContent: 'flex-end' }}>
            <View style={d.onScroll && !small ? { paddingRight: 168 } : undefined}>
              <DesktopTitle track={track} wide={width > 640} />
            </View>
            <View style={styles.metaRow}>
              {track.parentId ? <StemOf track={track} /> : <StatusPill track={track} compact />}
              {/* The artist from Song info, else whoever uploaded it. */}
              <View style={styles.metaItem}>
                <Avatar name={track.artist || owner} size={18} bg={colors.surfaceHigh} />
                <Text style={styles.metaStrong}>{track.artist || owner}</Text>
              </View>
              {track.producer ? (
                <Touchable onPress={() => openProducers([track.id])} accessibilityLabel={`Produced by ${track.producer}. Change`} style={{ flexShrink: 1, minWidth: 0 }}>
                  <ProducerPill track={track} max={260} />
                </Touchable>
              ) : null}
              <View style={styles.metaDot} />
              <View style={styles.metaItem}>
                <CalendarDays size={13} color={colors.textFaint} strokeWidth={1.8} />
                <Text style={styles.metaText}>Added {fmtDate(track.createdAt)}</Text>
              </View>
              {track.versionCount > 1 ? (
                <>
                  <View style={styles.metaDot} />
                  <View style={styles.metaItem}>
                    <Layers size={13} color={colors.textFaint} strokeWidth={1.8} />
                    <Text style={styles.metaText}>{track.versionCount} versions</Text>
                  </View>
                </>
              ) : null}
              {playingVersion?.bpm || playingVersion?.key ? (
                <>
                  <View style={styles.metaDot} />
                  <TempoKey trackId={track.id} version={playingVersion} onChanged={d.onVersionChanged} style={styles.metaText} />
                </>
              ) : null}
            </View>
            <View style={[styles.toolbar, small && { gap: 4 }]}>
              <Touchable onPress={d.playPause} accessibilityLabel={playing ? 'Pause' : 'Play'} style={styles.dPlay}>
                {buffering && !playing ? (
                  <ActivityIndicator size="small" color={colors.accentText} />
                ) : playing ? (
                  <Pause size={16} color={colors.accentText} fill={colors.accentText} />
                ) : (
                  <Play size={16} color={colors.accentText} fill={colors.accentText} style={{ marginLeft: 2 }} />
                )}
              </Touchable>
              <Button variant="secondary" title="Share" icon={<Link2 {...ic} />} onPress={() => shareLink(track.id, track.title)} />
              <Button variant="secondary" title={small ? 'Version' : 'New version'} icon={<Upload {...ic} />} onPress={() => void uploadNewVersion(track)} />
              <Button variant="secondary" title="Tags" icon={<TagIcon {...ic} />} onPress={() => openTagPicker(track)} />
              {isLocalId(track.id) ? <DownloadButton track={track} size={20} /> : null}
              <IconButton label="More" onPress={() => openTrackActions(track)} size={30}>
                <MoreHorizontal size={16} color={colors.textDim} />
              </IconButton>
            </View>
          </View>
        </View>

        {trackTags.length ? (
          <View style={[styles.pills, { marginTop: 18 }]}>
            {trackTags.map((t) => (
              <Chip key={t.id} label={t.name} dot={t.color} onPress={() => openTagPicker(track)} />
            ))}
          </View>
        ) : null}

        <DesktopSeek d={d} />

        {/* Notes up top (the big free-form box beside the short timestamped ones), files below. */}
        <View style={[styles.grid, { flexDirection: twoCol ? 'row' : 'column' }]}>
          <View style={twoCol ? styles.cell : styles.cellStacked}>
            <GeneralNotes track={track} />
          </View>
          <View style={twoCol ? styles.cell : styles.cellStacked}>
            <View style={styles.cellHead}>
              <Text style={styles.colTitle}>Timestamped notes</Text>
              <View style={{ flex: 1 }} />
              {d.noteTotal ? <NoteFilterButton d={d} /> : null}
            </View>
            <NoteComposer d={d} />
            {d.noteTotal && !notes.length ? <NothingShown d={d} /> : null}
            {notes.map((n) =>
              d.editing === n.id ? (
                <NoteEditor key={n.id} note={n} time={d.noteTime(n)} onDone={(body) => { d.setEditing(null); if (body !== null) void d.editNote(n, body); }} />
              ) : (
                <HoverRow
                  key={n.id}
                  onPress={() => d.seek(duration ? n.atMs / 1000 / duration : 0)}
                  onDoublePress={() => d.setEditing(n.id)}
                  onMenu={() => d.noteMenuDesktop(n)}
                  style={styles.dNote}
                  right={
                    isPhoneBrowser ? (
                      <IconButton label="Options for this note" size={24} hideTitle onPress={() => d.noteMenuDesktop(n)}>
                        <MoreHorizontal size={16} color={colors.textDim} />
                      </IconButton>
                    ) : null
                  }
                  hoverRight={isPhoneBrowser ? null :
                    <View style={{ flexDirection: 'row' }}>
                      <IconButton label="Edit note" size={22} onPress={() => d.setEditing(n.id)}>
                        <Pencil size={12} color={colors.textDim} />
                      </IconButton>
                      <IconButton label="Delete note" size={22} onPress={() => void d.deleteNote(n)}>
                        <Trash2 size={12} color={colors.textDim} />
                      </IconButton>
                    </View>
                  }>
                  <NoteMark note={n} onToggle={() => d.toggleDone(n)} />
                  <Text numberOfLines={1} style={[styles.noteTime, { fontSize: 12, width: d.grid || n.endMs != null ? 'auto' : 40, minWidth: d.grid ? 46 : 40 }]}>{d.noteTime(n)}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[{ fontSize: 13, lineHeight: 19, color: colors.text }, isDone(n) && styles.doneText]}>{n.body}</Text>
                    <NoteCaption note={n} track={track} versions={versions} />
                  </View>
                </HoverRow>
              ),
            )}
          </View>
        </View>

        <View style={[styles.grid, { flexDirection: twoCol ? 'row' : 'column', marginTop: 36 }]}>
          <View style={twoCol ? styles.cell : styles.cellStacked}>
            <View style={styles.cellHead}>
              <Text style={styles.colTitle}>Versions</Text>
              <View style={{ flex: 1 }} />
              <Touchable onPress={() => void uploadNewVersion(track)}>
                <Text style={{ fontSize: 12, color: colors.textDim }}>Upload new</Text>
              </Touchable>
            </View>
            {versions.map((v) => (
              <VersionRow key={v.id} v={v} track={track} playingId={item?.version.id} onPress={() => d.playVersion(v)} onMenu={() => d.versionMenu(v)} />
            ))}
            {track.versionCount === 1 ? <Text style={styles.hint}>Export again with the same name to add a version.</Text> : null}
          </View>
          <View style={twoCol ? styles.cell : styles.cellStacked}>
            <StemsSection song={track} />
          </View>
        </View>
      </Animated.View>
    </ScrollView>
  );
}

/** Writing a note under the timestamped ones (computer). Its own component: the hint in it counts along with the song. */
function NoteComposer({ d }: { d: TrackData }) {
  const position = usePosition(d);
  const [draft, setDraft] = useState('');
  /** New notes go on the to-do list. Stays as set, for adding several in a row. */
  const [asTodo, setAsTodo] = useState(false);

  /** Where the note belongs: the moment you started writing it, not when you pressed Enter. */
  const [draftSpot, setDraftSpot] = useState<ReturnType<typeof d.noteSpot> | null>(null);
  const spot = draftSpot ?? d.noteSpot(position);
  const writeDraft = (v: string) => {
    if (!v) setDraftSpot(null);
    else if (!draft) setDraftSpot(d.noteSpot());
    setDraft(v);
  };
  const submitNote = async () => {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    setDraftSpot(null);
    if (await d.saveNote(body, asTodo ? 'todo' : 'comment', spot)) return;
    setDraft((now) => now || body); // it stays in the box to try again
    setDraftSpot((now) => now ?? spot);
  };

  return (
    <View style={styles.composer}>
      <Field
        value={draft}
        onChangeText={writeDraft}
        onSubmitEditing={() => void submitNote()}
        // Keeps the cursor here after Enter. (The browser version only knows this older name for it.)
        blurOnSubmit={false}
        placeholder={`${asTodo ? 'To-do' : 'Quick note'} at ${d.spanText(spot.atMs, spot.endMs)}…`}
        returnKeyType="done"
        style={{ flex: 1, minWidth: 0, height: 30, fontSize: 12.5 }}
      />
      <Touchable
        onPress={() => setAsTodo(!asTodo)}
        accessibilityRole="switch"
        accessibilityLabel="Add as a to-do"
        accessibilityState={{ checked: asTodo }}
        {...({ dataSet: { hint: asTodo ? 'New notes go on your to-do list' : 'Add new notes to your to-do list' } } as object)}
        // Keeps the cursor in the note while switching.
        {...dom({ onMouseDown: (e: MouseEvent) => e.preventDefault() })}
        style={[styles.todoSwitch, asTodo && { backgroundColor: `${TODO_COLOR}24` }]}>
        <ListTodo size={13} color={asTodo ? TODO_COLOR : colors.textDim} strokeWidth={2} />
        <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: asTodo ? TODO_COLOR : colors.textDim }}>To-do</Text>
      </Touchable>
    </View>
  );
}

const enter = {
  animationName: { from: { opacity: 0, transform: [{ translateY: 6 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } },
  animationDuration: '220ms',
  animationTimingFunction: 'ease-out',
} as const;

// ---------------------------------------------------------------- shared bits

const TODO_COLOR = '#F2B880';
const TODO_LABEL = 'Make it a to-do';
const TodoIcon = () => <ListTodo size={19} color={TODO_COLOR} strokeWidth={1.9} />;
const COMMENT_COLOR = '#8E8C88';
const timeText = (atMs: number, endMs: number | null) => (endMs != null ? `${formatDuration(atMs)}–${formatDuration(endMs)}` : formatDuration(atMs) || '0:00');
/** Crossed out. (A plain note never is, even if it was a finished to-do before.) */
const isDone = (n: Note) => n.kind === 'todo' && n.doneAt != null;

type NoteFilter = { who: 'all' | 'others' | 'mine'; kind: 'all' | 'todo' | 'open' | 'comment' };
const ALL_NOTES: NoteFilter = { who: 'all', kind: 'all' };
/** A name on a note = someone wrote it through a share link. */
const passes = (n: Note, f: NoteFilter) =>
  (f.who === 'all' || (f.who === 'others') === !!n.authorName) &&
  (f.kind === 'all' || (f.kind === 'comment' ? n.kind === 'comment' : n.kind === 'todo' && (f.kind === 'todo' || !isDone(n))));
const WHO_LABEL = { all: '', others: 'From others', mine: 'Not from others' };
const KIND_LABEL = { all: '', todo: 'To-dos', open: 'Unfinished', comment: 'Comments' };

function NoteFilterButton({ d }: { d: TrackData }) {
  const label = [WHO_LABEL[d.noteFilter.who], KIND_LABEL[d.noteFilter.kind]].filter(Boolean).join(' · ');
  const color = label ? colors.accent : colors.textDim;
  return (
    <Touchable onPress={d.filterMenu} accessibilityLabel="Filter notes" style={[styles.filter, !!label && { backgroundColor: `${colors.accent}1F` }]}>
      <ListFilter size={web ? 13 : 15} color={color} strokeWidth={2} />
      <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 14, color }}>{label || 'Filter'}</Text>
    </Touchable>
  );
}

function NothingShown({ d }: { d: TrackData }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, paddingVertical: 6 }}>
      <Text style={{ fontSize: web ? 12.5 : 14, color: colors.textDim }}>{d.noteTotal === 1 ? 'The only note is hidden.' : `All ${d.noteTotal} notes are hidden.`}</Text>
      <Touchable onPress={d.showAllNotes}>
        <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 14, color: colors.text }}>Show all</Text>
      </Touchable>
    </View>
  );
}

/** To-dos get a checkbox; plain notes get a quiet bubble so they read as "not a task". */
function NoteMark({ note, onToggle }: { note: Note; onToggle: () => void }) {
  const size = web ? 14 : 18;
  if (note.kind === 'comment') {
    return (
      <View style={{ width: size, height: size, marginTop: web ? 2.5 : 1, alignItems: 'center', justifyContent: 'center' }}>
        <MessageCircle size={size - 3} color={COMMENT_COLOR} strokeWidth={1.8} />
      </View>
    );
  }
  const done = isDone(note);
  return (
    <Touchable onPress={onToggle} haptics hitSlop={10} accessibilityLabel={done ? 'Mark as not done' : 'Mark as done'} style={{ marginTop: web ? 2.5 : 1 }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: 1.5,
          borderColor: done ? colors.textFaint : TODO_COLOR,
          backgroundColor: done ? colors.textFaint : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {done ? <Check size={size - 6} color={colors.bg} strokeWidth={3} /> : null}
      </View>
    </Touchable>
  );
}

function NoteCaption({ note, track, versions }: { note: Note; track: Track; versions: TrackVersion[] }) {
  const parts = [
    note.authorName ? note.authorName : null,
    note.versionId && note.versionId !== track.currentVersion?.id ? `on v${versions.find((v) => v.id === note.versionId)?.versionNumber ?? '?'}` : null,
  ].filter(Boolean);
  if (!parts.length) return null;
  return <Text style={{ fontSize: web ? 11 : 12, color: colors.textFaint, marginTop: 1 }}>{parts.join(' · ')}</Text>;
}

function VersionRow({ v, track, playingId, onPress, onMenu }: { v: TrackVersion; track: Track; playingId?: string; onPress: () => void; onMenu: () => void }) {
  const isCurrent = v.id === track.currentVersion?.id;
  const isPlaying = playingId === v.id;
  const meta = [fmtDate(v.createdAt), formatDuration(v.durationMs), fmtSize(v.sizeBytes), isCurrent ? 'Current' : null].filter(Boolean).join(' · ');
  const body = (
    <>
      <View style={[styles.vBadge, isPlaying && { backgroundColor: colors.accent }]}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: web ? 11.5 : 13, color: isPlaying ? colors.accentText : colors.text }}>v{v.versionNumber}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.text }}>
          {v.filename}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: web ? 11 : 12, color: colors.textDim, marginTop: 1 }}>
          {meta}
        </Text>
      </View>
      <IconButton label={`Options for version ${v.versionNumber}`} onPress={onMenu} size={web ? 24 : 34}>
        <MoreHorizontal size={web ? 14 : 18} color={colors.textDim} />
      </IconButton>
    </>
  );
  if (web) {
    return (
      <HoverRow onPress={onPress} onMenu={onMenu} style={styles.versionRow}>
        {body}
      </HoverRow>
    );
  }
  return (
    <Touchable onPress={onPress} onLongPress={onMenu} style={styles.versionRow}>
      {body}
    </Touchable>
  );
}

/** "Stem of chowa" — taps through to the song. */
function StemOf({ track }: { track: Track }) {
  const song = useTrackById(track.parentId);
  if (!song) return null;
  return (
    <Touchable onPress={() => openTrack(song.id)} style={styles.stemOf} accessibilityLabel={`Open ${song.title}`}>
      <Layers size={web ? 12 : 14} color={colors.textDim} strokeWidth={1.9} />
      <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 12 : 13.5, color: colors.textDim, flexShrink: 1 }}>
        Stem of <Text style={{ fontFamily: fonts.semibold, color: colors.text }}>{song.title}</Text>
      </Text>
    </Touchable>
  );
}

/** Parts of the song (drums, bass, vox…), separate from its versions. */
function StemsSection({ song }: { song: Track }) {
  const stems = useStems(song.parentId ? null : song.id);
  const playingId = usePlayer((s) => s.queue[s.index]?.trackId);
  if (!stems.length) return null;
  const rows = stems.map((t, i) => {
    const isPlaying = playingId === t.id;
    const meta = [formatDuration(t.currentVersion?.durationMs), t.versionCount > 1 ? `${t.versionCount} versions` : null].filter(Boolean).join(' · ');
    const menu = () => openStemActions(t);
    const body = (
      <>
        <View style={[styles.vBadge, isPlaying && { backgroundColor: colors.accent }]}>
          {isPlaying ? (
            <Play size={web ? 12 : 14} color={colors.accentText} fill={colors.accentText} strokeWidth={0} />
          ) : (
            <Layers size={web ? 13 : 15} color={colors.textDim} strokeWidth={1.8} />
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: isPlaying ? colors.accent : colors.text }}>
            {t.title}
          </Text>
          {meta ? (
            <Text numberOfLines={1} style={{ fontSize: web ? 11 : 12, color: colors.textDim, marginTop: 1 }}>
              {meta}
            </Text>
          ) : null}
        </View>
        <IconButton label={`Options for ${t.title}`} onPress={menu} size={web ? 24 : 34}>
          <MoreHorizontal size={web ? 14 : 18} color={colors.textDim} />
        </IconButton>
      </>
    );
    return web ? (
      <HoverRow key={t.id} onPress={() => playStems(stems, i)} onDoublePress={() => openTrack(t.id)} onMenu={menu} style={styles.versionRow}>
        {body}
      </HoverRow>
    ) : (
      <Touchable key={t.id} onPress={() => playStems(stems, i)} onLongPress={menu} style={styles.versionRow}>
        {body}
      </Touchable>
    );
  });
  const title = `Stems · ${stems.length}`;
  const playAll = { label: 'Play all', onPress: () => playStems(stems, 0) };
  if (!web) return <Section title={title} action={playAll}>{rows}</Section>;
  return (
    <View>
      <View style={styles.cellHead}>
        <Text style={styles.colTitle}>{title}</Text>
        <View style={{ flex: 1 }} />
        <Touchable onPress={playAll.onPress}>
          <Text style={{ fontSize: 12, color: colors.textDim }}>{playAll.label}</Text>
        </Touchable>
      </View>
      {rows}
    </View>
  );
}

/** Inline track container rename on desktop: click to edit, Enter/blur saves, Escape cancels. */
function DesktopTitle({ track, wide }: { track: Track; wide: boolean }) {
  const [editing, setEditing] = useState(false);
  const [hover, setHover] = useState(false);
  const size = wide ? 32 : 24;

  if (editing) {
    return (
      <DesktopTitleEditor
        initial={track.title}
        size={size}
        onDone={(next) => {
          setEditing(false);
          if (next !== null) void saveTrackTitle(track, next);
        }}
      />
    );
  }

  return (
    <View
      {...dom({
        onClick: () => setEditing(true),
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
        'aria-label': `Rename ${track.title}`,
        title: 'Click to rename song',
      })}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          alignSelf: 'flex-start',
          maxWidth: '100%',
          borderRadius: 6,
          paddingHorizontal: 6,
          marginHorizontal: -6,
          cursor: 'text',
        } as object,
        hover && { backgroundColor: colors.hover },
      ]}>
      <Text numberOfLines={2} style={{ fontFamily: fonts.bold, fontSize: size, letterSpacing: -1, color: colors.text, flexShrink: 1 }}>
        {track.title}
      </Text>
      <Pencil size={15} color={colors.textDim} strokeWidth={1.8} style={{ opacity: hover ? 0.9 : 0, transitionProperty: 'opacity', transitionDuration: '120ms' } as object} />
    </View>
  );
}

function DesktopTitleEditor({ initial, size, onDone }: { initial: string; size: number; onDone: (next: string | null) => void }) {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save ? text : null);
  };
  return (
    <TextInput
      autoFocus
      selectTextOnFocus
      value={text}
      onChangeText={setText}
      onBlur={() => finish(true)}
      onSubmitEditing={() => finish(true)}
      onKeyPress={(e) => {
        if ((e.nativeEvent as unknown as KeyboardEvent).key === 'Escape') finish(false);
      }}
      maxLength={200}
      style={[
        {
          fontFamily: fonts.bold,
          fontSize: size,
          letterSpacing: -1,
          color: colors.text,
          paddingVertical: 0,
          paddingHorizontal: 6,
          marginHorizontal: -6,
          borderRadius: 6,
          backgroundColor: colors.surface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: '#3A3A40',
        },
        { outlineStyle: 'none' } as object,
      ]}
    />
  );
}

/** Inline note editor (desktop): Enter saves, Shift+Enter for a newline, Escape cancels. */
function NoteEditor({ note, time, onDone }: { note: Note; time: string; onDone: (body: string | null) => void }) {
  const [text, setText] = useState(note.body);
  // Enter/Escape unmount the editor, which also fires blur — only report the first outcome.
  const done = useRef(false);
  const finish = (body: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(body);
  };
  return (
    <View style={[styles.dNote, { alignItems: 'flex-start' }]}>
      <Text style={[styles.noteTime, { fontSize: 12, width: 'auto', minWidth: 40, paddingTop: 9 }]}>{time}</Text>
      <View style={{ flex: 1 }}>
        <Field
          autoFocus
          multiline
          value={text}
          onChangeText={setText}
          onBlur={() => finish(text)}
          onKeyPress={(e) => {
            const ne = e.nativeEvent as unknown as KeyboardEvent;
            if (ne.key === 'Escape') finish(null);
            else if (ne.key === 'Enter' && !ne.shiftKey) {
              ne.preventDefault?.();
              finish(text);
            }
          }}
          style={{ height: Math.min(140, 34 + 19 * Math.max(0, text.split('\n').length - 1)), paddingTop: 8, lineHeight: 19 }}
        />
      </View>
    </View>
  );
}

/** Desktop list row: hover highlight, click, double-click, right-click for options. */
function HoverRow({
  onPress,
  onDoublePress,
  onMenu,
  style,
  right,
  hoverRight,
  children,
}: {
  onPress: () => void;
  onDoublePress?: () => void;
  onMenu: () => void;
  style: object;
  /** Always there. */
  right?: React.ReactNode;
  hoverRight?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onClick: (e: MouseEvent) => (e.detail === 2 && onDoublePress ? onDoublePress() : e.detail === 1 ? onPress() : undefined),
        onContextMenu: (e: MouseEvent) => {
          e.preventDefault();
          onMenu();
        },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
      })}
      style={[style, { borderRadius: 7, marginHorizontal: -8, paddingHorizontal: 8, cursor: 'default' } as object, hover && { backgroundColor: colors.hover }]}>
      {children}
      {right}
      {hover && hoverRight ? hoverRight : null}
    </View>
  );
}

function Section({ title, extra, action, children }: { title: string; extra?: React.ReactNode; action?: { label: string; onPress: () => void }; children: React.ReactNode }) {
  return (
    <View style={{ marginTop: 28 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
        <Text style={styles.colTitle}>{title}</Text>
        {extra ? <View style={{ flex: 1, alignItems: 'flex-end', marginRight: 14 }}>{extra}</View> : null}
        {action ? (
          <Touchable onPress={action.onPress}>
            <Text style={{ fontFamily: fonts.medium, color: colors.textDim, fontSize: 14 }}>{action.label}</Text>
          </Touchable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  coverBusy: { ...StyleSheet.absoluteFill, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)' },
  coverPencil: { position: 'absolute', top: 10, right: 10, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  screen: { flex: 1, backgroundColor: colors.bg },
  mTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginHorizontal: -8 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  time: { fontSize: 11.5, color: colors.textDim, fontVariant: ['tabular-nums'] },
  mControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginHorizontal: -4 },
  mPlay: { width: 62, height: 62, borderRadius: 31, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 22 },
  noteRow: { flexDirection: 'row', gap: 10, paddingVertical: 5 },
  subline: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  doneText: { color: colors.textFaint, textDecorationLine: 'line-through' },
  noteTime: { fontFamily: fonts.semibold, color: '#F2B880', fontSize: 14, width: 44, fontVariant: ['tabular-nums'], paddingTop: 1 },
  versionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: web ? 6 : 7 },
  vBadge: { width: web ? 30 : 36, height: web ? 30 : 36, borderRadius: 7, backgroundColor: colors.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  colTitle: { fontFamily: fonts.semibold, fontSize: web ? 12 : 13, color: colors.textDim },
  hero: { flexDirection: 'row', alignItems: 'flex-end', gap: 24 },
  corner: { position: 'absolute', top: 20, left: 0, right: 0, paddingHorizontal: 36, alignItems: 'center' },
  cornerInner: { width: '100%', maxWidth: 1080, alignItems: 'flex-end' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaStrong: { fontFamily: fonts.medium, fontSize: 13, color: colors.text, opacity: 0.85 },
  metaText: { fontFamily: fonts.regular, fontSize: 13, color: colors.textDim },
  metaDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: colors.textFaint },
  dPlay: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  wavePanel: { marginTop: 32 },
  grid: { gap: 36, marginTop: 32 },
  cell: { flex: 1, minWidth: 0 },
  /** One under the other: as tall as what's in it (sharing the height made them overlap). */
  cellStacked: { minWidth: 0, flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  filter: { flexDirection: 'row', alignItems: 'center', gap: 5, height: web ? 24 : 30, paddingHorizontal: 8, borderRadius: 7, marginRight: web ? -4 : 0 },
  cellHead: { flexDirection: 'row', alignItems: 'center', minHeight: 24, marginBottom: 8 },
  dNote: { flexDirection: 'row', gap: 10, paddingVertical: 4, marginTop: 1 },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  todoSwitch: { height: 30, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, borderRadius: 8, backgroundColor: colors.surface },
  stemOf: { flexDirection: 'row', alignItems: 'center', gap: 5, height: web ? 22 : 26, paddingHorizontal: web ? 8 : 10, borderRadius: 13, backgroundColor: colors.surface, maxWidth: '100%' },
  hint: { fontSize: 11.5, lineHeight: 17, color: colors.textFaint, marginTop: 10 },
});

import { barAt, barStart, barText, gridOf, mapTime, snapLoop, surelyTimed, type Timed } from '@shared/bars';
import { stemsAt, versionOfStem } from '@shared/stemVersions';
import { artistOf, type Note, type NoteKind, type SongMarker, type Track, type TrackVersion, versionFile, versionTag, versionTitle, vocalistsOf } from '@shared/types';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowUpRight, CalendarDays, Check, ChevronDown, ChevronUp, CloudDownload, Layers, Link2, ListFilter, ListTodo, MessageCircle, Metronome, MessageSquarePlus, MoreHorizontal, Pause, Pencil, Play, Plus, Reply, Share, SkipBack, SkipForward, Tag as TagIcon, Trash2, Upload } from 'lucide-react-native';
import { Fragment, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Platform, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import { GestureDetector, type LongPressGesture, ScrollView as GHScrollView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ABSwitch, type Heard, useAB } from '@/components/ABSwitch';
import { addStems, openStemActions, openTagPicker, openTrackActions, renameTrack, saveTrackTitle, shareLink, uploadNewVersion, withStems } from '@/components/actions';
import { Credits, VocalistPill } from '@/components/Credits';
import { Chip } from '@/components/Chip';
import { useBarsShown } from '@/components/barsShown';
import { DownloadButton } from '@/components/DownloadControl';
import { MatchPill } from '@/components/LevelMatch';
import { useGlide } from '@/components/glide';
import { barsFrom, cancelBarOne, moveBarOne, useBarOne } from '@/components/barOne';
import { BarOneStrip } from '@/components/BarOneStrip';
import { GeneralNotes } from '@/components/GeneralNotes';
import { Avatar, Cover } from '@/components/Cover';
import { DialogHost, Toast } from '@/components/Sheet';
import { SaveToFolder } from '@/components/saveToFolder';
import { type SheetDrive, useSheetDismiss } from '@/components/sheetDismiss';
import { ShuffleButton } from '@/components/ShuffleButton';
import { COVER_RADIUS, REVIEW_COVER_TOP, reviewCoverSize, type SongFlight, useLanded } from '@/components/SongFlight';
import { ProducerPill } from '@/components/ProducerPill';
import { openProducers, openVocalists, producerText } from '@/components/producers';
import { openCoverMenu, openSongInfo, useCoverBusy } from '@/components/SongInfo';
import { dom } from '@/components/desktop/dom';
import { PageScroll } from '@/components/desktop/PageScroll';
import { Replies, reply, ReplyButton } from '@/components/replies';
import { over, useCoverColor } from '@/components/desktop/coverColor';
import { closeTrackTab, followTrackInActiveTab, useTabs } from '@/components/desktop/tabs';
import { Button, Field, IconButton, OnColor, SHADE, Text, Touchable, useToolInk } from '@/components/primitives';
import { openRenameVersion } from '@/components/RenameVersion';
import { type SongStem, useOpenVersion, useStemFiles, useStemsAt } from '@/components/songStems';
import { openTrack, playStems, splitVersion } from '@/components/stems';
import { AddBarsButton, BarsButton, InfoButton, LoopButton, MoveBarsButton, openTempoKeyMenu, StatusPill, TempoKey, TrimButton } from '@/components/trackBits';
import { useTrimming } from '@/components/trimming';
import { KEPT, toastDeleted } from '@/components/trash';
import type { MarkerTools } from '@/components/BarRuler';
import { MarkerButton, moveMarker, openAddMarker, openMarkerMenu } from '@/components/markers';
import { FollowButton, SongWave, ZoomButton } from '@/components/SongWave';
import { altHeld, type WaveMark } from '@/components/Waveform';
import { useWaveView } from '@/components/waveView';
import { ago } from '@/lib/ago';
import { api, ApiError } from '@/lib/api';
import { isPhoneBrowser } from '@/lib/device';
import { fillBars } from '@/lib/fileBars';
import { useLive } from '@/lib/live';
import { pageKeys } from '@/lib/pageKeys';
import { isLocalId } from '@/lib/localLibrary';
import { findTrack, useLibrary, useTrackById } from '@/stores/library';
import { keepVersion, positionNow, useFollowPlayback, usePlayer } from '@/stores/player';
import { useTodos } from '@/stores/todos';
import { ui, useUi } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';

const web = Platform.OS === 'web';
/** Quiet letters on the color of a cover. */
const DIM_ON_COLOR = 'rgba(255,255,255,0.82)';
/** As wide as a song's page gets on a computer. */
const INNER_W = 1080;
const CHIP_MAX = 132;
const CHIP_GAP = 6;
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
  usePageKeys(t);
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
  return web ? <DesktopTrack key={id} {...t} track={t.track} /> : <MobileTrack {...t} track={t.track} />;
}

/** Enter plays this song, whatever else is on. M puts a marker where it is. */
function usePageKeys({ track, playing, playPause, addMarker }: ReturnType<typeof useTrack>) {
  const latest = useRef({ playing, playPause, addMarker });
  useEffect(() => {
    latest.current = { playing, playPause, addMarker };
  });
  const there = !!track;
  useEffect(() => {
    if (!web || !there) return;
    const keys = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || useUi.getState().dialog) return false;
      if (e.key.toLowerCase() === 'm') {
        if (!e.repeat) latest.current.addMarker();
        return true;
      }
      if (e.key !== 'Enter') return false;
      // A button you went to with the Tab key comes first.
      const el = e.target as HTMLElement | null;
      if (el && el !== document.body && el.matches(':focus-visible')) return false;
      e.stopPropagation(); // nor the button that was clicked last
      if (!e.repeat && !latest.current.playing) latest.current.playPause();
      return true;
    };
    pageKeys.current = keys;
    return () => {
      if (pageKeys.current === keys) pageKeys.current = null;
    };
  }, [there]);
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
  /** In a browser and on a computer, a stem that's on takes the song's place in the waveform. (The phone's sheet moves on to the stem.) */
  const stemFiles = useStemFiles(track && !track.parentId ? id : null);
  const queued = usePlayer((s) => s.queue[s.index]?.trackId);
  const stem = web ? stemFiles.find((s) => s.stem.id === queued)?.stem : undefined;
  /** What the waveform is of: this song, or the stem. */
  const onId = stem?.id ?? id;
  const item = usePlayer((s) => (s.queue[s.index]?.trackId === onId ? s.queue[s.index] : undefined));
  const playing = usePlayer((s) => s.playing && s.queue[s.index]?.trackId === onId);
  const buffering = usePlayer((s) => s.buffering && s.queue[s.index]?.trackId === onId);
  /** Where the song is right now. The page doesn't follow it: drawn anew five times a second, everything on it would lag. */
  const position = () => {
    const s = usePlayer.getState();
    return s.queue[s.index]?.trackId === onId ? s.position : 0;
  };
  const playerDuration = usePlayer((s) => (s.queue[s.index]?.trackId === onId ? s.duration : 0));

  const [allVersions, setVersions] = useState<TrackVersion[]>([]);
  const [allNotes, setNotes] = useState<Note[]>([]);
  const [noteFilter, setNoteFilter] = useState(ALL_NOTES);
  /** Note being edited inline (desktop). */
  const [editing, setEditing] = useState<string | null>(null);
  /** The version that was on before a stem was. */
  const [beforeId, setBeforeId] = useState<string | null>(null);
  const loop = usePlayer((s) => (s.loop?.trackId === onId ? s.loop : null));
  // The phone's sheet stays mounted and moves from song to song: never show the last song's
  // versions or notes under this one while its own are on the way.
  const [shownId, setShownId] = useState(id);
  if (shownId !== id) {
    setShownId(id);
    setVersions([]);
    setNotes([]);
    setNoteFilter(ALL_NOTES);
    setEditing(null);
    setBeforeId(null);
  }

  const versionCount = track?.versionCount;
  const currentId = track?.currentVersion?.id;
  const liveTick = useLive((s) => s.tick); // another device changed something
  const trimmed = useTrimming((s) => s.moved);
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
  }, [id, versionCount, currentId, liveTick, trimmed]);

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

  /** Where a stem's file belongs, when it was put on somewhere else: the newest version if that has it, else the one it was made for. */
  const homeOf = (file: TrackVersion | undefined) => {
    if (!track || !file) return undefined;
    const song = { title: track.title, versions };
    if (stemsAt(song, currentId, stemFiles).list.some((s) => s.file.id === file.id)) return undefined;
    return versionOfStem(file, song) ?? undefined;
  };
  /** The song's own version that's on, or was until a stem took over. */
  const songVersion = (stem ? (versions.find((v) => v.id === beforeId) ?? homeOf(item?.version)) : item?.version) ?? track?.currentVersion ?? undefined;
  /** What to count a file's beats with. The tempo measured in a stem (just a voice, say) is a guess: then it's that of the version it was made for. */
  const tempoIn = (file: TrackVersion | undefined): Timed | undefined => {
    if (!file || !track || surelyTimed(file) || versions.some((v) => v.id === file.id)) return file;
    return versionOfStem(file, { title: track.title, versions }) ?? file;
  };
  /** The stems that go with it. */
  const stems = useStemsAt(track, versions, songVersion?.id, stemFiles);
  useOpenVersion(track, versions, songVersion);
  const playingVersion = stem ? (item?.version ?? stem.currentVersion ?? undefined) : songVersion;
  const grid = useMemo(() => gridOf(playingVersion), [playingVersion]);
  const stemTempo = stem ? tempoIn(playingVersion) : undefined;
  const barsOn = useBarsShown((s) => s.on);
  // While a stem is on, the version's notes sit at the same bar in that.
  const noteAt = (ms: number) => (stem ? Math.round(mapTime(ms / 1000, songVersion, tempoIn(playingVersion)) * 1000) : ms);
  /** Which version a note belongs to. (One that doesn't say was made before that was kept.) */
  const versionOf = (n: Note) => n.versionId ?? currentId;
  const here = allNotes.filter((n) => n.trackId === id);
  const isReply = (n: Note) => !!n.parentId && here.some((x) => x.id === n.parentId);
  const everyNote = here.filter((n) => !isReply(n) && !n.general);
  /** What people with a link wrote about the whole song. Like your own general notes, that's not about one version. */
  const general = here.filter((n) => !isReply(n) && n.general).sort((a, b) => a.createdAt - b.createdAt);
  /** What was said back, oldest first. */
  const repliesTo = (n: Note) => here.filter((x) => x.parentId === n.id).sort((a, b) => a.createdAt - b.createdAt);
  /** Only people with a link can read an answer, so there has to be one of them to answer. */
  const canReply = (n: Note) => !isLocalId(n.trackId) && (!!n.authorName || repliesTo(n).length > 0);
  const replyTo = async (n: Note) => {
    const made = await reply(saved(n));
    if (made) setNotes((prev) => [...prev, made]);
  };
  const replyMenu = (n: Note) =>
    ui.actions({
      title: n.authorName ? `${n.authorName}’s reply` : 'Your reply',
      actions: [{ label: 'Delete', icon: <Trash2 size={20} color={colors.danger} strokeWidth={1.6} />, destructive: true, onPress: () => void deleteNote(n) }],
    });
  // Each version has its own: what was wrong in v5 may be fine in v6.
  const songNotes = everyNote.filter((n) => versionOf(n) === songVersion?.id);
  const notesOn = (v: TrackVersion) => everyNote.filter((n) => versionOf(n) === v.id).length;
  const notes = songNotes
    .filter((n) => passes(n, noteFilter))
    .map((n) => ({ ...n, atMs: noteAt(n.atMs), endMs: n.endMs != null ? noteAt(n.endMs) : null }))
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

  /** Another version or a stem, in the place of what's on: at the same beat of the same bar, whatever their tempos are. */
  const swapTo = async (trackId: string, file: TrackVersion) => {
    const { queue, index } = usePlayer.getState();
    const on = queue[index];
    const from = on && (on.trackId === onId || ab.has(on.version.id)) ? on.version : undefined;
    const tempo: [Timed | undefined, Timed | undefined] = [ab.tempoIn(from) ?? tempoIn(from), ab.tempoIn(file) ?? tempoIn(file)];
    const at = from ? mapTime(await positionNow(), ...tempo) : 0;
    // It ends before that.
    void usePlayer.getState().playVersion(trackId, file, file.durationMs && at * 1000 >= file.durationMs ? 0 : at, tempo);
  };

  const playVersion = (v: TrackVersion) => {
    if (!track) return;
    ab.heard(v.id);
    void swapTo(track.id, v);
  };

  /** Like another version: at the same spot, in the same waveform. */
  const playStem = ({ stem: t, file: v }: Pick<SongStem, 'stem' | 'file'>) => {
    if (item && stem?.id === t.id && item.version.id === v.id) {
      if (!playing) usePlayer.getState().toggle();
      return;
    }
    if (!stem && songVersion) setBeforeId(songVersion.id);
    ab.heard(v.id);
    void swapTo(t.id, v);
  };

  /** One after another. */
  const playAllStems = () => {
    if (songVersion) setBeforeId(songVersion.id);
    playStems(stems.list, 0);
  };

  const ab = useAB({ track, versions, stemFiles, songVersion, shown: playingVersion });
  /** From A or B. */
  const hear = ({ trackId, file }: Heard) => {
    const of = stemFiles.find((s) => s.stem.id === trackId)?.stem;
    if (trackId === id) playVersion(file);
    else if (of) playStem({ stem: of, file });
    // On a stem's own page: its song, or another stem.
    else void swapTo(trackId, file);
  };

  /** Where a new note goes: this version, at the loop if one is set (a range note), else the playhead. */
  const noteSpot = (at = position()) => ({ versionId: songVersion?.id ?? null, ...(loop ? { atMs: Math.round(loop.start * 1000), endMs: Math.round(loop.end * 1000) } : { atMs: Math.round(at * 1000), endMs: null }) });

  /** False when it couldn't be saved. */
  const saveNote = async (body: string, kind: NoteKind, spot = noteSpot()): Promise<boolean> => {
    if (!track) return false;
    // Heard in a stem, but it's about the version that was on.
    const at = { atMs: inSong(spot.atMs), endMs: spot.endMs != null ? inSong(spot.endMs) : null };
    try {
      const n = await api.addNote({ trackId: track.id, versionId: spot.versionId, ...at, body, kind });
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

  /** The note as it's saved: the ones on screen may be moved to a stem's bars. */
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
  /** `free`: Alt is held, so it doesn't go onto a bar line. */
  const onLoopChange = (start: number, end: number, final: boolean, free: boolean) => {
    if (!track) return;
    const at = { start: start * duration, end: end * duration };
    const moved = loop && Math.abs(at.start - loop.start) > Math.abs(at.end - loop.end) ? 'start' : 'end';
    usePlayer.getState().setLoop({ trackId: onId, ...(grid && barsOn && !free ? snapLoop(grid, at, duration, moved) : at) }, !final);
  };
  // Markers are the song's own. While a stem is on they're at the same bar in that.
  const markers = useMemo(() => (songVersion?.bars?.markers ?? []).map((m) => (stem ? { ...m, atMs: Math.round(mapTime(m.atMs / 1000, songVersion, stemTempo) * 1000) } : m)), [songVersion, stem, stemTempo]);
  const marked = track && songVersion ? { trackId: track.id, version: songVersion, onChanged: (v: TrackVersion) => setVersions((p) => p.map((x) => (x.id === v.id ? v : x))), grid: barsOn ? gridOf(songVersion) : null } : null;
  const inSong = (ms: number) => (stem ? Math.max(0, Math.round(mapTime(ms / 1000, stemTempo, songVersion) * 1000)) : ms);
  const snapMark = (ms: number, free: boolean) => {
    if (free || !grid || !barsOn) return Math.round(ms);
    const at = barStart(grid, Math.round((ms / 1000 - grid.start) / grid.bar) + 1);
    return Math.round((at < 0 ? at + grid.bar : at >= duration ? at - grid.bar : at) * 1000);
  };
  /** The one as it's saved. */
  const own = (m: SongMarker) => songVersion!.bars!.markers[markers.indexOf(m)] ?? m;
  const markerTools: MarkerTools | undefined = marked
    ? {
        snap: snapMark,
        move: (m, atMs) => moveMarker(marked, own(m), inSong(atMs)),
        menu: (m) => openMarkerMenu(marked, own(m), () => inSong(snapMark(position() * 1000, false))),
      }
    : undefined;
  const addMarker = () => marked && duration && openAddMarker(marked, inSong(snapMark(position() * 1000, altHeld())), versions, (v) => ab.tempoIn(v) ?? v);
  const bars = useMemo(() => ({ grid: barsOn ? grid : null, sections: markers.map((m) => m.atMs / 1000).filter((s) => s < duration), duration }), [grid, barsOn, markers, duration]);
  /** "bar 33" when the bars are known, else "1:04". */
  const spanText = (atMs: number, endMs: number | null) => (grid && barsOn ? barText(grid, atMs / 1000, endMs != null ? endMs / 1000 : null) : timeText(atMs, endMs));
  const noteTime = (n: Note) => spanText(n.atMs, n.endMs);
  const noteName = (n: Note) => (n.general ? 'General note' : `Note at ${noteTime(n)}`);

  const deleteNote = async (shown: Note) => {
    const n = saved(shown);
    const ok = await ui.confirm({ title: n.parentId ? 'Delete reply?' : 'Delete note?', message: repliesTo(n).length ? `${n.body}\n\nThe replies to it go too.` : n.body, confirmLabel: 'Delete', destructive: true });
    if (!ok) return;
    setEditing(null);
    const gone = [n, ...repliesTo(n)];
    setNotes((p) => p.filter((x) => !gone.some((g) => g.id === x.id)));
    api.deleteNote(n.id).then(syncTodos, () => {
      setNotes((p) => [...p, ...gone].sort((a, b) => a.atMs - b.atMs));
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
    const body = await ui.prompt({ title: noteName(n), initial: n.body, confirmLabel: 'Save', multiline: true, toggle });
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
      title: noteName(n),
      subtitle: n.body.length > 60 ? `${n.body.slice(0, 60)}…` : n.body,
      actions: [
        ...(canReply(n) ? [{ label: 'Reply', icon: <Reply {...ic} />, onPress: () => void replyTo(n) }] : []),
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
        ...(canReply(n) ? [{ label: 'Reply', icon: <Reply {...ic} />, onPress: () => void replyTo(n) }] : []),
        { label: 'Edit note', icon: <Pencil {...ic} />, onPress: () => setEditing(n.id) },
        kindAction(n, ic),
        { label: 'Delete note', icon: <Trash2 {...ic} color={colors.danger} />, destructive: true, separatorBefore: true, onPress: () => void deleteNote(n) },
      ],
    });
  };

  const renameVersion = (v: TrackVersion, field?: 'label' | 'name') => track && openRenameVersion(track.id, v, onVersionChanged, field);

  const versionMenu = (v: TrackVersion) => {
    if (!track) return;
    const isCurrent = v.id === track.currentVersion?.id;
    const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };
    ui.actions({
      title: versionTitle(v),
      subtitle: [v.label ? `Version ${v.versionNumber}` : null, v.filename, fmtSize(v.sizeBytes)].filter(Boolean).join(' · '),
      actions: [
        { label: 'Play this version', icon: <Play {...ic} />, onPress: () => playVersion(v) },
        { label: 'Rename…', icon: <Pencil {...ic} />, onPress: () => renameVersion(v) },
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
              title: v.label ? `Delete “${v.label}”?` : `Delete version ${v.versionNumber}?`,
              message: `${track.versionCount === 1 ? `This is the only version, so the whole track${withStems([track.id])} will be deleted. ` : notesOn(v) ? `Its ${notesOn(v) === 1 ? 'note goes' : `${notesOn(v)} notes go`} with it. ` : ''}${KEPT}`,
              confirmLabel: 'Delete',
              destructive: true,
            });
            if (!ok) return;
            try {
              const t = await api.deleteVersion(track.id, v.id);
              if (notesOn(v)) syncTodos();
              if (t) useLibrary.getState().upsertTrack(t);
              else {
                useLibrary.getState().removeTrack(track.id);
                if (onDeleted) onDeleted();
                else if (web) closeTrackTab(track.id);
                else if (router.canGoBack()) router.back();
              }
              toastDeleted(t ? `Deleted ${v.label ? `“${v.label}”` : `version ${v.versionNumber}`}` : 'Track deleted', [t ? v.id : track.id]);
            } catch (e) {
              ui.toast(e instanceof ApiError ? e.message : 'Could not delete.');
            }
          },
        },
      ],
    });
  };

  return {
    track, onId, stem, item, playing, buffering, quiet, duration, versions, notes, general, playingVersion, songVersion, playPause, seek, playVersion, stems, playStem, playAllStems, renameVersion, saveNote, deleteNote, editNote,
    repliesTo, canReply, replyTo, replyMenu, promptEditNote, noteMenu, noteMenuDesktop, editing, setEditing, versionMenu, ab, hear, loop, noteSpot, toggleDone, onVersionChanged, marks, loopFrac, onLoopChange, markers, markerTools, addMarker,
    grid, bars, spanText, noteTime, noteFilter, filterMenu, noteTotal: songNotes.length, notesOn, showAllNotes: () => setNoteFilter(ALL_NOTES),
  };
}

/** Where bar 1 is being put, in seconds; null when that's not going on. */
function useBarOneHere(version: TrackVersion | undefined) {
  const id = version?.id ?? null;
  useEffect(() => {
    useBarOne.setState({ shown: id });
    return () => {
      const s = useBarOne.getState();
      if (s.shown === id) useBarOne.setState({ shown: null });
      if (s.id === id) cancelBarOne();
    };
  }, [id]);
  return useBarOne((s) => (s.id && s.id === id ? s.at : null));
}

/** For what has to follow the song. `quiet`: out of sight. */
const usePosition = ({ onId, quiet }: TrackData) => usePlayer((s) => (!quiet && s.queue[s.index]?.trackId === onId ? s.position : 0));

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
  const { track, item, playing, buffering, versions, notes, playingVersion, onClose, active = true, sheet, flight } = d;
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
          {artistOf(track) ? (
            <Text numberOfLines={1} style={{ fontSize: 15, color: colors.textDim, marginTop: -4 }}>
              {artistOf(track)}
            </Text>
          ) : null}
          {track.producer ? (
            <Touchable onPress={() => openProducers([track.id])} accessibilityLabel={`Produced by ${track.producer}. Change`} hitSlop={6}>
              <Text numberOfLines={1} style={{ fontSize: 14, color: colors.textDim, marginTop: -4 }}>
                {producerText(track)}
              </Text>
            </Touchable>
          ) : null}
          {track.vocalist ? (
            <Touchable onPress={() => openVocalists(track)} accessibilityLabel={`Vocals by ${track.vocalist}. Change`} hitSlop={6}>
              <Text numberOfLines={1} style={{ fontSize: 14, color: colors.textDim, marginTop: -4 }}>
                Vocals by {vocalistsOf(track).join(', ')}
              </Text>
            </Touchable>
          ) : null}
          <View style={styles.subline}>
            {track.parentId ? <StemOf track={track} /> : <StatusPill track={track} />}
            {track.versionCount > 1 ? (
              <Text variant="caption" style={{ fontSize: 14 }}>
                {playingVersion?.label || (playingVersion && playingVersion.versionNumber > track.versionCount ? `v${playingVersion.versionNumber}` : `v${playingVersion?.versionNumber} of ${track.versionCount}`)}
              </Text>
            ) : null}
            <ABSwitch ab={d.ab} onHear={d.hear} />
            {track.versionCount > 1 ? <MatchPill track={track} ab={d.ab} /> : null}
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

        <MobileSeek key={track.id} d={d} hold={dismiss.hold} />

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
            <FromLinks d={d} />
          </View>

          <Section title="Timestamped notes" extra={d.noteTotal ? <NoteFilterButton d={d} /> : null} action={{ label: 'Add', onPress: addNote }}>
              {notes.length ? null : d.noteTotal ? (
                <NothingShown d={d} />
              ) : (
                <Touchable onPress={addNote} style={{ paddingVertical: 5 }}>
                  <Text style={{ color: colors.textDim }}>Write one where the song is now. It can be a to-do.</Text>
                </Touchable>
              )}
              <TouchNotes d={d} list={notes} />
            </Section>

          <Section title="Credits">
            <Credits track={track} />
          </Section>

          <Section title="Versions" action={{ label: 'Upload new', onPress: () => uploadNewVersion(track) }}>
            {versions.map((v) => (
              <VersionRow key={v.id} v={v} track={track} notes={d.notesOn(v)} playingId={item?.version.id} onPress={() => d.playVersion(v)} onMenu={() => d.versionMenu(v)} />
            ))}
          </Section>

          <StemsSection d={d} />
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
    const one = useBarOneHere(playingVersion);
    const view = useWaveView({ position, duration, version: playingVersion, held: scrub !== null, pinned: one != null });
    const bars = one != null && playingVersion ? { ...d.bars, grid: barsFrom(playingVersion, one) } : d.bars;
    return (
      <View style={{ marginTop: 22 }}>
        {one != null && playingVersion && duration ? <BarOneStrip trackId={d.onId} version={playingVersion} position={position} duration={duration} view={view} onChanged={d.onVersionChanged} onSeek={d.seek} /> : null}
        <SongWave
          view={view}
          height={56}
          peaks={playingVersion?.peaks ?? null}
          position={position}
          duration={duration}
          at={at}
          onSeek={d.seek}
          onScrub={setScrub}
          marks={d.marks}
          bars={bars}
          one={one != null && duration ? one / duration : null}
          onOne={(f) => moveBarOne(f * duration)}
          sections={d.markers}
          markers={d.markerTools}
          loop={one != null ? null : d.loopFrac}
          onLoopChange={d.onLoopChange}
          hold={hold}
          // A finger on the waveform scrubs or drags the loop; it never pulls the sheet.
          guard={(inside) => <GestureDetector gesture={hold}>{inside}</GestureDetector>}
        />
        <View style={styles.times}>
          <Text style={[styles.time, scrub != null && { color: colors.text }]}>{formatDuration((scrub != null ? scrub * duration : position) * 1000)}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15 }}>
            <ShuffleButton size={32} iconSize={16} />
            <LoopButton trackId={track.id} position={position} duration={duration} version={playingVersion} size={16} />
            <BarsButton version={playingVersion} size={17} />
            <MarkerButton onPress={d.addMarker} size={16} />
            <TrimButton track={track} version={playingVersion} size={16} />
            <ZoomButton view={view} size={16} />
            <FollowButton view={view} size={16} />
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
    const ink = useToolInk();
    const { track, duration, playingVersion } = d;
    const position = usePosition(d);
    const [scrub, setScrub] = useState<number | null>(null);
    const at = useGlide({ position, duration, running: d.playing && !d.buffering && !d.quiet, until: d.loop?.end, held: scrub });
    const one = useBarOneHere(playingVersion);
    const view = useWaveView({ position, duration, version: playingVersion, held: scrub !== null, pinned: one != null });
    const bars = one != null && playingVersion ? { ...d.bars, grid: barsFrom(playingVersion, one) } : d.bars;
    return (
      <View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 8, marginBottom: 14, minHeight: 22 }}>
          {/* What's on the left never moves: not with the bars, the time or what's on. */}
          <ABSwitch ab={d.ab} onHear={d.hear} />
          {track.versionCount > 1 ? <MatchPill track={track} ab={d.ab} /> : null}
          <View style={styles.tools}>
            <BarsButton version={playingVersion} />
            <MoveBarsButton version={playingVersion} />
            <AddBarsButton trackId={d.onId} version={playingVersion} onChanged={d.onVersionChanged} />
            <MarkerButton onPress={d.addMarker} />
            {/* (Not while a stem is on: without its silence it wouldn't line up with the song any more.) */}
            <View style={d.stem ? { opacity: 0.35, pointerEvents: 'none' } : null}>
              <TrimButton track={track} version={playingVersion} />
            </View>
            <LoopButton trackId={d.onId} position={position} duration={duration} version={playingVersion} />
            <ZoomButton view={view} />
            <FollowButton view={view} />
          </View>
          <View style={styles.playing}>
            {d.stem ? (
              <>
                <Layers size={13} color={ink} strokeWidth={1.9} />
                <Text numberOfLines={1} style={[styles.toolText, { flexShrink: 1, color: ink }]}>
                  {d.stem.title}
                </Text>
              </>
            ) : track.versionCount > 1 && playingVersion ? (
              <Text numberOfLines={1} style={[styles.toolText, { flexShrink: 1, color: ink }]}>
                {versionTitle(playingVersion)}
              </Text>
            ) : null}
            <InfoButton version={playingVersion} />
            <Text style={[styles.time, { color: ink, marginLeft: 4 }]}>
              {bars.grid ? `Bar ${barAt(bars.grid, scrub != null ? scrub * duration : position)}  ·  ` : ''}
              {formatDuration((scrub != null ? scrub * duration : position) * 1000)} / {formatDuration(duration * 1000)}
            </Text>
          </View>
        </View>
        {one != null && playingVersion && duration ? <BarOneStrip trackId={d.onId} version={playingVersion} position={position} duration={duration} view={view} onChanged={d.onVersionChanged} onSeek={d.seek} /> : null}
        <SongWave
          view={view}
          height={88}
          peaks={playingVersion?.peaks ?? null}
          position={position}
          duration={duration}
          at={at}
          onSeek={d.seek}
          onScrub={setScrub}
          marks={d.marks}
          bars={bars}
          one={one != null && duration ? one / duration : null}
          onOne={(f) => moveBarOne(f * duration)}
          sections={d.markers}
          markers={d.markerTools}
          loop={one != null ? null : d.loopFrac}
          onLoopChange={d.onLoopChange}
        />
      </View>
    );
  }

  function DesktopTrack(d: TrackData) {
    const { track, item, playing, buffering, versions, notes, songVersion } = d;
    const artist = artistOf(track);
    const tags = useLibrary((s) => s.tags);
    const [width, setWidth] = useState(900);
    const twoCol = width >= 760;
    /** Phone-sized window: the cover goes above the title. */
    const small = width < 500;
    const trackTags = tags.filter((t) => track.tagIds.includes(t.id));
    // On a computer the top has the color of the cover, and everything below it is in two columns. A phone's browser keeps the plain page.
    const color = useCoverColor(track);
    const tinted = !isPhoneBrowser;
    const dim = tinted && color ? DIM_ON_COLOR : colors.textDim;
    const soft = tinted && color ? DIM_ON_COLOR : colors.textFaint;
    const pad = small ? 20 : 36;
    const ic = { size: 14, color: colors.text, strokeWidth: 1.8 };
    // The part in full color is a good quarter to a third of the window, and the cover grows with it.
    const { height } = useWindowDimensions();
    const top = tinted ? Math.min(480, Math.round(height * 0.31)) : 0;
    const cover = width > 640 ? Math.max(152, Math.min(248, top - (trackTags.length ? 142 : 96))) : isPhoneBrowser ? 132 : 96;

    return (
      <PageScroll style={styles.screen} contentContainerStyle={{ paddingBottom: 36 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        <Band color={tinted ? color : null} from={0.74} to={0.42} pad={pad} style={{ paddingTop: tinted ? 28 : 20, paddingBottom: tinted ? 28 : 0, minHeight: top, justifyContent: 'flex-end' }}>
          <View style={[styles.hero, small && { flexDirection: 'column', alignItems: 'flex-start', gap: 16 }]}>
            <Touchable
              onPress={() => (isPhoneBrowser ? openCoverMenu(track) : openSongInfo(track))}
              onLongPress={() => openCoverMenu(track)}
              accessibilityLabel={isPhoneBrowser ? 'Change cover' : 'Edit song info'}
              {...(web ? ({ dataSet: { hint: 'Edit song info' } } as object) : null)}>
              <Cover title={track.title} url={track.coverUrl} size={cover} radius={10} />
              {isPhoneBrowser ? <CoverPencil /> : null}
            </Touchable>
            <View style={small ? { alignSelf: 'stretch', gap: 8 } : { flex: 1, minWidth: 0, gap: 8, justifyContent: 'flex-end' }}>
              <DesktopTitle track={track} size={width <= 640 ? 24 : cover >= 200 ? 40 : 32} />
              <View style={styles.metaRow}>
                {track.parentId ? <StemOf track={track} /> : <StatusPill track={track} compact />}
                {artist ? (
                  <View style={styles.metaItem}>
                    <Avatar name={artist} size={18} bg={tinted && color ? SHADE : colors.surfaceHigh} />
                    <Text style={styles.metaStrong}>{artist}</Text>
                  </View>
                ) : null}
                {track.producer ? (
                  <Touchable onPress={() => openProducers([track.id])} accessibilityLabel={`Produced by ${track.producer}. Change`} style={{ flexShrink: 1, minWidth: 0 }}>
                    <ProducerPill track={track} max={260} />
                  </Touchable>
                ) : null}
                <VocalistPill track={track} max={260} />
                <View style={[styles.metaDot, { backgroundColor: soft }]} />
                <View style={styles.metaItem}>
                  <CalendarDays size={13} color={soft} strokeWidth={1.8} />
                  <Text style={[styles.metaText, { color: dim }]}>Added {fmtDate(track.createdAt)}</Text>
                </View>
                {track.versionCount > 1 ? (
                  <>
                    <View style={[styles.metaDot, { backgroundColor: soft }]} />
                    <View style={styles.metaItem}>
                      <Layers size={13} color={soft} strokeWidth={1.8} />
                      <Text style={[styles.metaText, { color: dim }]}>{track.versionCount} versions</Text>
                    </View>
                  </>
                ) : null}
                {songVersion?.bpm || songVersion?.key ? (
                  <>
                    <View style={[styles.metaDot, { backgroundColor: soft }]} />
                    <TempoKey trackId={track.id} version={songVersion} onChanged={d.onVersionChanged} style={{ ...styles.metaText, color: dim }} />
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
                <Button variant="secondary" title="Share" hint="Get a link to send to someone" icon={<Link2 {...ic} />} onPress={() => shareLink(track.id, track.title)} />
                <Button variant="secondary" title={small ? 'Version' : 'New version'} hint="Upload a newer export of this song" icon={<Upload {...ic} />} onPress={() => void uploadNewVersion(track)} />
                <Button variant="secondary" title="Tags" hint="Add or remove tags" icon={<TagIcon {...ic} />} onPress={() => openTagPicker(track)} />
                <SaveToFolder track={track} small={small} />
                {isLocalId(track.id) ? <DownloadButton track={track} size={20} /> : null}
                <IconButton label="More" plain onPress={() => openTrackActions(track)} size={30}>
                  <MoreHorizontal size={16} color={dim} />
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
        </Band>
        <Band color={tinted ? color : null} from={0.27} to={0} pad={pad} style={{ paddingTop: tinted ? 18 : 32, paddingBottom: tinted ? 10 : 0 }}>
          <DesktopSeek d={d} />
        </Band>
        {tinted ? (
          <View style={[styles.inner, { paddingHorizontal: pad }]}>
            <SongGrid d={d} width={Math.min(INNER_W, width - pad * 2)} />
          </View>
        ) : (
        <View style={[styles.inner, { paddingHorizontal: pad }]}>
          {/* Notes up top (the big free-form box beside the short timestamped ones), files below. */}
          <View style={[styles.grid, { flexDirection: twoCol ? 'row' : 'column' }]}>
            <View style={twoCol ? styles.cell : styles.cellStacked}>
              <GeneralNotes track={track} />
              <FromLinks d={d} />
            </View>
            <View style={twoCol ? styles.cell : styles.cellStacked}>
              <View style={styles.cellHead}>
                <Text style={styles.colTitle}>Timestamped notes</Text>
                <View style={{ flex: 1 }} />
                {d.noteTotal ? <NoteFilterButton d={d} /> : null}
              </View>
              <NoteComposer d={d} />
              {d.noteTotal && !notes.length ? <NothingShown d={d} /> : null}
              <NoteRows d={d} list={notes} />
            </View>
          </View>

          <View style={[styles.grid, { flexDirection: twoCol ? 'row' : 'column', marginTop: 36 }]}>
            <View style={twoCol ? styles.cell : styles.cellStacked}>
              <View style={styles.cellHead}>
                <Text style={styles.colTitle}>Versions</Text>
                <View style={{ flex: 1 }} />
                <Touchable onPress={() => void uploadNewVersion(track)} hint="Upload a newer export of this song">
                  <Text style={{ fontSize: 12, color: colors.textDim }}>Upload new</Text>
                </Touchable>
              </View>
              {versions.map((v) => (
                <VersionRow key={v.id} v={v} track={track} notes={d.notesOn(v)} playingId={item?.version.id} onPress={() => d.playVersion(v)} onMenu={() => d.versionMenu(v)} onRename={(f) => d.renameVersion(v, f)} />
              ))}
              {track.versionCount === 1 ? <Text style={styles.hint}>Export again with the same name to add a version.</Text> : null}
            </View>
            <View style={twoCol ? styles.cell : styles.cellStacked}>
              <StemsSection d={d} />
            </View>
          </View>
          <View style={{ marginTop: 36 }}>
            <View style={styles.cellHead}>
              <Text style={styles.colTitle}>Credits</Text>
            </View>
            <Credits track={track} />
          </View>
        </View>
      )}
    </PageScroll>
  );
}

const shade = (color: string, from: number, to: number) => `linear-gradient(${over(color, from)}, ${over(color, to)})`;

/** A strip of the page from edge to edge, in the color of the cover: `from` and `to` are how much of it, top and bottom. */
function Band({ color, from, to, pad, style, children }: { color: string | null; from: number; to: number; pad: number; style: object; children: ReactNode }) {
  return (
    <OnColor value={!!color}>
      <View>
        {color ? <View style={[StyleSheet.absoluteFill, { backgroundImage: shade(color, from, to) } as object, styles.band]} /> : null}
        <Animated.View style={[styles.inner, { paddingHorizontal: pad }, style, enter]}>{children}</Animated.View>
      </View>
    </OnColor>
  );
}

/** Under the waveform on a computer: what's written about the song on the left, its files on the right. */
function SongGrid({ d, width }: { d: TrackData; width: number }) {
  const { track, notes, noteTotal } = d;
  const cols = width >= 640;
  const gap = width >= 860 ? 52 : 36;
  const files = cols ? Math.max(248, (width - gap) * 0.36) : width;
  const open = notes.filter((n) => n.kind === 'todo' && !isDone(n)).length;
  return (
    <View style={[styles.song, { flexDirection: cols ? 'row' : 'column', gap: cols ? gap : 26 }]}>
      <View style={cols ? styles.cell : styles.cellStacked}>
        <PartHead title="Timestamped notes" count={noteTotal} extra={open ? `${open} to do` : undefined}>
          {noteTotal ? <NoteFilterButton d={d} /> : null}
        </PartHead>
        <NoteComposer d={d} big />
        <View style={{ height: 8 }} />
        {noteTotal ? null : <Text style={[styles.hint, { fontSize: 12.5, marginTop: 6 }]}>Play the song and write down what you hear. Each note remembers its moment.</Text>}
        {noteTotal && !notes.length ? <NothingShown d={d} /> : null}
        <NoteRows d={d} list={notes} />
        <View style={styles.rule} />
        <GeneralNotes track={track} title="General notes" plain />
        <FromLinks d={d} />
      </View>
      <View style={cols ? { width: files } : styles.cellStacked}>
        <SongVersions d={d} width={files} />
        <SongStems d={d} width={files} />
        <View style={styles.rule} />
        <PartHead title="Credits" />
        <Credits track={track} />
      </View>
    </View>
  );
}

function PartHead({ title, count, extra, children }: { title: string; count?: number; extra?: string; children?: ReactNode }) {
  return (
    <View style={styles.cellHead}>
      <Text style={styles.colTitle}>{title}</Text>
      {count ? <Text style={styles.colCount}>{extra ? `${count}  ·  ${extra}` : count}</Text> : null}
      <View style={{ flex: 1 }} />
      {children}
    </View>
  );
}

/** About as wide as a button with this many letters. */
const chipWidth = (letters: number, icon: boolean) => Math.min(CHIP_MAX, Math.max(34, 22 + letters * 7 + (icon ? 19 : 0)));
const CHIP_ROWS = 3;

/** As many as fit in a few rows (with a last one for the rest, and `end` after it), the one that's on among them. */
function few<T>(all: T[], width: number, end: number, size: (x: T) => number, on: (x: T) => boolean): T[] {
  const fits = (sizes: number[]) => {
    let rows = 1;
    let x = 0;
    for (const w of sizes) {
      if (x && x + w > width) {
        rows++;
        x = 0;
      }
      x += w + CHIP_GAP;
    }
    return rows <= CHIP_ROWS;
  };
  const last = end ? [end] : [];
  if (fits([...all.map(size), ...last])) return all;
  let n = all.length - 1;
  while (n > 1 && !fits([...all.slice(0, n).map(size), 46, ...last])) n--;
  const first = all.slice(0, n);
  const now = all.find(on);
  return !now || first.includes(now) ? first : [...first.slice(0, -1), now];
}

/** Buttons to go from one to the other, or a list with everything about them. */
function DetailsButton({ open, what, onPress }: { open: boolean; what: string; onPress: () => void }) {
  const Caret = open ? ChevronUp : ChevronDown;
  return (
    <Touchable
      onPress={onPress}
      hint={open ? 'Back to buttons' : `Everything about every ${what}`}
      accessibilityLabel={`${open ? 'Less' : 'Details'} about the ${what}s`}
      accessibilityState={{ expanded: open }}
      style={styles.more}>
      <Text style={styles.moreText}>{open ? 'Less' : 'Details'}</Text>
      <Caret size={14} color={colors.textDim} strokeWidth={2} />
    </Touchable>
  );
}

/** The list scrolls by itself, so the stems stay in sight however many versions there are. */
function SongVersions({ d, width }: { d: TrackData; width: number }) {
  const { track, versions, songVersion } = d;
  const several = versions.length > 1;
  const open = useTabs((s) => s.versionsOpen) && several;
  /** A stem is on: none of the versions is. */
  const on = d.stem ? undefined : songVersion?.id;
  const toggle = () => useTabs.setState({ versionsOpen: !open });
  const upload = () => void uploadNewVersion(track);
  const row = (v: TrackVersion) => <VersionRow key={v.id} v={v} track={track} notes={d.notesOn(v)} playingId={on} onPress={() => d.playVersion(v)} onMenu={() => d.versionMenu(v)} onRename={(f) => d.renameVersion(v, f)} />;
  const some = few(versions, width, 34, (v) => chipWidth(versionTag(v).length, false), (v) => v.id === songVersion?.id);
  return (
    <View>
      <PartHead title="Versions" count={several ? versions.length : undefined}>
        {open || !several ? (
          <Touchable onPress={upload} hint="Upload a newer export of this song">
            <Text style={styles.moreText}>Upload new</Text>
          </Touchable>
        ) : null}
        {several ? <DetailsButton open={open} what="version" onPress={toggle} /> : null}
      </PartHead>
      {open ? (
        <View {...dom({ dataSet: { files: 'versions' } })} style={styles.scroller}>
          {versions.map(row)}
        </View>
      ) : (
        <>
          {several ? (
            <View style={[styles.chips, { marginBottom: 8 }]}>
              {some.map((v) => (
                <FileChip key={v.id} label={versionTag(v)} hint={[v.label ? `Version ${v.versionNumber}` : null, versionFile(v), fmtDate(v.createdAt), noteCount(d.notesOn(v))].filter(Boolean).join(' · ')} on={v.id === on} onPress={() => d.playVersion(v)} onMenu={() => d.versionMenu(v)} />
              ))}
              {some.length < versions.length ? <FileChip label={`+${versions.length - some.length}`} hint={`${versions.length - some.length} more versions`} onPress={toggle} /> : null}
              <FileChip label="Upload a new version" onPress={upload} icon={<Plus size={14} color={colors.textDim} strokeWidth={2} />} iconOnly />
            </View>
          ) : null}
          {songVersion ? row(songVersion) : null}
        </>
      )}
      {track.versionCount === 1 ? <Text style={styles.hint}>Export again with the same name to add a version.</Text> : null}
    </View>
  );
}

function SongStems({ d, width }: { d: TrackData; width: number }) {
  const { track } = d;
  const open = useTabs((s) => s.stemsOpen);
  const stems = d.stems.list;
  const playingId = d.stem ? d.item?.version.id : undefined;
  if (track.parentId) return null;
  const toggle = () => useTabs.setState({ stemsOpen: !open });
  const tag = (s: SongStem) => (s.older ? versionTag(s.from) : '');
  const some = few(stems, width, 0, (s) => chipWidth(s.stem.title.length + (s.older ? tag(s).length + 1 : 0), true), (s) => s.file.id === playingId);
  return (
    <View>
      <View style={styles.rule} />
      <PartHead title="Stems" count={stems.length}>
        <AddStem d={d} />
        {stems.length ? (
          <>
            <Touchable onPress={d.playAllStems} hint="Play the stems one after another" style={{ marginLeft: 16 }}>
              <Text style={styles.moreText}>Play all</Text>
            </Touchable>
            <DetailsButton open={open} what="stem" onPress={toggle} />
          </>
        ) : null}
      </PartHead>
      {!stems.length ? (
        <NoStems d={d} />
      ) : open ? (
        <View {...dom({ dataSet: { files: 'stems' } })} style={styles.scroller}>
          <StemRows d={d} />
        </View>
      ) : (
        <View style={styles.chips}>
          {some.map((s) => (
            <FileChip
              key={s.stem.id}
              label={s.stem.title}
              tag={tag(s)}
              hint={s.older ? `Play ${s.stem.title}, still the one from ${tag(s)}. Right-click for more` : `Play ${s.stem.title}. Right-click for more`}
              on={s.file.id === playingId}
              icon={<Layers size={13} color={s.file.id === playingId ? colors.on : colors.textDim} strokeWidth={1.9} />}
              onPress={() => d.playStem(s)}
              onMenu={() => stemMenu(d, s)}
            />
          ))}
          {some.length < stems.length ? <FileChip label={`+${stems.length - some.length}`} hint={`${stems.length - some.length} more stems`} onPress={toggle} /> : null}
        </View>
      )}
    </View>
  );
}

const stemMenu = (d: TrackData, s: SongStem) => openStemActions(s, d.versions, () => d.playStem(s));

/** Files that become stems, for the version that's on. */
function AddStem({ d }: { d: TrackData }) {
  const { songVersion } = d;
  return (
    <Touchable onPress={() => void addStems(d.track, d.versions, songVersion)} hint={songVersion && d.versions.length > 1 ? `Add stems for ${versionTag(songVersion)}` : 'Add stems, like drums or vocals'}>
      <Text style={styles.moreText}>Add stem</Text>
    </Touchable>
  );
}

function NoStems({ d }: { d: TrackData }) {
  const { first } = d.stems;
  return <Text style={[styles.hint, { marginTop: 0 }]}>{first ? `No stems this early. The first ones are from ${versionTag(first)}.` : 'None yet. Drums, vocals or anything else on its own.'}</Text>;
}

function FileChip({ label, tag, hint, icon, iconOnly, on, onPress, onMenu }: { label: string; /** Small, after it. */ tag?: string; hint?: string; icon?: ReactNode; iconOnly?: boolean; on?: boolean; onPress: () => void; onMenu?: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onClick: onPress,
        onContextMenu: (e: MouseEvent) => {
          e.preventDefault();
          onMenu?.();
        },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
        'aria-label': label,
        'aria-pressed': on,
        title: hint ?? label,
      })}
      style={[styles.fileChip, iconOnly && { width: 34, paddingHorizontal: 0 }, hover && { backgroundColor: colors.surface }, on && { borderColor: `${colors.on}66` }]}>
      {icon}
      {iconOnly ? null : (
        <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: fonts.medium, fontSize: 12.5, color: on ? colors.on : hover ? colors.text : colors.textDim }}>
          {label}
        </Text>
      )}
      {tag ? (
        <Text numberOfLines={1} style={{ flexShrink: 0, maxWidth: 48, marginLeft: -1, fontSize: 10.5, color: colors.textDim, opacity: 0.75 }}>
          {tag}
        </Text>
      ) : null}
    </View>
  );
}

/** On an iPhone. */
function TouchNotes({ d, list }: { d: TrackData; list: Note[] }) {
  const { duration } = d;
  return list.map((n) => (
    <Fragment key={n.id}>
      <Touchable onPress={() => (n.general ? d.noteMenu(n) : d.seek(duration ? n.atMs / 1000 / duration : 0))} onLongPress={() => d.noteMenu(n)} style={styles.noteRow}>
        <NoteMark note={n} onToggle={() => d.toggleDone(n)} />
        {n.general ? null : <Text numberOfLines={1} style={[styles.noteTime, (d.grid || n.endMs != null) && { width: 'auto', minWidth: d.grid ? 54 : 44 }]}>{d.noteTime(n)}</Text>}
        <View style={{ flex: 1 }}>
          <Text style={[{ fontSize: 15, lineHeight: 20, color: colors.text }, isDone(n) && styles.doneText]}>{n.body}</Text>
          <NoteCaption note={n} />
        </View>
        <View style={{ marginVertical: -7, marginRight: -6 }}>
          <IconButton label="Options for this note" onPress={() => d.noteMenu(n)} size={34}>
            <MoreHorizontal size={18} color={colors.textDim} />
          </IconButton>
        </View>
      </Touchable>
      <NoteThread d={d} note={n} indent={30} />
    </Fragment>
  ));
}

/** Under your own general notes: what people you sent a link to wrote about the whole song. */
function FromLinks({ d }: { d: TrackData }) {
  if (!d.general.length) return null;
  return (
    <View style={{ marginTop: web ? 14 : 16 }}>
      <Text style={{ fontSize: web ? 12 : 13, color: colors.textFaint, marginBottom: 4 }}>From people with the link</Text>
      {web ? <NoteRows d={d} list={d.general} /> : <TouchNotes d={d} list={d.general} />}
    </View>
  );
}

function NoteRows({ d, list }: { d: TrackData; list: Note[] }) {
  const { duration } = d;
  return (
    <>
      {list.map((n) =>
        d.editing === n.id ? (
          <NoteEditor key={n.id} note={n} time={n.general ? '' : d.noteTime(n)} onDone={(body) => { d.setEditing(null); if (body !== null) void d.editNote(n, body); }} />
        ) : (
          <Fragment key={n.id}>
          <HoverRow
            hint={n.general ? 'Double-click to edit' : 'Go to this moment. Double-click to edit'}
            onPress={() => (n.general ? undefined : d.seek(duration ? n.atMs / 1000 / duration : 0))}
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
            {n.general ? null : <Text numberOfLines={1} style={[styles.noteTime, { fontSize: 12, width: d.grid || n.endMs != null ? 'auto' : 40, minWidth: d.grid ? 46 : 40 }]}>{d.noteTime(n)}</Text>}
            <View style={{ flex: 1 }}>
              <Text style={[{ fontSize: 13, lineHeight: 19, color: colors.text }, isDone(n) && styles.doneText]}>{n.body}</Text>
              <NoteCaption note={n} />
            </View>
          </HoverRow>
          <NoteThread d={d} note={n} indent={24} />
          </Fragment>
        ),
      )}
    </>
  );
}

/** Writing a note (computer and phone browsers). Its own component: the time in it counts along with the song. */
function NoteComposer({ d, big }: { d: TrackData; big?: boolean }) {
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

  const time = d.spanText(spot.atMs, spot.endMs);
  return (
    <View style={[styles.composer, big && styles.bigBox]}>
      {big ? <Text style={styles.at}>{time}</Text> : null}
      <Field
        value={draft}
        onChangeText={writeDraft}
        onSubmitEditing={() => void submitNote()}
        // Keeps the cursor here after Enter. (The browser version only knows this older name for it.)
        blurOnSubmit={false}
        placeholder={big ? (asTodo ? 'Write a to-do for this moment' : 'Write a note at this moment') : `${asTodo ? 'To-do' : 'Quick note'} at ${time}…`}
        returnKeyType="done"
        style={[{ flex: 1, minWidth: 0, height: 30, fontSize: 12.5 }, big && styles.bare]}
      />
      <Touchable
        onPress={() => setAsTodo(!asTodo)}
        accessibilityRole="switch"
        accessibilityLabel="Add as a to-do"
        accessibilityState={{ checked: asTodo }}
        {...({ dataSet: { hint: asTodo ? 'New notes go on your to-do list' : 'Add new notes to your to-do list' } } as object)}
        {...keepFocus}
        style={[styles.todoSwitch, big && { backgroundColor: 'transparent' }, asTodo && { backgroundColor: `${TODO_COLOR}24` }]}>
        <ListTodo size={13} color={asTodo ? TODO_COLOR : colors.textDim} strokeWidth={2} />
        <Text style={{ fontFamily: fonts.medium, fontSize: 12, color: asTodo ? TODO_COLOR : colors.textDim }}>To-do</Text>
      </Touchable>
    </View>
  );
}

/** The cursor stays in the note while one of its buttons is pressed. */
const keepFocus = dom({ onMouseDown: (e: MouseEvent) => e.preventDefault() });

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

/** What was said back to a comment, or the way to say something back. */
function NoteThread({ d, note, indent }: { d: TrackData; note: Note; indent: number }) {
  const list = d.repliesTo(note);
  const answer = () => void d.replyTo(note);
  if (list.length) return <Replies notes={list} indent={indent} onReply={answer} onMenu={d.replyMenu} />;
  if (!d.canReply(note)) return null;
  return (
    <View style={{ marginLeft: indent, marginBottom: 6 }}>
      <ReplyButton onPress={answer} />
    </View>
  );
}

/** Who wrote it, when that was someone with a link. */
function NoteCaption({ note }: { note: Note }) {
  if (!note.authorName) return null;
  return <Text style={{ fontSize: web ? 11 : 12, color: colors.textFaint, marginTop: 1 }}>{note.general ? `${note.authorName} · ${ago(note.createdAt)}` : note.authorName}</Text>;
}

const noteCount = (n: number) => (n ? `${n} ${n === 1 ? 'note' : 'notes'}` : null);

function VersionRow({ v, track, notes, playingId, onPress, onMenu, onRename }: { v: TrackVersion; track: Track; /** How many it has. */ notes: number; playingId?: string; onPress: () => void; onMenu: () => void; /** Desktop: double-clicking one of its names. */ onRename?: (field: 'label' | 'name') => void }) {
  const isCurrent = v.id === track.currentVersion?.id;
  const isPlaying = playingId === v.id;
  const meta = [fmtDate(v.createdAt), formatDuration(v.durationMs), fmtSize(v.sizeBytes), noteCount(notes), isCurrent ? 'Current' : null].filter(Boolean).join(' · ');
  const body = (
    <>
      <View {...(web ? dom({ dataSet: { badge: '' } }) : null)} style={[styles.vBadge, styles.vLabel, isPlaying && { backgroundColor: colors.accent }]}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: web ? 11.5 : 13, color: isPlaying ? colors.accentText : colors.text }}>
          {versionTag(v)}
        </Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.medium, fontSize: web ? 13 : 15, color: colors.text }}>
          {versionFile(v)}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: web ? 11 : 12, color: colors.textDim, marginTop: 1 }}>
          {meta}
        </Text>
        {/* Renamed: what the file is called. */}
        {v.name ? (
          <Text numberOfLines={1} style={{ fontSize: web ? 11 : 12, color: colors.textFaint, marginTop: 1 }}>
            {v.filename}
          </Text>
        ) : null}
      </View>
      <IconButton label={`Options for ${v.label || `version ${v.versionNumber}`}`} onPress={onMenu} size={web ? 24 : 34}>
        <MoreHorizontal size={web ? 14 : 18} color={colors.textDim} />
      </IconButton>
    </>
  );
  if (web) {
    return (
      <HoverRow
        hint={onRename && !isPhoneBrowser ? 'Play this version. Double-click a name to change it' : 'Play this version'}
        onPress={onPress}
        onDoublePress={onRename && !isPhoneBrowser ? (at) => onRename(at.closest('[data-badge]') ? 'label' : 'name') : undefined}
        onMenu={onMenu}
        style={styles.versionRow}>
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
function StemsSection({ d }: { d: TrackData }) {
  const { list, first } = d.stems;
  // On a phone only once there are some.
  if (d.track.parentId || (!web && !first)) return null;
  const rows = list.length ? <StemRows d={d} /> : <NoStems d={d} />;
  const title = list.length ? `Stems · ${list.length}` : 'Stems';
  if (!web) return <Section title={title} action={list.length ? { label: 'Play all', onPress: d.playAllStems } : undefined}>{rows}</Section>;
  return (
    <View>
      <View style={styles.cellHead}>
        <Text style={styles.colTitle}>{title}</Text>
        <View style={{ flex: 1 }} />
        <AddStem d={d} />
        {list.length ? (
          <Touchable onPress={d.playAllStems} style={{ marginLeft: 16 }}>
            <Text style={{ fontSize: 12, color: colors.textDim }}>Play all</Text>
          </Touchable>
        ) : null}
      </View>
      {rows}
    </View>
  );
}

function StemRows({ d }: { d: TrackData }) {
  const playingId = usePlayer((s) => s.queue[s.index]?.version.id);
  return d.stems.list.map((s, i) => {
    const { stem: t, file, from, older } = s;
    const isPlaying = playingId === file.id;
    const meta = [formatDuration(file.durationMs), older ? `from ${versionTag(from)}` : null].filter(Boolean).join(' · ');
    const menu = () => stemMenu(d, s);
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
      <HoverRow key={t.id} hint="Play this stem. Double-click to open it" onPress={() => d.playStem(s)} onDoublePress={() => openTrack(t.id)} onMenu={menu} style={styles.versionRow}>
        {body}
      </HoverRow>
    ) : (
      <Touchable key={t.id} onPress={() => playStems(d.stems.list, i)} onLongPress={menu} style={styles.versionRow}>
        {body}
      </Touchable>
    );
  });
}

/** Inline track container rename on desktop: click to edit, Enter/blur saves, Escape cancels. */
function DesktopTitle({ track, size }: { track: Track; size: number }) {
  const [editing, setEditing] = useState(false);
  const [hover, setHover] = useState(false);
  const onColor = useContext(OnColor);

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
        hover && { backgroundColor: onColor ? 'rgba(0,0,0,0.18)' : colors.hover },
      ]}>
      <Text numberOfLines={2} style={{ fontFamily: fonts.bold, fontSize: size, letterSpacing: -1, color: colors.text, flexShrink: 1 }}>
        {track.title}
      </Text>
      <Pencil size={15} color={onColor ? DIM_ON_COLOR : colors.textDim} strokeWidth={1.8} style={{ opacity: hover ? 0.9 : 0, transitionProperty: 'opacity', transitionDuration: '120ms' } as object} />
    </View>
  );
}

/** As wide as what's in it: an unseen copy of the text gives the box its size, and the field fills that. */
function DesktopTitleEditor({ initial, size, onDone }: { initial: string; size: number; onDone: (next: string | null) => void }) {
  const [text, setText] = useState(initial);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(save ? text : null);
  };
  const font = { fontFamily: fonts.bold, fontSize: size, letterSpacing: -1, color: colors.text, paddingHorizontal: 6 };
  return (
    <View style={styles.titleEditor}>
      <Text aria-hidden style={[font, { paddingRight: 9, visibility: 'hidden', whiteSpace: 'pre' } as object]}>
        {text || ' '}
      </Text>
      <TextInput
        autoFocus
        selectTextOnFocus
        accessibilityLabel="Song name"
        value={text}
        onChangeText={setText}
        onBlur={() => finish(true)}
        onSubmitEditing={() => finish(true)}
        onKeyPress={(e) => {
          if ((e.nativeEvent as unknown as KeyboardEvent).key === 'Escape') finish(false);
        }}
        maxLength={200}
        style={[font, styles.titleField]}
      />
    </View>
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
      {time ? <Text style={[styles.noteTime, { fontSize: 12, width: 'auto', minWidth: 40, paddingTop: 9 }]}>{time}</Text> : null}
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
  hint,
  onPress,
  onDoublePress,
  onMenu,
  style,
  right,
  hoverRight,
  children,
}: {
  onPress: () => void;
  /** `at`: what was under the pointer. */
  onDoublePress?: (at: Element) => void;
  onMenu: () => void;
  style: object;
  /** Always there. */
  /** The tooltip. */
  hint?: string;
  right?: React.ReactNode;
  hoverRight?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onClick: (e: MouseEvent) => (e.detail === 2 && onDoublePress ? onDoublePress(e.target as Element) : e.detail === 1 ? onPress() : undefined),
        onContextMenu: (e: MouseEvent) => {
          e.preventDefault();
          onMenu();
        },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        role: 'button',
        title: hint,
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
  // In the same place as the title it's for.
  titleEditor: { alignSelf: 'flex-start', minWidth: 48, maxWidth: '100%', marginHorizontal: -6, borderRadius: 6, overflow: 'hidden', backgroundColor: colors.surface, boxShadow: 'inset 0 0 0 0.5px #3A3A40' },
  titleField: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', paddingVertical: 0, borderWidth: 0, backgroundColor: 'transparent', outlineStyle: 'none' } as object,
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
  vLabel: { width: 'auto', minWidth: web ? 30 : 36, maxWidth: 104, paddingHorizontal: 6 },
  colTitle: { fontFamily: fonts.semibold, fontSize: web ? 12 : 13, color: colors.textDim },
  colCount: { fontFamily: fonts.medium, fontSize: 12, color: colors.textFaint, marginLeft: 8, fontVariant: ['tabular-nums'] },
  hero: { flexDirection: 'row', alignItems: 'flex-end', gap: 24 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  tools: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 20, rowGap: 6, marginLeft: 8 },
  playing: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto', flexShrink: 1, minWidth: 0 },
  toolText: { fontFamily: fonts.medium, fontSize: 12 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaStrong: { fontFamily: fonts.medium, fontSize: 13, color: colors.text, opacity: 0.85 },
  metaText: { fontFamily: fonts.regular, fontSize: 13, color: colors.textDim },
  metaDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: colors.textFaint },
  dPlay: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  inner: { maxWidth: INNER_W + 72, width: '100%', alignSelf: 'center' },
  band: { pointerEvents: 'none', animationKeyframes: { from: { opacity: 0 } }, animationDuration: '200ms' } as object,
  song: { marginTop: 24 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: CHIP_GAP },
  fileChip: { height: 28, minWidth: 34, maxWidth: CHIP_MAX, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border, cursor: 'pointer' } as object,
  more: { height: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginLeft: 16 },
  moreText: { fontFamily: fonts.medium, fontSize: 12, color: colors.textDim },
  /** Six and a half rows, so it can be seen that there are more. */
  scroller: { maxHeight: 276, overflowY: 'auto', marginHorizontal: -8, paddingHorizontal: 8 } as object,
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginTop: 20, marginBottom: 16 },
  bigBox: { height: 44, marginBottom: 0, paddingLeft: 14, paddingRight: 7, borderRadius: 11, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  at: { fontFamily: fonts.semibold, fontSize: 12.5, color: TODO_COLOR, fontVariant: ['tabular-nums'] },
  bare: { height: 40, paddingHorizontal: 6, fontSize: 13.5, borderWidth: 0, backgroundColor: 'transparent' },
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

import * as E from '@shared/edit';
import { barAt } from '@shared/bars';
import { formatDuration } from '@shared/design';
import { speedText } from '@shared/speed';
import { versionFile, versionTag } from '@shared/types';
import { useFocusEffect } from 'expo-router';
import {
  ChevronLeft,
  FolderOpen,
  FoldHorizontal,
  Gauge,
  Layers,
  Library,
  Magnet,
  Maximize2,
  Minus,
  MoreHorizontal,
  MousePointer2,
  MoveHorizontal,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat,
  RotateCcw,
  Scissors,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react-native';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { BetaTag } from '@/components/tools/BetaTag';
import { fmtBytes } from '@/components/settingsActions';
import { api } from '@/lib/api';
import { isMacDesktop, modKey } from '@/lib/desktop';
import { pageKeys } from '@/lib/pageKeys';
import { kv } from '@/lib/storage';
import { thisDevice } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { trackById as songsOf } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors } from '@/theme';
import { barClock, gridOfEdit, toggleBars } from './barClock';
import { pickSong, projectMenu, startWorking, useArrivals, useQuietPlayer } from './common';
import { installEditorCss } from './css';
import { ExportButton, exportByKey } from './Export';
import { clock, DB_MAX, DB_MIN, toDb, toGain, wavePath, when } from './look';
import { pickFiles } from './pickFiles';
import { leave, openProject, type Project, saveNow, sizeOf, useProjects } from './projects';
import { onlyHere, showProjects, useProjectSync } from './projectSync';
import { type Source, sourceOf } from './sources';
import { openClipSpeed, useSpeedOf } from './speedMenu';
import {
  addSong,
  change,
  copy,
  dismissProblem,
  duplicate,
  paste,
  projectName,
  redo,
  remove,
  removeSilence,
  setClips,
  shiftLayer,
  sliceAt,
  type Tool,
  toggleMute,
  undo,
  useEditor,
} from './store';
import { Timeline } from './timeline';
import { position, seek, stop, toggle } from './transport';

installEditorCss();

const mac = isMacDesktop || /Mac/i.test(navigator.platform);
const redoKeys = mac ? '⇧⌘Z' : 'Ctrl+Shift+Z';

function B({ label, keys, className = '', children, ...rest }: { label: string; keys?: string; className?: string; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={keys ? `${label}  ${keys}` : label}
      // Space plays; it mustn't press the button clicked last as well.
      onMouseDown={(e) => e.preventDefault()}
      className={`ed-b ${className}`}
      {...rest}>
      {children}
    </button>
  );
}

const TOOLS: { id: Tool; label: string; key: string; icon: typeof Scissors }[] = [
  { id: 'move', label: 'Move and trim', key: 'P', icon: MousePointer2 },
  { id: 'slice', label: 'Slice', key: 'C', icon: Scissors },
  { id: 'slip', label: 'Slip: move the sound inside a clip', key: 'S', icon: MoveHorizontal },
  { id: 'mute', label: 'Mute clips', key: 'T', icon: VolumeX },
  { id: 'select', label: 'Select', key: 'E', icon: SquareDashedMousePointer },
];

export function Editor() {
  const empty = useEditor((s) => !s.edit.sources.length && !s.edit.clips.length);
  const opening = useEditor((s) => s.opening);
  const undoable = useEditor((s) => s.past.length > 0);
  const [view, setView] = useState<Timeline | null>(null);

  useArrivals();
  useQuietPlayer();
  useFocusEffect(
    useCallback(() => {
      const keys = (e: KeyboardEvent) => {
        const used = onKey(e, view);
        if (used) startWorking();
        return used;
      };
      pageKeys.current = keys;
      return () => {
        if (pageKeys.current === keys) pageKeys.current = null;
      };
    }, [view]),
  );
  return (
    // (When it's let go: the bar below goes away then, and nothing should move under a button that's being pressed.)
    <div className="ed" onPointerUpCapture={(e) => !(e.target as HTMLElement).closest('.ed-head') && setTimeout(startWorking)}>
      <Head empty={empty} />
      <Problems />
      {empty ? (
        <Start opening={opening} undoable={undoable} />
      ) : (
        <>
          <Files />
          <Screen />
          <Toolbar view={view} />
          <Track onView={setView} />
          <Info />
          <Transport />
        </>
      )}
    </div>
  );
}

function onKey(e: KeyboardEvent, view: Timeline | null): boolean {
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  const { edit, sel, opening } = useEditor.getState();
  if (mod) {
    if (key === 's') {
      if (edit.sources.length) void saveNow().then(() => useEditor.getState().saved === 'yes' && ui.toast('Project saved'));
      return true;
    }
    // Not the song below: its bar isn't there.
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return (seek(e.key === 'ArrowLeft' ? 0 : Infinity), true);
    if (key === 'z') return (e.shiftKey ? redo() : undo(), true);
    if (key === 'y') return (redo(), true);
    if (!edit.clips.length || e.shiftKey) return false;
    if (key === 'e') return (exportByKey(), true);
    if (key === 'a') return (useEditor.setState({ sel: edit.clips.map((c) => c.id) }), true);
    if (key === 'd') return (duplicate(), true);
    if (key === 'c') return copy();
    if (key === 'x') return copy() && (remove(), true);
    if (key === 'v') return (paste(position()), true);
    return false;
  }
  // Never the song below, also with nothing on the track yet.
  if (e.key === ' ') {
    if (!e.repeat && edit.clips.length) toggle();
    return edit.sources.length > 0 || opening.length > 0;
  }
  if (!edit.clips.length) return false;
  const tool = TOOLS.find((t) => t.key.toLowerCase() === key);
  if (tool && !e.altKey) return (useEditor.setState({ tool: tool.id }), true);
  switch (e.key) {
    case 'Backspace':
    case 'Delete':
      if (!e.repeat) remove();
      return true;
    case 'Escape':
      if (view?.escape()) return true;
      if (!sel.length) return false;
      useEditor.setState({ sel: [] });
      return true;
    case 'Home':
      return (seek(0), true);
    case 'End':
      return (seek(Infinity), true);
    case 'ArrowLeft':
    case 'ArrowRight':
      return (seek(position() + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.01 : e.altKey ? 5 : 0.5)), true);
    case 'ArrowUp':
    case 'ArrowDown':
      if (!sel.length) return false;
      return (shiftLayer(e.key === 'ArrowUp' ? -1 : 1), true);
    case 'PageUp':
    case '+':
    case '=':
      return (view?.zoomBy(1.5), true);
    case 'PageDown':
    case '-':
      return (view?.zoomBy(1 / 1.5), true);
  }
  if (key === 'f') return (view?.fit(), true);
  if (key === 'x') return (sliceAt(position()), true);
  if (key === 'l') return (useEditor.setState((s) => ({ loop: !s.loop })), true);
  return false;
}

function Head({ empty }: { empty: boolean }) {
  const name = useEditor(projectName);
  const saved = useEditor((s) => s.saved);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);

  return (
    <div className="ed-row ed-head">
      {empty ? (
        <h1 style={{ margin: 0, font: '16px InterTight_600SemiBold', letterSpacing: -0.3 }}>Editor</h1>
      ) : (
        <>
          <B label="All projects" className="ed-sq" onClick={() => void leave()}>
            <ChevronLeft size={16} color="currentColor" />
          </B>
          <input
            className="ed-name"
            aria-label="Name"
            value={name}
            placeholder="Name"
            spellCheck={false}
            onChange={(e) => useEditor.setState({ name: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                e.preventDefault();
                void saveNow();
              }
            }}
          />
        </>
      )}
      <BetaTag />
      {empty ? null : <span className="ed-saved">{saved === 'yes' ? 'Saved' : saved === 'saving' ? 'Saving…' : saved === 'failed' ? 'Not saved' : ''}</span>}
      <div className="ed-space" />
      {empty ? null : (
        <>
          <B label="Undo" keys={`${modKey}Z`} className="ed-sq ed-undo" disabled={!canUndo} onClick={undo}>
            <Undo2 size={15} color="currentColor" />
          </B>
          <B label="Redo" keys={redoKeys} className="ed-sq ed-redo" disabled={!canRedo} onClick={redo}>
            <Redo2 size={15} color="currentColor" />
          </B>
          <div style={{ width: 2 }} />
        </>
      )}
      <ExportButton ready={!empty} />
    </div>
  );
}

const Wave = ({ fast }: { fast?: boolean }) => (
  <div className="ed-wave">
    {[14, 26, 40, 22, 34, 44, 28, 18, 32, 14].map((h, i) => (
      <i key={i} style={{ height: h, animationDelay: `${-i * 0.23}s`, animationDuration: fast ? '.5s' : undefined }} />
    ))}
  </div>
);

const Pick = () => (
  <div className="ed-row">
    <B label="From this computer" className="ed-main" onClick={(e) => (e.stopPropagation(), pickFiles())}>
      <FolderOpen size={15} color="currentColor" />
      From this computer
    </B>
    <B label="From your library" onClick={(e) => (e.stopPropagation(), pickSong())}>
      <Library size={15} color="currentColor" />
      From your library
    </B>
  </div>
);

/** Nothing open: your projects, and the way to start one. Files can be dropped anywhere on the page. */
function Start({ opening, undoable }: { opening: string[]; undoable: boolean }) {
  const list = useProjects((s) => s.list);
  const user = useAuth((s) => s.user?.id);
  useEffect(() => void showProjects(), [user]);
  const undoButton = undoable ? (
    <B label="Undo" onClick={undo}>
      <Undo2 size={15} color="currentColor" />
      Undo
    </B>
  ) : null;

  if (opening.length) {
    return (
      <div className="ed-hero">
        <Wave fast />
        <h2>Opening {opening[0]}</h2>
        <p>Long files take a few seconds.</p>
      </div>
    );
  }
  if (!list) return null;
  if (!list.length) {
    return (
      <div className="ed-hero">
        <Wave />
        <h2>Drop songs or videos here</h2>
        <p>Cut them into clips, put the clips in order, and save the result as a song or a file. Videos keep only their sound. Projects are on all your devices.</p>
        <Pick />
        {undoButton}
      </div>
    );
  }
  return (
    <div className="ed-start">
      <div className="ed-new">
        <Wave />
        <div>
          <h2>New project</h2>
          <p>Drop songs or videos anywhere on this page.</p>
        </div>
        <div className="ed-space" />
        {undoButton}
        <Pick />
      </div>
      <h3>Projects</h3>
      <div className="ed-grid">
        {list.map((p) => (
          <Card key={p.id} p={p} />
        ))}
      </div>
      <Foot />
    </div>
  );
}

function Foot() {
  const failed = useProjectSync((s) => s.failed);
  return <p className="ed-foot">{failed ? `Your other devices don’t have the latest yet. ${failed}` : 'Projects save by themselves, on all your devices.'}</p>;
}

function Card({ p }: { p: Project }) {
  // The first video on the track gives the card its picture.
  const poster = p.edit.clips.map((c) => p.sources.find((s) => s.id === c.src)?.poster).find(Boolean);
  const local = onlyHere(p);
  const sending = useProjectSync((s) => s.sending === p.id);
  return (
    <div
      className="ed-project"
      role="button"
      title="Open this project"
      tabIndex={0}
      onClick={() => void openProject(p)}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && void openProject(p)}
      onContextMenu={(e) => (e.preventDefault(), projectMenu(p))}>
      <div className="ed-look" data-video={!!poster}>
        {poster ? <img src={poster} alt="" draggable={false} /> : null}
        <Clips p={p} />
        <em>{formatDuration(p.length * 1000)}</em>
      </div>
      <div className="ed-row">
        <div style={{ minWidth: 0, flex: 1 }}>
          <strong>{p.name}</strong>
          <small>
            {when(p.savedAt)} · {p.edit.clips.length} {p.edit.clips.length === 1 ? 'clip' : 'clips'} · {fmtBytes(Math.max(1024 ** 2, sizeOf(p)))}
            {local ? <span title={`“${local.name}” in it is only on ${thisDevice}, so the project is too.`}> · only on {thisDevice}</span> : sending ? ' · uploading' : null}
          </small>
        </div>
        <B label="More" className="ed-sq ed-quiet" onClick={(e) => (e.stopPropagation(), projectMenu(p))}>
          <MoreHorizontal size={16} color="currentColor" />
        </B>
      </div>
    </div>
  );
}

/** The track as it is in the project, small: every clip in its color, with its waveform. */
function Clips({ p }: { p: Project }) {
  const all = new Map(p.sources.map((s) => [s.id, s]));
  const per = 1000 / (p.length || 1);
  const rows = p.edit.clips.reduce((n, c) => Math.max(n, (c.lane ?? 0) + 1), 1);
  return (
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
      {p.edit.clips.map((c) => {
        const src = all.get(c.src);
        if (!src) return null;
        const seconds = (c.out - c.in) / (src.rate * E.speedOf(c));
        const w = Math.max(2, seconds * per - 3);
        const x = c.at * per;
        return (
          <g key={c.id} opacity={c.muted ? 0.3 : 1} fill={src.color} transform={rows > 1 ? `translate(0 ${((c.lane ?? 0) * 100) / rows}) scale(1 ${0.96 / rows})` : undefined}>
            <rect x={x} width={w} height={100} opacity={0.2} />
            <path d={wavePath(src, c, x, w)} />
          </g>
        );
      })}
    </svg>
  );
}
/** What couldn't be added, and why. It stays until it's closed: a message that goes by itself is easy to miss. */
function Problems() {
  const problems = useEditor((s) => s.problems);
  if (!problems.length) return null;
  return (
    <div className="ed-problems" role="alert">
      {problems.map((p) => (
        <div key={p.id} className="ed-problem">
          <VolumeX size={16} color="currentColor" />
          <span>
            <b>{p.name}</b> {p.text}
          </span>
          <B label="Close" className="ed-sq ed-quiet" onClick={() => dismissProblem(p.id)}>
            <X size={14} color="currentColor" />
          </B>
        </div>
      ))}
    </div>
  );
}

const ic = { size: 20, color: colors.text, strokeWidth: 1.6 };

function Files() {
  const ids = useEditor((s) => s.edit.sources);
  const opening = useEditor((s) => s.opening);
  const menu = (s: Source) => {
    const { edit } = useEditor.getState();
    const song = s.song;
    ui.actions({
      title: s.name,
      actions: [
        { label: 'Put it on the track again', icon: <Plus {...ic} />, onPress: () => change(E.addSources(edit, [s], sourceOf)) },
        ...(song
          ? [
              {
                label: 'Add another version…',
                icon: <Layers {...ic} />,
                onPress: () =>
                  void api.versions(song.id).then(
                    (versions) => {
                      const track = songsOf(song.id);
                      if (track) ui.actions({ title: s.name, actions: versions.map((v) => ({ label: `${versionTag(v)} · ${versionFile(v)}`, selected: v.id === song.version.id, onPress: () => void addSong(track, v) })) });
                    },
                    () => ui.toast('Couldn’t load the versions. Try again.'),
                  ),
              },
            ]
          : []),
        { label: 'Remove it and its clips', icon: <Trash2 {...ic} color={colors.danger} />, destructive: true, separatorBefore: true, onPress: () => change(E.removeSource(useEditor.getState().edit, s.id, sourceOf)) },
      ],
    });
  };
  return (
    <div className="ed-files">
      {ids.map((id) => {
        const s = sourceOf(id);
        return (
          <div key={id} className="ed-file" title={s.name} onContextMenu={(e) => (e.preventDefault(), menu(s))} onClick={() => menu(s)}>
            <i style={{ background: s.color }} />
            <span>{s.name}</span>
            <em>{clock(s.frames / s.rate)}</em>
            <B label={`Remove ${s.name}`} onClick={(e) => (e.stopPropagation(), change(E.removeSource(useEditor.getState().edit, id, sourceOf)))}>
              <X size={12} color="currentColor" />
            </B>
          </div>
        );
      })}
      {opening.map((n, i) => (
        <div key={`${n}${i}`} className="ed-file" style={{ paddingRight: 9 }}>
          <div className="ed-spin" />
          <span>{n}</span>
        </div>
      ))}
      <B
        label="Add another file"
        style={{ height: 28 }}
        onClick={() =>
          ui.actions({
            actions: [
              { label: 'From this computer', icon: <FolderOpen {...ic} />, onPress: pickFiles },
              { label: 'From your library', icon: <Library size={20} color={colors.text} strokeWidth={1.6} />, onPress: pickSong },
            ],
          })
        }>
        <Plus size={14} color="currentColor" />
        Add
      </B>
    </div>
  );
}

/** The picture at the playhead, or at the edge being dragged. Only there when one of the files is a video. */
function Screen() {
  const videos = useEditor((s) => s.edit.sources.some((id) => sourceOf(id).video));
  return videos ? <SizedScreen /> : null;
}

/** How tall the picture is, once it's been set by hand. */
const SCREEN_KEY = 'pocket.editor.screen';
const SCREEN_MIN = 70;
const TRACK_MIN = 176;
let screenHeight: number | null = null;
void kv.get<number>(SCREEN_KEY).then((h) => (screenHeight ??= h));

function SizedScreen() {
  const [height, setHeight] = useState(screenHeight);
  const [drag, setDrag] = useState<{ y: number; from: number; max: number } | null>(null);
  const grip = useRef<HTMLDivElement>(null);
  const put = (h: number | null) => {
    screenHeight = h;
    setHeight(h);
  };
  const end = () => {
    if (!drag) return;
    setDrag(null);
    document.body.style.cursor = '';
    void kv.set(SCREEN_KEY, screenHeight);
  };
  return (
    <>
      <VideoScreen height={height} />
      <div
        ref={grip}
        className="ed-grip"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Make the video bigger or smaller"
        title="Drag to resize the video"
        data-on={!!drag}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          const from = e.currentTarget.previousElementSibling!.getBoundingClientRect().height;
          const track = e.currentTarget.parentElement!.querySelector('.ed-track')!.getBoundingClientRect().height;
          setDrag({ y: e.clientY, from, max: from + Math.max(0, track - TRACK_MIN) });
          document.body.style.cursor = 'row-resize';
        }}
        onPointerMove={(e) => drag && e.buttons & 1 && put(Math.round(Math.max(SCREEN_MIN, Math.min(drag.max, drag.from + e.clientY - drag.y))))}
        onPointerUp={end}
        onPointerCancel={end}
        onDoubleClick={() => {
          put(null);
          void kv.set(SCREEN_KEY, null);
        }}>
        <i />
      </div>
    </>
  );
}
/** What plays at a moment: the one with a picture, when several do. */
const clipShown = (edit: E.Edit, at: number) => E.clipAt(edit, at, sourceOf, (c) => !!sourceOf(c.src).video);
function VideoScreen({ height }: { height: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'picture' | 'none' | 'unreadable'>('picture');
  useEffect(() => {
    const holder = box.current!;
    let frame = 0;
    let shown: HTMLVideoElement | null = null;
    let last: typeof state = 'picture';
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const { edit, peek, playing } = useEditor.getState();
      const at = position();
      // Right on the end counts as the last clip's last picture.
      const clip = clipShown(edit, at) ?? (at > 0 ? clipShown(edit, at - 0.02) : undefined);
      const s = peek ? sourceOf(peek.src) : clip ? sourceOf(clip.src) : null;
      const time = peek ? peek.time : clip && s ? clip.in / s.rate + (at - clip.at) * E.speedOf(clip) : 0;
      const el = s?.video?.el ?? null;
      if (el !== shown) {
        shown?.pause();
        shown?.remove();
        shown = el;
        if (el) holder.prepend(el);
      }
      const now = !el ? 'none' : el.error || (el.readyState > 0 && !el.videoWidth) ? 'unreadable' : 'picture';
      if (now !== last) setState((last = now));
      if (!el || now !== 'picture' || el.readyState < 1) return;
      if (playing && !peek) {
        const speed = clip ? E.speedOf(clip) : 1;
        if (el.playbackRate !== speed) el.playbackRate = speed;
        if (el.paused) void el.play().catch(() => {});
        if (Math.abs(el.currentTime - time) > 0.12 && !el.seeking) el.currentTime = time;
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - time) > 0.012 && !el.seeking) el.currentTime = Math.min(time, el.duration || time);
      }
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      shown?.pause();
      shown?.remove();
    };
  }, []);
  return (
    <div ref={box} className="ed-screen" style={height ? { flex: `0 1 ${height}px` } : undefined} data-sized={!!height}>
      {state === 'picture' ? null : <div className="ed-none">{state === 'none' ? 'No picture here' : 'This video’s picture can’t be shown here. Its sound works.'}</div>}
    </div>
  );
}

function Toolbar({ view }: { view: Timeline | null }) {
  const tool = useEditor((s) => s.tool);
  const snap = useEditor((s) => s.snap);
  const joined = useEditor((s) => s.edit.joined);
  const some = useEditor((s) => s.sel.length > 0);
  return (
    <div className="ed-row ed-tools">
      <div className="ed-seg" role="toolbar">
        <div className="ed-thumb" style={{ transform: `translateX(${TOOLS.findIndex((t) => t.id === tool) * 36}px)` }} />
        {TOOLS.map((t) => (
          <B key={t.id} label={t.label} keys={t.key} aria-pressed={tool === t.id} onClick={() => useEditor.setState({ tool: t.id })}>
            <t.icon size={15} color="currentColor" strokeWidth={2} />
          </B>
        ))}
      </div>
      <B label="Snap to bars, sections and clips (hold Alt to turn it off for a moment)" aria-pressed={snap} className={snap ? 'ed-on' : ''} onClick={() => useEditor.setState({ snap: !snap })}>
        <Magnet size={14} color="currentColor" />
        <span className="ed-word">Snap</span>
      </B>
      <B label="Keep the clips together, without gaps (on the first layer)" aria-pressed={joined} className={joined ? 'ed-on' : ''} onClick={() => change(E.setJoined(useEditor.getState().edit, !joined, sourceOf))}>
        <FoldHorizontal size={14} color="currentColor" />
        <span className="ed-word">No gaps</span>
      </B>
      <B
        label={some ? 'Remove silence from the selected clips' : 'Remove silence'}
        onClick={() =>
          ui.actions({
            title: some ? 'Remove silence from the selected clips' : 'Remove silence',
            actions: [
              { label: 'Only at the start and end', onPress: () => removeSilence(false) },
              { label: 'Pauses in the middle too', onPress: () => removeSilence(true) },
            ],
          })
        }>
        <Waves size={14} color="currentColor" />
        <span className="ed-word">Remove silence</span>
      </B>
      <SpeedOfClips some={some} />
      <B label="Start over: every file whole again" onClick={() => change(E.startOver(useEditor.getState().edit, sourceOf), [])}>
        <RotateCcw size={14} color="currentColor" />
        <span className="ed-word">Start over</span>
      </B>
      <div className="ed-space" />
      <B label="Zoom out" keys="−" className="ed-sq" onClick={() => view?.zoomBy(1 / 1.6)}>
        <Minus size={15} color="currentColor" />
      </B>
      <B label="Zoom in" keys="+" className="ed-sq" onClick={() => view?.zoomBy(1.6)}>
        <Plus size={15} color="currentColor" />
      </B>
      <B label="Show everything" keys="F" className="ed-sq" onClick={() => view?.fit()}>
        <Maximize2 size={14} color="currentColor" />
      </B>
    </div>
  );
}

function SpeedOfClips({ some }: { some: boolean }) {
  const clips = useEditor((s) => s.edit.clips);
  const sel = useEditor((s) => s.sel);
  const ids = (some ? clips.filter((c) => sel.includes(c.id)) : clips).map((c) => c.id);
  const { speed } = useSpeedOf(ids);
  return (
    <span data-menu-anchor="left" style={{ display: 'flex' }}>
      <B label={some ? 'Play the selected clips faster or slower' : 'Play everything faster or slower'} disabled={!ids.length} className={speed === 1 ? '' : 'ed-on'} onClick={() => openClipSpeed(ids, some ? `Speed of ${ids.length === 1 ? 'the selected clip' : `${ids.length} clips`}` : 'Speed of everything')}>
        <Gauge size={14} color="currentColor" />
        <span className="ed-word" style={{ minWidth: 38, textAlign: 'left' }}>
          {speed === 1 ? 'Speed' : speedText(speed)}
        </span>
      </B>
    </span>
  );
}

function Track({ onView }: { onView: (v: Timeline | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [number, setNumber] = useState<{ id: string; x: number; y: number; n: number } | null>(null);
  useEffect(() => {
    const t = new Timeline(canvas.current!, (c, x, y) => setNumber({ id: c.id, x, y, n: E.numberOf(useEditor.getState().edit, c.id) }));
    onView(t);
    return () => {
      onView(null);
      t.destroy();
    };
  }, [onView]);
  const done = (value: string | null) => {
    const n = parseInt(value ?? '', 10);
    if (number && n > 0) change(E.numberClip(useEditor.getState().edit, number.id, n, sourceOf));
    setNumber(null);
  };
  return (
    <div className="ed-track">
      <canvas ref={canvas} aria-label="The track with its clips" />
      {number ? (
        <input
          key={number.id}
          autoFocus
          className="ed-number"
          aria-label="Position in the order"
          inputMode="numeric"
          defaultValue={number.n}
          style={{ left: number.x - 6, top: number.y - 2 }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => done(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setNumber(null);
          }}
        />
      ) : null}
    </div>
  );
}

function Info() {
  const edit = useEditor((s) => s.edit);
  const sel = useEditor((s) => s.sel);
  const clips = edit.clips.filter((c) => sel.includes(c.id));
  const c = clips[0];
  if (!c)
    return (
      <div className="ed-row ed-info">
        <div className="ed-hint">
          <span>
            <kbd>Space</kbd>Play
          </span>
          <span>
            <kbd>X</kbd>Slice at the playhead
          </span>
          <span>
            <kbd>Drag an edge</kbd>Trim
          </span>
          <span>
            <kbd>Drag down</kbd>Play over the others
          </span>
          <span>
            <kbd>Right-click</kbd>Delete
          </span>
          <span>
            <kbd>Shift+drag</kbd>Copy
          </span>
          <span>
            <kbd>{mac ? '⌘' : 'Ctrl'}+scroll</kbd>Zoom
          </span>
        </div>
      </div>
    );
  const s = sourceOf(c.src);
  const many = clips.length > 1;
  const db = toDb(c.gain);
  return (
    <div className="ed-row ed-info">
      {many ? (
        <b>{clips.length} clips</b>
      ) : (
        <input type="text" aria-label="Clip name" spellCheck={false} value={c.name ?? ''} placeholder={s.name} onChange={(e) => setClips([c.id], { name: e.target.value || undefined }, `name ${c.id}`)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      )}
      <label>
        Length <b>{clock(clips.reduce((t, k) => t + E.lengthOf(k, sourceOf), 0), 3)}</b>
      </label>
      {many ? null : (
        <label className="ed-word">
          From <b>{clock(c.in / s.rate, 3)}</b> to <b>{clock(c.out / s.rate, 3)}</b>
        </label>
      )}
      <label>
        Volume
        <input
          type="range"
          className="ed-range"
          min={DB_MIN}
          max={DB_MAX}
          step={0.1}
          value={db}
          title="Double-click: back to 0 dB"
          style={{ '--at': `${((db - DB_MIN) / (DB_MAX - DB_MIN)) * 100}%` } as CSSProperties}
          onChange={(e) => setClips(sel, { gain: toGain(Math.abs(+e.target.value) < 0.7 ? 0 : +e.target.value) }, `gain ${sel.join()}`)}
          onDoubleClick={() => setClips(sel, { gain: 1 })}
          onPointerUp={(e) => e.currentTarget.blur()}
        />
        <b style={{ width: 52 }}>{db <= DB_MIN ? '−∞ dB' : `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db).toFixed(1)} dB`}</b>
      </label>
      <div className="ed-space" />
      <B label={c.muted ? 'Unmute' : 'Mute'} onClick={() => toggleMute()} className={c.muted ? 'ed-sq ed-on' : 'ed-sq'}>
        <VolumeX size={14} color="currentColor" />
      </B>
      <B label="Delete" className="ed-sq ed-danger" onClick={() => remove()}>
        <X size={15} color="currentColor" />
      </B>
    </div>
  );
}

function Transport() {
  const playing = useEditor((s) => s.playing);
  const loop = useEditor((s) => s.loop);
  const some = useEditor((s) => s.sel.length > 0);
  const edit = useEditor((s) => s.edit);
  const time = useRef<HTMLSpanElement>(null);
  /** Stopped somewhere on the way: the next press goes back to the beginning. */
  const [back, setBack] = useState(false);
  const total = E.totalOf(edit, sourceOf);
  const known = gridOfEdit(edit);
  const grid = useEditor((s) => s.bars) ? known : null;
  useEffect(() => {
    let frame = 0;
    let last = '';
    let was = false;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const on = !useEditor.getState().playing && position() > 0.001;
      if (on !== was) setBack((was = on));
      const now = grid ? barClock(grid, position()) : clock(position(), 2);
      if (now !== last && time.current) time.current.textContent = last = now;
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [grid]);
  return (
    <div className="ed-bar">
      <div className="ed-row">
        <button
          type="button"
          className="ed-time"
          disabled={!known}
          title={!known ? 'The bars of this audio aren’t known' : grid ? 'Bar and beat. Click for the time' : 'Click for bars and beats'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleBars}>
          <span ref={time} />
          <small>/ {grid ? `${barAt(grid, total - 0.05)} bars` : clock(total, 2)}</small>
        </button>
      </div>
      <div className="ed-row" style={{ gap: 12 }}>
        <B label={some ? 'Loop the selected clips' : 'Loop'} keys="L" aria-pressed={loop} className={`ed-loop ${loop ? 'ed-on' : ''}`} onClick={() => useEditor.setState({ loop: !loop })}>
          <Repeat size={16} color="currentColor" />
        </B>
        <B label={playing ? 'Pause' : 'Play'} keys="Space" className="ed-play" data-on={playing} onClick={toggle}>
          {playing ? <Pause size={20} color="currentColor" fill="currentColor" strokeWidth={0} /> : <Play size={20} color="currentColor" fill="currentColor" strokeWidth={0} style={{ marginLeft: 2 }} />}
        </B>
        <B label={back ? 'Back to the beginning' : 'Stop'} className="ed-stop" data-back={back} disabled={!playing && !back} onClick={stop}>
          <i />
        </B>
      </div>
      <Volume />
    </div>
  );
}

/** The app's own volume: the bar it's usually on isn't shown here. */
function Volume() {
  const volume = usePlayer((s) => (s.muted ? 0 : s.volume));
  return (
    <div className="ed-row" style={{ justifyContent: 'flex-end' }}>
      <B label={volume ? 'Mute' : 'Unmute'} className="ed-sq ed-quiet" onClick={() => usePlayer.getState().toggleMute()}>
        {volume ? <Volume2 size={16} color="currentColor" /> : <VolumeX size={16} color="currentColor" />}
      </B>
      <input
        type="range"
        className="ed-range"
        aria-label="Volume"
        min={0}
        max={1}
        step={0.01}
        value={volume}
        style={{ '--at': `${volume * 100}%` } as CSSProperties}
        onChange={(e) => usePlayer.getState().setVolume(+e.target.value)}
        onPointerUp={(e) => e.currentTarget.blur()}
      />
    </div>
  );
}

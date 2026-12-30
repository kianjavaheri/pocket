// The export folders as they are on the computer. It works like Finder or File Explorer: moving things
// here moves the real files (view.ts), and their songs in Pocket stay with them (lib/exportWatcher).
import { ArrowUpDown, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Ellipsis, FolderDown, FolderOpen, FolderPlus, HardDrive, Layers, ListPlus, Pencil, Play, Square, Trash2, Undo2, Upload, X } from 'lucide-react-native';
import { titleFromFilename } from '@shared/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isDesktop, modKey } from '@/lib/desktop';
import { dirOf, isInside, nameOf, rootNames } from '@/lib/exportFiles';
import { chooseWatchFolder, type Entry, lookNow, removeWatchFolder, type Root, rootOf, showInFinder, stopAdding, uploadFiles, useWatcher } from '@/lib/exportWatcher';
import { missingSongs } from '@/lib/folderSongs';
import { pageKeys } from '@/lib/pageKeys';
import { colors, monogram } from '@/theme';
import { findTrack, useLibrary } from '@/stores/library';
import { usePlayer } from '@/stores/player';
import { type SheetAction, ui } from '@/stores/ui';
import { isAudioFile, useUploads } from '@/stores/uploads';
import { collectionById } from '../collections';
import { openTrack } from '../stems';
import { installFilesCss, ROW } from './css';
import { openFolderToCollection } from './dialogs';
import { openMissing } from './Missing';
import { type Slide, slideOf, useSlide } from './slide';
import { above, canDrop, clearFilter, type FileFilter, FINDER, fold, goTo, HOME, isFiltering, labelOf, moveInto, newFolder, nextFileSort, pick, picked, placeNow, redo, rename, setFilter, type SortBy, type SortOf, step, topOf, trash, TRASH, undo, useFiles } from './view';

installFilesCss();

const isMac = modKey === '⌘';
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const hour = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const when = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  const label = d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === new Date(today.getTime() - 86_400_000).toDateString() ? 'Yesterday' : day.format(d);
  return `${label} at ${hour.format(d)}`;
};
const bytes = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1000)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const KINDS: Record<string, string> = { wav: 'WAV audio', mp3: 'MP3 audio', flac: 'FLAC audio', aif: 'AIFF audio', aiff: 'AIFF audio', m4a: 'M4A audio', ogg: 'OGG audio', flp: 'FL Studio project', mid: 'MIDI file', midi: 'MIDI file', zip: 'ZIP archive', logicx: 'Logic project', als: 'Ableton project', txt: 'Text' };
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');
const kindOf = (name: string) => KINDS[extOf(name)] ?? (extOf(name) ? `${extOf(name).toUpperCase()} file` : 'File');

interface Row {
  path: string;
  name: string;
  depth: number;
  folder: boolean;
  mtime: number;
  size: number;
  /** Folders: how many things are in it (that pass the filter, wherever they are inside). */
  holds: number;
}

/** ".aif" and ".aiff" are the same thing. */
const typeOf = (name: string) => (extOf(name) === 'aiff' ? 'aif' : extOf(name));

/** The songs that pass, and every folder above them (up to the watched one) with how many it holds. Null without a filter. */
interface Matches {
  files: Entry[];
  folders: Map<string, number>;
}
function matchesOf(files: Entry[], filter: FileFilter, isIn: (path: string) => boolean): Matches {
  const folders = new Map<string, number>();
  const pass = files.filter((f) => isAudioFile(nameOf(f.path)) && (!filter.type || typeOf(nameOf(f.path)) === filter.type) && (!filter.pocket || isIn(f.path) === (filter.pocket === 'in')));
  for (const f of pass) for (let dir = above(f.path); dir !== HOME; dir = above(dir)) folders.set(dir, (folders.get(dir) ?? 0) + 1);
  return { files: pass, folders };
}

/** The list as it's shown: the folder's things, with those of unfolded folders under them. */
function rowsOf(at: string, allFolders: Entry[], allFiles: Entry[], open: Set<string>, sort: SortOf, matches: Matches | null, roots: Root[]): Row[] {
  const names = rootNames(roots);
  const files = matches?.files ?? allFiles;
  const folders = matches ? allFolders.filter((f) => matches.folders.has(f.path)) : allFolders;
  const inDir = new Map<string, Row[]>();
  const add = (e: Entry, folder: boolean) => {
    const dir = above(e.path);
    if (!inDir.has(dir)) inDir.set(dir, []);
    inDir.get(dir)!.push({ path: e.path, name: names.get(e.path) ?? nameOf(e.path), depth: 0, folder, mtime: e.mtime, size: e.size, holds: 0 });
  };
  if (at === HOME) roots.forEach((r) => add({ path: r.path, size: 0, mtime: 0 }, true));
  folders.forEach((f) => add(f, true));
  files.forEach((f) => add(f, false));
  const order = (a: Row, b: Row) => {
    const n =
      sort?.by === 'date' ? a.mtime - b.mtime
      : sort?.by === 'size' ? (a.folder ? 0 : a.size + 1) - (b.folder ? 0 : b.size + 1)
      : sort?.by === 'kind' ? byName(a.folder ? '' : kindOf(a.name), b.folder ? '' : kindOf(b.name))
      : 0;
    return (n || byName(a.name, b.name)) * (sort?.up === false ? -1 : 1);
  };
  const out: Row[] = [];
  const walk = (dir: string, depth: number) => {
    for (const r of (inDir.get(dir) ?? []).sort(order)) {
      out.push({ ...r, depth, holds: matches?.folders.get(r.path) ?? inDir.get(r.path)?.length ?? 0 });
      if (r.folder && open.has(r.path)) walk(r.path, depth + 1);
    }
  };
  walk(at, 0);
  return out;
}

export function Files() {
  const roots = useWatcher((s) => s.roots);
  const some = roots.length > 0;
  useEffect(() => {
    if (some) void lookNow();
  }, [some]);

  if (!isDesktop) return <None title="Files is in the desktop app" text="It shows the export folders on your computer. A browser can’t look in there." />;
  const [root] = roots;
  if (!root)
    return (
      <None title="Your export folder, right here" text="Choose the folder you export your songs to. You can put them in folders here, and new exports in it upload to Pocket by themselves.">
        <button className="fs-main" title="The folder you export your songs to" onClick={() => void chooseWatchFolder()}>
          Choose folder…
        </button>
      </None>
    );
  // (With several, the ones that can be opened are shown, and it says so at the others.)
  if (roots.length === 1 && root.error)
    return (
      <None title={`Can’t open “${nameOf(root.path)}”`} text={`${root.error} It was at ${root.path}`}>
        <button className="fs-main" onClick={() => void lookNow()}>
          Try again
        </button>
      </None>
    );
  if (roots.some((r) => r.looked || r.error)) return <Browser roots={roots} />;
  return (
    <div className="fs">
      <div className="fs-none fs-soon">
        <h2>Looking in {roots.length > 1 ? 'your folders' : `“${nameOf(root.path)}”`}…</h2>
        <p>If your computer asks whether Pocket may open {roots.length > 1 ? 'them' : 'this folder'}, choose Allow.</p>
      </div>
    </div>
  );
}

const None = ({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) => (
  <div className="fs">
    <div className="fs-none">
      <FolderIcon size={54} name="" />
      <h2>{title}</h2>
      <p>{text}</p>
      {children}
    </div>
  </div>
);

interface Drag {
  items: string[];
  x: number;
  y: number;
  /** The folder it would go into. */
  over: string | null;
}

function Browser({ roots }: { roots: Root[] }) {
  const files = useWatcher((s) => s.files);
  const folders = useWatcher((s) => s.folders);
  const { at: wantedAt, back, forward, open, selected, sort, naming, filter } = useFiles();
  const at = placeNow(wantedAt, roots, folders);
  const top = topOf(roots);
  const capped = roots.some((r) => r.capped && (at === HOME || at === r.path || isInside(at, r.path)));
  const known = useWatcher((s) => s.known);
  const tracks = useLibrary((s) => s.tracks);
  const stems = useLibrary((s) => s.stems);
  const isIn = useMemo(() => {
    const have = new Set([...tracks, ...stems].map((t) => t.id));
    return (path: string) => have.has(known.get(path)?.track ?? '');
  }, [known, tracks, stems]);
  const filtering = isFiltering(filter);
  const matches = useMemo(() => (isFiltering(filter) ? matchesOf(files, filter, isIn) : null), [files, filter, isIn]);
  const rows = useMemo(() => rowsOf(at, folders, files, open, sort, matches, roots), [at, folders, files, open, sort, matches, roots]);
  const choose = (patch: Partial<FileFilter>) => {
    const next = { ...filter, ...patch };
    setFilter(next, new Set(matchesOf(files, next, isIn).folders.keys()));
  };
  // What stops passing (it was just uploaded, say) isn't picked anymore: nothing happens to files you don't see.
  useEffect(() => {
    if (!matches) return;
    const seen = new Set(rows.map((r) => r.path));
    const s = useFiles.getState();
    const still = [...s.selected].filter((p) => seen.has(p));
    if (still.length < s.selected.size) pick(still, s.lead && seen.has(s.lead) ? s.lead : null, s.anchor && seen.has(s.anchor) ? s.anchor : null);
  }, [matches, rows]);

  const list = useRef<HTMLDivElement>(null);
  // A folder that was just folded or unfolded slides.
  const [before, setBefore] = useState({ at, open, rows, filter });
  const [slide, setSlide] = useState<Slide<Row> | null>(null);
  if (before.rows !== rows || before.open !== open || before.at !== at) {
    setBefore({ at, open, rows, filter });
    setSlide(before.at === at && before.filter === filter ? slideOf(before, { open, rows }) : null);
  }
  useSlide(slide, rows, list, () => setSlide(null));

  const [view, setView] = useState({ top: 0, height: 800 });
  useEffect(() => {
    const el = list.current!;
    const seen = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight }));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // Another folder starts at its top.
  useEffect(() => void list.current?.scrollTo(0, 0), [at]);
  // The one being named has to be on screen (a new folder lands somewhere in the list).
  const namingAt = naming ? rows.findIndex((r) => r.path === naming) : -1;
  useEffect(() => reveal(list.current, namingAt), [namingAt]);

  const [drag, setDrag] = useState<Drag | null>(null);
  const playingId = usePlayer((s) => s.queue[s.index]?.trackId);
  useKeys(rows, top, at, list);

  const click = (e: React.MouseEvent, r: Row) => {
    const s = useFiles.getState();
    const from = rows.findIndex((x) => x.path === s.anchor);
    const to = rows.indexOf(r);
    if (e.shiftKey && from >= 0) return pick(rows.slice(Math.min(from, to), Math.max(from, to) + 1).filter((x) => x === r || several(x)).map((x) => x.path), r.path, s.anchor);
    if (isMac ? e.metaKey : e.ctrlKey) {
      const now = new Set(s.selected);
      if (!now.delete(r.path)) now.add(r.path);
      return pick([...now], r.path);
    }
    pick([r.path]);
  };

  const press = (e: React.PointerEvent, r: Row) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('input, button')) return;
    const was = useFiles.getState().selected.has(r.path);
    // Pressing one of several picked ones may be the start of dragging them all: only letting go picks just that one.
    const plain = !e.shiftKey && !e.metaKey && !e.ctrlKey;
    if (!was || !plain) click(e, r);
    startDrag(e, () => (useFiles.getState().selected.has(r.path) ? picked() : [r.path]).filter((p) => above(p) !== HOME), list.current!, setDrag, () => {
      if (was && plain) pick([r.path]);
    });
  };

  const first = Math.max(0, Math.floor(view.top / ROW) - 12);
  const last = Math.ceil((view.top + view.height) / ROW) + 12;
  const shown = rows.slice(first, last).map((row, i) => ({ row, i: first + i, gone: false }));
  if (slide) {
    // Also what is on its way off the screen: the rows it pushes down, or its own on their way in.
    const n = Math.ceil(view.height / ROW) + 1;
    const down = slide.from + slide.kids.length;
    if (slide.opening) rows.slice(down, down + n).forEach((row, i) => down + i >= last && shown.push({ row, i: down + i, gone: false }));
    else slide.kids.slice(0, n).forEach((row, i) => shown.push({ row, i: slide.from + i, gone: true }));
  }
  const trail = [at];
  while (trail[0] !== top && trail[0] !== HOME) trail.unshift(above(trail[0]!));
  const missing = useMemo(() => missingSongs(tracks, { files, known }).length, [tracks, files, known]);

  return (
    <div className="fs">
      <RealFiles />
      <div className="fs-bar">
        <button className="fs-tool" title={`Back (${modKey}[)`} disabled={!back.length} onClick={() => step('back')}>
          <ChevronLeft size={18} color="currentColor" />
        </button>
        <button className="fs-tool" title={`Forward (${modKey}])`} disabled={!forward.length} onClick={() => step('forward')}>
          <ChevronRight size={18} color="currentColor" />
        </button>
        <h1>{labelOf(at)}</h1>
        {missing ? (
          <button className="fs-tool" title="Songs that are in Pocket, but have no file in your folders" onClick={openMissing}>
            <FolderDown size={16} color="currentColor" />
            <i>{missing === 1 ? '1 song isn’t here' : `${missing} songs aren’t here`}</i>
          </button>
        ) : null}
        <button className="fs-pill" title="Only one kind of file" data-on={!!filter.type} data-menu-anchor="left" onClick={() => openTypeFilter(files, filter.type, (type) => choose({ type }))}>
          {filter.type ? `.${filter.type}` : 'Type'}
          <ChevronDown size={12} color="currentColor" strokeWidth={2.2} />
        </button>
        <button className="fs-pill" title="Only files that are in Pocket, or that aren’t" data-on={!!filter.pocket} data-menu-anchor="left" onClick={() => openPocketFilter(files, isIn, filter.pocket, (pocket) => choose({ pocket }))}>
          {filter.pocket === 'in' ? 'In Pocket' : filter.pocket === 'out' ? 'Not in Pocket' : 'All files'}
          <ChevronDown size={12} color="currentColor" strokeWidth={2.2} />
        </button>
        {at === HOME ? (
          <button className="fs-tool" title="Watch another folder" onClick={() => void chooseWatchFolder()}>
            <FolderPlus size={16} color="currentColor" />
            <i>Add folder</i>
          </button>
        ) : (
          <button className="fs-tool" title={`New folder (${isMac ? '⇧⌘N' : 'Ctrl+Shift+N'})`} onClick={() => void newFolder(at)}>
            <FolderPlus size={16} color="currentColor" />
            <i>New folder</i>
          </button>
        )}
        <button className="fs-tool" title={`Undo (${modKey}Z)`} onClick={() => void undo()}>
          <Undo2 size={16} color="currentColor" />
        </button>
        <button className="fs-tool" title="More" data-menu-anchor="right" onClick={() => openPlaceMenu(at)}>
          <Ellipsis size={17} color="currentColor" />
        </button>
      </div>
      <Heads sort={sort} />
      <div
        ref={list}
        className="fs-list"
        role="listbox"
        aria-multiselectable
        aria-label={labelOf(at)}
        data-drop={at || undefined}
        data-over={!!drag && drag.over === at}
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
        onPointerDown={(e) => e.target === e.currentTarget && e.button === 0 && pick([])}
        onContextMenu={(e) => {
          e.preventDefault();
          if (e.target !== e.currentTarget) return;
          pick([]);
          openPlaceMenu(at);
        }}>
        <div style={{ height: (rows.length - (slide?.opening ? slide.kids.length : 0)) * ROW + 40, pointerEvents: 'none' }} />
        <div className="fs-room" style={{ pointerEvents: 'none' }} />
        {shown.map(({ row: r, i, gone }) => (
          <FileRow
            key={r.path}
            row={r}
            top={i * ROW + 4}
            gone={gone}
            open={open.has(r.path)}
            selected={selected.has(r.path)}
            naming={naming === r.path}
            over={r.folder && drag?.over === r.path}
            playing={!r.folder && !!playingId && known.get(r.path)?.track === playingId}
            onOpen={() => (r.folder ? goTo(r.path) : playFrom(rows, r))}
            moving={!!drag?.items.includes(r.path)}
            onPress={press}
            onMenu={() => {
              if (!useFiles.getState().selected.has(r.path)) pick([r.path]);
              openMenu(picked());
            }}
          />
        ))}
        {rows.length ? null : filtering ? (
          <div className="fs-none" style={{ position: 'absolute', inset: 0 }}>
            No songs in {labelOf(at)} match
            <button className="fs-main" onClick={clearFilter}>
              Show all files
            </button>
          </div>
        ) : (
          <div className="fs-none" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            This folder is empty
          </div>
        )}
      </div>
      <div className="fs-path">
        {trail.map((p, i) => (
          <PathPart key={p} path={p} last={i === trail.length - 1} over={drag?.over === p && p !== at} />
        ))}
        <span className="fs-count">
          {capped ? 'Not everything in here is shown · ' : ''}
          {selected.size > 1 ? `${selected.size} of ` : ''}
          {filtering ? songCount(matches!.files.filter((f) => at === HOME || isInside(f.path, at)).length) : rows.length === 1 ? '1 item' : `${rows.length} items`}
        </span>
      </div>
      {drag ? (
        <div className="fs-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }}>
          {folders.some((f) => f.path === drag.items[0]) ? <FolderIcon name={nameOf(drag.items[0]!)} /> : <FileIcon path={drag.items[0]!} />}
          <span>{nameOf(drag.items[0]!)}</span>
          {drag.items.length > 1 ? <em>{drag.items.length}</em> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Picking many at once under a filter takes the files on screen, not whole folders with who knows what else in them. */
const several = (r: Row) => !r.folder || !isFiltering(useFiles.getState().filter);

/** Until it's closed, once per computer. (The first change to a file asks as well: view.ts.) */
const TOLD = 'pocket.files.told';
function RealFiles() {
  const [told] = useState(() => !!localStorage.getItem(TOLD));
  const [closed, setClosed] = useState(false);
  if (told) return null;
  return (
    <div className="fs-told" data-closed={closed} inert={closed}>
      <div className="fs-real">
        <HardDrive size={14} color="currentColor" />
        <span>These are the real files on your computer. Moving, renaming or deleting them here does the same in {FINDER}.</span>
        <button
          title="Hide this"
          aria-label="Hide this"
          onClick={() => {
            localStorage.setItem(TOLD, '1');
            setClosed(true);
          }}>
          <X size={14} color="currentColor" strokeWidth={2.2} />
        </button>
      </div>
    </div>
  );
}

function PathPart({ path, last, over }: { path: string; last: boolean; over: boolean }) {
  return (
    <>
      <button title={`Go to ${labelOf(path)}`} data-drop={path || undefined} data-over={over} onClick={() => goTo(path)}>
        <FolderIcon size={14} name={labelOf(path)} />
        {labelOf(path)}
      </button>
      {last ? null : <ChevronRight size={11} color="currentColor" />}
    </>
  );
}

const COLUMNS: { by: SortBy; label: string; className?: string }[] = [
  { by: 'name', label: 'Name' },
  { by: 'date', label: 'Date modified', className: 'fs-mid' },
  { by: 'size', label: 'Size', className: 'fs-wide fs-num' },
  { by: 'kind', label: 'Kind', className: 'fs-wide' },
];

function Heads({ sort }: { sort: SortOf }) {
  return (
    <div className="fs-heads" role="row">
      {COLUMNS.map((c) => (
        <div key={c.by} role="columnheader" className={c.className} aria-sort={sort?.by !== c.by ? 'none' : sort.up ? 'ascending' : 'descending'}>
          <button title={`Sort by ${c.label.toLowerCase()}`} className={c.className?.includes('fs-num') ? 'fs-num' : undefined} style={{ width: '100%' }} onClick={() => useFiles.setState({ sort: nextFileSort(c.by, sort) })}>
            {c.label}
            {sort?.by !== c.by ? null : sort.up ? <ChevronUp size={11} color="currentColor" /> : <ChevronDown size={11} color="currentColor" />}
          </button>
        </div>
      ))}
      <div role="columnheader">In Pocket</div>
    </div>
  );
}

function FileRow({ row: r, top, gone, open, selected, naming, over, moving, playing, onOpen, onPress, onMenu }: { row: Row; top: number; gone: boolean; open: boolean; selected: boolean; naming: boolean; over: boolean; moving: boolean; playing: boolean; onOpen: () => void; onPress: (e: React.PointerEvent, r: Row) => void; onMenu: () => void }) {
  return (
    <div
      className="fs-r"
      role="option"
      aria-hidden={gone}
      data-path={r.path}
      aria-selected={selected}
      data-over={over}
      data-moving={moving}
      data-playing={playing}
      data-drop={r.folder ? r.path : dirOf(r.path)}
      data-folder={r.folder ? r.path : undefined}
      style={{ top, pointerEvents: gone ? 'none' : undefined }}
      onPointerDown={(e) => onPress(e, r)}
      onDoubleClick={(e) => (e.target as HTMLElement).closest('input, button') || onOpen()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onMenu();
      }}>
      <span className="fs-n" style={{ paddingLeft: r.depth * 18 }}>
        {r.folder ? (
          <button className="fs-tri" tabIndex={-1} aria-expanded={open} aria-label={open ? 'Fold' : 'Unfold'} title={open ? 'Close the folder' : 'Open the folder'} onClick={() => fold(r.path)}>
            <ChevronRight size={13} color="currentColor" />
          </button>
        ) : (
          <span className="fs-tri" />
        )}
        {r.folder ? <FolderIcon name={r.name} /> : <FileIcon path={r.path} />}
        {naming ? <NameField row={r} /> : <b>{r.name}</b>}
      </span>
      <span className="fs-mid">{r.mtime ? when(r.mtime) : ''}</span>
      <span className="fs-wide fs-num">{!r.folder ? bytes(r.size) : isFiltering(useFiles.getState().filter) ? songCount(r.holds) : r.holds === 1 ? '1 item' : `${r.holds} items`}</span>
      <span className="fs-wide">{r.folder ? 'Folder' : kindOf(r.name)}</span>
      {r.folder ? <FolderStatus path={r.path} /> : isAudioFile(r.name) ? <Status row={r} /> : <span />}
    </div>
  );
}

/** Its song in Pocket, or how its upload is going. */
function Status({ row: r }: { row: Row }) {
  const known = useWatcher((s) => s.known.get(r.path));
  const track = useLibrary((s) => (known?.track ? findTrack(s, known.track) : undefined));
  const upload = useUploads((s) => {
    const i = s.items.find((x) => x.key === r.path && x.status !== 'done');
    return !i ? null : i.status === 'error' ? 'Didn’t upload' : i.status === 'queued' ? 'Waiting to upload' : i.status === 'finishing' ? 'Finishing…' : `Uploading ${i.size ? Math.round((i.sent / i.size) * 100) : 0}%`;
  });
  if (upload) return <span>{upload}</span>;
  if (!track) return <span style={{ opacity: 0.75 }}>Not in Pocket</span>;
  return (
    <span className="fs-in" title={`${track.title} is in Pocket`}>
      <Check size={12} color="#9FD8A4" strokeWidth={3} />
      <i>{track.title}</i>
    </span>
  );
}

function FolderStatus({ path }: { path: string }) {
  const problem = useWatcher((s) => s.roots.find((x) => x.path === path)?.error);
  const id = useWatcher((s) => s.links.find((l) => l.path === path && l.keep)?.collection);
  const name = useLibrary((s) => s.collections.find((c) => c.id === id)?.name);
  if (problem)
    return (
      <span className="fs-in" title={problem} style={{ color: colors.danger }}>
        <i>Can’t open it</i>
      </span>
    );
  return name ? (
    <span className="fs-in" title={`New songs in here join ${name}`}>
      <Layers size={12} color="currentColor" />
      <i>{name}</i>
    </span>
  ) : (
    <span />
  );
}

function NameField({ row: r }: { row: Row }) {
  const [text, setText] = useState(r.name);
  const done = useRef(false);
  const save = async (el: HTMLInputElement) => {
    if (done.current) return;
    done.current = true;
    if (await rename(r.path, text)) return;
    done.current = false;
    el.focus();
  };
  return (
    <input
      autoFocus
      value={text}
      aria-label="Name"
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.target.setSelectionRange(0, r.folder || r.name.lastIndexOf('.') < 1 ? r.name.length : r.name.lastIndexOf('.'))}
      onBlur={(e) => void save(e.target)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') void save(e.currentTarget);
        if (e.key === 'Escape') {
          done.current = true;
          useFiles.setState({ naming: null });
        }
      }}
    />
  );
}

/** Every name has its own color, always the same one. */
const FolderIcon = ({ size = 19, name }: { size?: number; name: string }) => {
  const { tint } = monogram(name);
  const back = 'M1 4.2C1 3.3 1.7 2.6 2.6 2.6h3.6c.5 0 .9.2 1.2.5l1 1h7c.9 0 1.6.7 1.6 1.6v3H1z';
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden>
      <path d={back} fill={tint} />
      <path d={back} fill="rgba(0,0,0,.32)" />
      <rect x="1" y="5.8" width="16" height="10" rx="1.7" fill={tint} />
    </svg>
  );
};

/** A song's is the color of its cover in Pocket. */
function FileIcon({ path }: { path: string }) {
  const name = nameOf(path);
  const id = useWatcher((s) => s.known.get(path)?.track);
  const title = useLibrary((s) => (id ? findTrack(s, id)?.title : undefined));
  const audio = isAudioFile(name);
  const fill = audio ? monogram(title ?? titleFromFilename(name)).tint : extOf(name) === 'flp' ? '#F2A25C' : '#55555E';
  return (
    <svg width={19} height={19} viewBox="0 0 18 18" aria-hidden>
      <path d="M4.4 1h6.3L15 5.3v10.3c0 .8-.6 1.4-1.4 1.4H4.4C3.6 17 3 16.4 3 15.6V2.4C3 1.6 3.6 1 4.4 1z" fill={fill} />
      <path d="M10.7 1 15 5.3h-3.3c-.6 0-1-.4-1-1z" fill="rgba(0,0,0,.3)" />
      {audio ? <path d="M5.4 10.2v2M7.2 8.4v5.6M9 9.4v3.6M10.8 7.8v6.8M12.6 10v2.4" stroke="#141416" strokeWidth="1.25" strokeLinecap="round" /> : null}
    </svg>
  );
}

// ---------------------------------------------------------------- opening, menus

const trackOf = (path: string) => findTrack(useLibrary.getState(), useWatcher.getState().known.get(path)?.track ?? '');

const songCount = (n: number) => (n === 1 ? '1 song' : `${n} songs`);

/** Double-click, like in the library: plays it, and then the songs under it. */
function playFrom(rows: Row[], r: Row) {
  const track = trackOf(r.path);
  if (!track) return notInPocket(r);
  // Several files can be versions of one song.
  const ids = [...new Set(rows.flatMap((x) => (x.folder ? [] : (trackOf(x.path)?.id ?? []))))];
  void usePlayer.getState().playTracks(ids, ids.indexOf(track.id), '/files');
}

/** Enter, like in the library: its page. */
function openRow(r: Row) {
  if (r.folder) return goTo(r.path);
  const track = trackOf(r.path);
  if (track) return openTrack(track.id);
  notInPocket(r);
}

function notInPocket(r: Row) {
  if (isAudioFile(r.name)) return ui.toast(`${r.name} isn’t in Pocket yet`, { label: 'Upload', onPress: () => void uploadFiles([r.path]) });
  void showInFinder(r.path);
}

const ic = { size: 18, color: '#C9C9CE', strokeWidth: 1.7 };

function openMenu(paths: string[]) {
  const { folders, files, links, roots } = useWatcher.getState();
  const watched = roots.filter((r) => paths.includes(r.path));
  if (watched.length) return watched.length === 1 && paths.length === 1 ? openRootMenu(watched[0]!) : undefined;
  const one = paths.length === 1 ? paths[0]! : null;
  const isDir = !!one && folders.some((f) => f.path === one);
  const track = one && !isDir ? trackOf(one) : undefined;
  const inside = files.filter((f) => isAudioFile(nameOf(f.path)) && paths.some((p) => f.path === p || isInside(f.path, p)));
  const missing = inside.filter((f) => !trackOf(f.path)).map((f) => f.path);
  const link = isDir ? links.find((l) => l.path === one && l.keep) : undefined;
  const linked = link && collectionById(link.collection);
  // (Several can be from different folders: then it's made where the page is.)
  const dirs = new Set(paths.map(dirOf));
  const dir = dirs.size === 1 ? [...dirs][0]! : useFiles.getState().at || rootOf(paths[0]!)!;
  const groups: SheetAction[][] = [
    [
      ...(isDir ? [{ label: 'Open', icon: <FolderOpen {...ic} />, onPress: () => goTo(one!) }] : []),
      ...(track ? [{ label: 'Open song', icon: <Square {...ic} />, onPress: () => openTrack(track.id) }] : []),
      ...(track?.currentVersion ? [{ label: 'Play', icon: <Play {...ic} />, onPress: () => void usePlayer.getState().playTracks([track.id]) }] : []),
      ...(missing.length ? [{ label: missing.length === 1 ? 'Upload to Pocket' : `Upload ${missing.length} songs to Pocket`, icon: <Upload {...ic} />, onPress: () => void uploadFiles(missing) }] : []),
      ...(isDir && inside.length ? [{ label: 'Turn into a collection…', icon: <ListPlus {...ic} />, onPress: () => openFolderToCollection(one!) }] : []),
      ...(link && linked ? [{ label: `Stop adding to ${linked.name}`, icon: <Layers {...ic} />, onPress: () => stopAdding(link) }] : []),
    ],
    [
      { label: paths.length === 1 ? 'New folder with this' : `New folder with these ${paths.length}`, icon: <FolderPlus {...ic} />, onPress: () => void newFolder(dir, paths) },
      ...(one ? [{ label: 'Rename', icon: <Pencil {...ic} />, onPress: () => useFiles.setState({ naming: one }) }] : []),
      ...(one ? [{ label: `Show in ${FINDER}`, icon: <HardDrive {...ic} />, onPress: () => void showInFinder(one) }] : []),
    ],
    [{ label: `Move to ${TRASH}`, icon: <Trash2 {...ic} color="#F07A6E" />, destructive: true, onPress: () => void trash(paths) }],
  ];
  ui.actions({ title: one ? nameOf(one) : `${paths.length} items`, actions: groups.filter((g) => g.length).flatMap((g) => g.map((a, i) => ({ ...a, separatorBefore: i === 0 }))) });
}

/** A watched folder, among the others. */
function openRootMenu(r: Root) {
  ui.actions({
    title: labelOf(r.path),
    subtitle: r.error ?? r.path,
    actions: [
      ...(r.error ? [{ label: 'Try again', icon: <FolderOpen {...ic} />, onPress: () => void lookNow() }, { label: 'Find it…', icon: <HardDrive {...ic} />, onPress: () => void chooseWatchFolder(r.path) }] : []),
      ...(r.error ? [] : [
        { label: 'Open', icon: <FolderOpen {...ic} />, onPress: () => goTo(r.path) },
        { label: 'New folder in it', icon: <FolderPlus {...ic} />, onPress: () => void newFolder(r.path) },
        { label: `Show in ${FINDER}`, icon: <HardDrive {...ic} />, onPress: () => void showInFinder(r.path) },
      ]),
      { label: 'Stop watching', icon: <X {...ic} />, separatorBefore: true, onPress: () => removeWatchFolder(r.path) },
    ],
  });
}

function openPlaceMenu(at: string) {
  const { sort } = useFiles.getState();
  ui.actions({
    title: labelOf(at),
    actions: [
      ...(at === HOME ? [] : [{ label: 'New folder', icon: <FolderPlus {...ic} />, onPress: () => void newFolder(at) }]),
      { label: 'Watch another folder…', icon: <FolderPlus {...ic} />, onPress: () => void chooseWatchFolder() },
      ...(at !== HOME && above(at) !== HOME && rootOf(at) ? [{ label: 'Turn into a collection…', icon: <ListPlus {...ic} />, onPress: () => openFolderToCollection(at) }] : []),
      ...(at === HOME ? [] : [{ label: `Show in ${FINDER}`, icon: <HardDrive {...ic} />, onPress: () => void showInFinder(at) }]),
      ...COLUMNS.map((c, i) => ({ label: `Sort by ${c.label.toLowerCase()}`, icon: i ? undefined : <ArrowUpDown {...ic} />, separatorBefore: !i, selected: sort?.by === c.by, onPress: () => useFiles.setState({ sort: sort?.by === c.by ? null : { by: c.by, up: c.by === 'name' || c.by === 'kind' } }) })),
    ],
  });
}

function openTypeFilter(files: Entry[], current: string | null, onChange: (type: string | null) => void) {
  const all = new Map<string, number>();
  for (const f of files) if (isAudioFile(nameOf(f.path))) all.set(typeOf(nameOf(f.path)), (all.get(typeOf(nameOf(f.path))) ?? 0) + 1);
  const types = [...all].sort((a, b) => b[1] - a[1] || byName(a[0], b[0]));
  ui.actions({
    title: 'File type',
    actions: [
      { label: 'All types', selected: !current, onPress: () => onChange(null) },
      ...types.map(([type, n], i) => ({ label: `.${type} · ${n}`, separatorBefore: !i, selected: current === type, onPress: () => onChange(type) })),
    ],
  });
}

function openPocketFilter(files: Entry[], isIn: (path: string) => boolean, current: FileFilter['pocket'], onChange: (pocket: FileFilter['pocket']) => void) {
  const songs = files.filter((f) => isAudioFile(nameOf(f.path)));
  const inside = songs.filter((f) => isIn(f.path)).length;
  ui.actions({
    title: 'Show',
    actions: [
      { label: 'All files', selected: !current, onPress: () => onChange(null) },
      { label: `In Pocket · ${inside}`, separatorBefore: true, selected: current === 'in', onPress: () => onChange('in') },
      { label: `Not in Pocket · ${songs.length - inside}`, selected: current === 'out', onPress: () => onChange('out') },
    ],
  });
}

// ---------------------------------------------------------------- dragging

/**
 * Follows the pointer, like the app's other drags: the browser's own would be mistaken for files dropped
 * in from outside. Holding still over a folder unfolds it, near the edge the list scrolls, Escape stops.
 */
function startDrag(e: React.PointerEvent, itemsOf: () => string[], list: HTMLElement, show: (d: Drag | null) => void, onClick: () => void) {
  const from = { x: e.clientX, y: e.clientY };
  let drag: Drag | null = null;
  let spring: ReturnType<typeof setTimeout> | undefined;
  let hovered: string | null = null;
  const place = (x: number, y: number) => {
    const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-drop]');
    const over = el?.dataset.drop ?? null;
    drag = { items: drag!.items, x, y, over: over && canDrop(drag!.items, over) ? over : null };
    show(drag);
    const target = el?.dataset.folder ?? (el?.tagName === 'BUTTON' ? over : null);
    if (target === hovered) return;
    clearTimeout(spring);
    hovered = target;
    if (target && !drag.items.includes(target)) spring = setTimeout(() => (el!.dataset.folder ? fold(target, true) : goTo(target)), 750);
  };
  const scroll = setInterval(() => {
    if (!drag) return;
    const r = list.getBoundingClientRect();
    const by = drag.y < r.top + 28 ? -9 : drag.y > r.bottom - 28 ? 9 : 0;
    if (!by || drag.x < r.left || drag.x > r.right) return;
    list.scrollTop += by;
    place(drag.x, drag.y);
  }, 16);
  const move = (ev: PointerEvent) => {
    if (!drag) {
      if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
      drag = { items: itemsOf(), ...from, over: null };
      if (!drag.items.length) return stop();
    }
    place(ev.clientX, ev.clientY);
  };
  const stop = () => {
    clearInterval(scroll);
    clearTimeout(spring);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('keydown', key, true);
    drag = null;
    show(null);
  };
  const up = () => {
    const d = drag;
    stop();
    if (!d) onClick();
    else if (d.over) void moveInto(d.items, d.over);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !drag) return;
    ev.stopPropagation();
    stop();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', stop);
  window.addEventListener('keydown', key, true);
}

// ---------------------------------------------------------------- keys

function reveal(el: HTMLElement | null, index: number) {
  if (!el || index < 0) return;
  const y = index * ROW + 4;
  if (y < el.scrollTop + 4) el.scrollTop = y - 4;
  else if (y + ROW > el.scrollTop + el.clientHeight - 4) el.scrollTop = y + ROW + 4 - el.clientHeight;
}

let typed = { text: '', at: 0 };

function useKeys(rows: Row[], top: string, at: string, list: React.RefObject<HTMLDivElement | null>) {
  useFocusEffect(
    useCallback(() => {
      const keys = (e: KeyboardEvent): boolean => {
        const s = useFiles.getState();
        const mod = isMac ? e.metaKey : e.ctrlKey;
        const key = e.key.toLowerCase();
        const paths = picked();
        const lead = rows.findIndex((r) => r.path === s.lead);
        const row = rows[lead];
        const go = (i: number) => {
          const r = rows[i];
          if (!r) return true;
          const a = e.shiftKey ? rows.findIndex((x) => x.path === s.anchor) : -1;
          if (a >= 0) pick(rows.slice(Math.min(a, i), Math.max(a, i) + 1).filter((x) => x === r || several(x)).map((x) => x.path), r.path, s.anchor);
          else pick([r.path]);
          reveal(list.current, i);
          return true;
        };
        if (mod && key === 'z') return void (e.shiftKey ? redo() : undo()), true;
        if (mod && key === 'y' && !isMac) return void redo(), true;
        if (mod && e.shiftKey && key === 'n') return at !== HOME && void newFolder(at), true;
        if (mod && key === 'a') return pick(rows.filter(several).map((r) => r.path)), true;
        if (mod && !e.shiftKey && (key === '[' || key === ']')) return step(key === '[' ? 'back' : 'forward');
        if (isMac ? mod && e.key === 'Backspace' : e.key === 'Delete') return void trash(paths), true;
        if (e.key === 'ArrowUp' && (isMac ? mod : e.altKey)) return at !== top && goTo(above(at)), true;
        if (e.key === 'ArrowDown' && mod) return row && openRow(row), true;
        if (e.metaKey || e.ctrlKey || e.altKey) return false;
        if (e.key === 'ArrowDown') return go(lead < 0 ? 0 : Math.min(rows.length - 1, lead + 1));
        if (e.key === 'ArrowUp') return go(lead < 0 ? rows.length - 1 : Math.max(0, lead - 1));
        if (e.key === 'Home') return go(0);
        if (e.key === 'End') return go(rows.length - 1);
        if (e.key === 'ArrowRight' && row?.folder) return fold(row.path, true), true;
        if (e.key === 'ArrowLeft' && row) {
          if (row.folder && s.open.has(row.path)) fold(row.path, false);
          else if (row.depth) go(rows.findIndex((r) => r.path === above(row.path)));
          return true;
        }
        if (e.key === 'F2' || (e.key === 'Enter' && isMac)) return paths.length === 1 && above(paths[0]!) !== HOME && useFiles.setState({ naming: paths[0]! }), true;
        if (e.key === 'Enter') return row && openRow(row), true;
        if (e.key === 'Escape' && s.selected.size) return pick([]), true;
        // Typing the start of a name goes to it.
        if (e.key.length === 1 && (e.key !== ' ' || (typed.text && Date.now() - typed.at < 900))) {
          typed = { text: (Date.now() - typed.at < 900 ? typed.text : '') + key, at: Date.now() };
          const i = rows.findIndex((r) => r.name.toLowerCase().startsWith(typed.text));
          return i >= 0 ? go(i) : true;
        }
        return false;
      };
      pageKeys.current = keys;
      return () => {
        if (pageKeys.current === keys) pageKeys.current = null;
      };
    }, [rows, top, at, list]),
  );
}

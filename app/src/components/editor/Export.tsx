// The editor's Export button and the panel it opens. The button turns into the progress of the export,
// and says so when it's done.
import { ChevronRight, Laptop, RotateCw, X } from 'lucide-react-native';
import { type ReactNode, useState } from 'react';

import { AppIcon } from '@/components/AppIconPicker';
import { openTrack } from '@/components/stems';
import { isLocalId } from '@/lib/localLibrary';
import { modKey } from '@/lib/desktop';
import { thisDevice, useUploadTo } from '@/lib/uploadTo';
import { ui, useUi } from '@/stores/ui';
import { cancelExport, type ExportTo, lastKind, lastTo, reset, retryExport, startExport, useExporting } from './exporting';
import { factsOf, kindsFor } from './kinds';
import { heard, savesOnlySelected, shapeOf, songsUsed } from './save';
import { projectName, useEditor } from './store';


const keep = (e: React.MouseEvent) => e.preventDefault(); // the space bar stays the track's

/** An arrow out of a tray. It lifts when you point at it, and keeps going while something is on its way. */
const ExportIcon = () => (
  <svg className="ed-out" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 14.5V18a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3.5" />
    <g>
      <path d="M12 15V3.5M7.2 8.2 12 3.4l4.8 4.8" />
    </g>
  </svg>
);
const CheckIcon = () => (
  <svg className="ed-check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path pathLength={1} d="M4.5 12.8 9.6 18 19.5 7" />
  </svg>
);

export const openExport = () => {
  if (useUi.getState().dialog || ['making', 'sending'].includes(useExporting.getState().phase)) return;
  // One that's done or failed makes room for the next.
  if (useExporting.getState().phase === 'done') reset();
  ui.custom({ title: 'Export', width: 336, render: () => <Panel /> });
};

/** ⌘E: opens under the button, like a click on it. */
export function exportByKey() {
  document.querySelector('.ed-export')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  openExport();
}

/** `ready`: there's something to export. Without it, it's only there while an export is going on. */
export function ExportButton({ ready }: { ready: boolean }) {
  const { phase, label, progress, error, track } = useExporting();
  const open = useUi((s) => s.dialog?.kind === 'custom' && s.dialog.title === 'Export');
  if (phase === 'idle') {
    return ready ? (
      <button type="button" className="ed-b ed-main ed-export" title={`Export  ${modKey}E`} aria-expanded={open} data-menu-anchor="right" onMouseDown={keep} onClick={openExport}>
        <ExportIcon />
        Export
      </button>
    ) : null;
  }
  const busy = phase === 'making' || phase === 'sending';
  const face = (
    <>
      {phase === 'done' ? <CheckIcon /> : phase === 'failed' ? <RotateCw size={14} color="currentColor" strokeWidth={2.4} /> : <ExportIcon />}
      <span>{label}</span>
      {busy ? <em>{Math.round(progress * 100)}%</em> : phase === 'done' && track ? <ChevronRight size={14} color="currentColor" strokeWidth={2.4} /> : null}
    </>
  );
  return (
    <div className="ed-export ed-going" data-phase={phase} data-menu-anchor="right">
      <button
        type="button"
        title={phase === 'failed' ? `${(error ?? '').replace(/([^.!?])$/, '$1.')} Click to try again.`.trim() : phase === 'done' && track ? 'Open it' : undefined}
        disabled={busy || (phase === 'done' && !track)}
        onMouseDown={keep}
        onClick={() => (phase === 'failed' ? retryExport() : track && (reset(), openTrack(track)))}>
        <span className="ed-face">{face}</span>
        {/* The same again in the button's own colors, uncovered from the left as it gets there. */}
        <span className="ed-face ed-filled" aria-hidden style={{ clipPath: phase === 'failed' ? 'inset(0 100% 0 0)' : `inset(0 ${(1 - progress) * 100}% 0 0)` }}>
          {face}
        </span>
      </button>
      {phase === 'sending' || phase === 'failed' ? (
        <button type="button" className="ed-no" title={phase === 'failed' ? 'Leave it' : 'Cancel'} aria-label={phase === 'failed' ? 'Leave it' : 'Cancel'} onMouseDown={keep} onClick={cancelExport}>
          <X size={12} color="currentColor" strokeWidth={2.6} />
        </button>
      ) : null}
      <span className="ed-sr" role="status">
        {busy ? '' : `${label} ${error ?? ''}`}
      </span>
    </div>
  );
}

function Panel() {
  const name = useEditor(projectName);
  const edit = useEditor((s) => s.edit);
  const setting = useUploadTo((s) => s.to);
  const [to, setTo] = useState(lastTo);
  const [what, setWhat] = useState('one');
  /** Each place has its own: songs in Pocket are usually WAVs, what you send is smaller. */
  const [kinds, setKinds] = useState(() => ({ ...lastKind }));
  const [local, setLocal] = useState(setting === 'device');
  const shape = shapeOf(edit);
  const clips = heard().length;
  const songs = songsUsed(edit).slice(0, 5);
  const pocket = to === 'pocket';
  const each = savesOnlySelected() ? `The ${clips} selected clips, each on its own` : `Each clip on its own (${clips})`;
  const options = [
    { id: 'one', label: pocket ? 'A new song' : 'One file' },
    ...(pocket ? songs.map((t) => ({ id: t.id, label: `A new version of “${t.title}”` })) : []),
    ...(clips > 1 ? [{ id: 'each', label: each }] : []),
  ];
  const picked = options.some((o) => o.id === what) ? what : 'one';
  const song = songs.find((t) => t.id === picked);

  if (!shape) return <p className="ed-panel">Every clip is muted, so there’s nothing to export.</p>;
  const choices = kindsFor(shape);
  const kind = choices.some((k) => k.id === kinds[to]) ? kinds[to] : 'wav';
  const go = () => {
    ui.dismiss();
    const e: ExportTo = pocket ? { to, kind, what: song ? { versionOf: song.id } : picked === 'each' ? 'songs' : 'song', local } : { to: 'computer', kind, what: picked === 'each' ? 'files' : 'file' };
    void startExport(e);
  };
  return (
    <form
      className="ed-panel"
      onSubmit={(e) => {
        e.preventDefault();
        go();
      }}>
      <div className="ed-tos" role="radiogroup" aria-label="Where to">
        <To on={pocket} label="Pocket" sub="In your library" icon={<AppIcon size={26} />} onPick={() => setTo('pocket')} />
        <To on={!pocket} label="This computer" sub="As a file" icon={<Laptop size={22} color="currentColor" strokeWidth={1.6} />} onPick={() => setTo('computer')} />
      </div>
      {options.length > 1 ? (
        <div role="radiogroup" aria-label="What">
          {options.map((o) => (
            <label key={o.id} className="ed-opt">
              <input type="radio" name="what" checked={picked === o.id} onChange={() => setWhat(o.id)} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      ) : null}
      {song ? null : (
        <label className="ed-line">
          <span>Name</span>
          <input type="text" value={name} placeholder="Untitled" spellCheck={false} onChange={(e) => useEditor.setState({ name: e.target.value })} />
        </label>
      )}
      {pocket && !song && setting === 'ask' ? (
        <label className="ed-line">
          <span>Keep it</span>
          <select value={local ? 'here' : 'cloud'} onChange={(e) => setLocal(e.target.value === 'here')}>
            <option value="cloud">In the cloud, for all your devices</option>
            <option value="here">Only on {thisDevice}</option>
          </select>
        </label>
      ) : null}
      <label className="ed-line">
        <span>Kind</span>
        <select value={kind} onChange={(e) => setKinds({ ...kinds, [to]: e.target.value })}>
          {choices.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </label>
      <p>
        {factsOf(kind, shape)}
        {pocket && (song ? isLocalId(song.id) : local) ? ` · only on ${thisDevice}` : ''}
      </p>
      {/* Focused, so Return exports. */}
      <button autoFocus type="submit" className="ed-b ed-main">
        <ExportIcon />
        {pocket ? 'Add to Pocket' : 'Save to this computer'}
      </button>
    </form>
  );
}

function To({ on, label, sub, icon, onPick }: { on: boolean; label: string; sub: string; icon: ReactNode; onPick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={on} className="ed-to" onClick={onPick}>
      {icon}
      <b>{label}</b>
      <small>{sub}</small>
    </button>
  );
}

import { bulletsToNotes, generalNotes, notesToBullets, type NotesStyle, type Track } from '@shared/types';
import { AlignLeft, List, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, TextInput, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom } from './desktop/dom';
import { Field, IconButton, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const SAVE_AFTER_MS = 700;
/** Points shown on the phone before you tap to see them all. */
const MAX_BULLETS = 12;
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Could not save notes.');
const PLACEHOLDER = 'Lyrics, mix to-dos, ideas… anything not tied to a moment in the track.';

type Notes = { text: string; bullets: string; style: NotesStyle };
type NotesPatch = { notesText?: string; notesBullets?: string; notesStyle?: NotesStyle };
const notesOf = (t: Track): Notes => ({ ...generalNotes(t), style: t.notesStyle ?? 'text' });
/** Only what changed: writing in one never touches the other, here or on another device. */
const diff = (from: Notes, to: Notes): NotesPatch => ({
  ...(to.text !== from.text ? { notesText: to.text } : {}),
  ...(to.bullets !== from.bullets ? { notesBullets: to.bullets } : {}),
  ...(to.style !== from.style ? { notesStyle: to.style } : {}),
});
const same = (a: Notes, b: Notes) => a.text === b.text && a.bullets === b.bullets && a.style === b.style;

async function save(track: Track, patch: NotesPatch) {
  const updated = await api.updateTrack(track.id, patch);
  useLibrary.getState().upsertTrack(updated);
}

/**
 * Free-form notes for the whole track (lyrics, mix to-dos, ideas): not pinned to a time. A text
 * area and a list of bullet points, kept apart: the switch only picks which one shows. Desktop: edits inline and saves as you type. iPhone: tap to edit
 * in a bottom sheet (which rides above the keyboard).
 */
export function GeneralNotes({ track, title = 'Notes' }: { track: Track; title?: string }) {
  // Keyed by track so switching tracks in the same tab starts with a fresh editor.
  return web ? <InlineNotes key={track.id} track={track} title={title} /> : <TapToEditNotes track={track} title={title} />;
}

/** Text ⇄ bullets switch. */
export function NotesStyleToggle({ style, onChange }: { style: NotesStyle; onChange: (s: NotesStyle) => void }) {
  const size = web ? 13 : 16;
  const seg = (s: NotesStyle, label: string, Icon: typeof List) => {
    const on = style === s;
    return (
      <Touchable
        key={s}
        onPress={() => !on && onChange(s)}
        haptics
        accessibilityLabel={label}
        accessibilityState={{ selected: on }}
        {...(web ? ({ dataSet: { hint: label } } as object) : null)}
        style={[styles.seg, on && { backgroundColor: colors.surfaceHigh }]}>
        <Icon size={size} color={on ? colors.text : colors.textFaint} strokeWidth={2} />
      </Touchable>
    );
  };
  return (
    <View style={styles.segs}>
      {seg('text', 'Write as text', AlignLeft)}
      {seg('list', 'Write as bullet points', List)}
    </View>
  );
}

/** Keystrokes this close together undo as one step. */
const TYPING_GROUP_MS = 800;
/** "type" (coalesced into one undo step per burst) or "action" (its own step: new/deleted point). */
type EditKind = 'type' | 'action';

function InlineNotes({ track, title }: { track: Track; title: string }) {
  const [notes, setNotes] = useState<Notes>(() => notesOf(track));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<React.ComponentRef<typeof View>>(null);
  // ⌘Z / ⌘⇧Z (⌘Y): our own history so it covers adding/deleting points too, not just typing.
  const history = useRef({ past: [] as Notes[], future: [] as Notes[], lastAt: 0, lastKind: 'action' as EditKind });
  const current = useRef<Notes>(notes);
  /** What's saved (or on its way there). Different from `current` = something here isn't saved yet. */
  const saved = useRef<Notes>(notes);

  const show = (next: Notes) => {
    current.current = next;
    setNotes(next);
  };

  // Take edits from other devices, unless there's something here that isn't saved yet. (Just having
  // the cursor in the box doesn't count: saving later would write the old text over the new one.)
  const { text: savedText, bullets: savedBullets, style: savedStyle } = notesOf(track);
  useEffect(() => {
    if (!same(saved.current, current.current)) return;
    const next = { text: savedText, bullets: savedBullets, style: savedStyle };
    saved.current = next;
    current.current = next;
    setNotes(next);
  }, [savedText, savedBullets, savedStyle]);

  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const before = saved.current;
    const now = current.current;
    if (same(before, now)) return;
    saved.current = now;
    setStatus('saving');
    try {
      await save(track, diff(before, now));
      setStatus('saved');
    } catch (e) {
      // Counts as unsaved again, so the next try sends it.
      saved.current = before;
      setStatus('idle');
      report(e);
    }
  };

  const change = (part: Partial<Notes>, kind: EditKind = 'type') => {
    const h = history.current;
    const at = Date.now();
    if (!(kind === 'type' && h.lastKind === 'type' && at - h.lastAt < TYPING_GROUP_MS)) {
      h.past.push(current.current);
      if (h.past.length > 200) h.past.shift();
    }
    h.future = [];
    h.lastAt = at;
    h.lastKind = kind;
    show({ ...current.current, ...part });
    setStatus('idle');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  };

  const switchStyle = (style: NotesStyle) => {
    // What's typed next is a new undo step, not part of the burst from before.
    history.current.lastKind = 'action';
    show({ ...current.current, style });
    void flush();
  };

  // Leaving the page (or closing the window) mid-sentence saves what's there.
  useEffect(() => {
    const saveNow = () => void flush();
    window.addEventListener('pagehide', saveNow);
    // Couldn't save while offline: try again as soon as there's a connection.
    window.addEventListener('online', saveNow);
    return () => {
      window.removeEventListener('pagehide', saveNow);
      window.removeEventListener('online', saveNow);
      saveNow();
    };
    // flush only reads refs and the track it was made for; the editor is keyed by track.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Undo/redo while you're working in the notes (typing in them, or just clicked in them).
  useEffect(() => {
    if (!web) return;
    let armed = false;
    const inside = (n: EventTarget | null) => !!n && ((box.current as unknown as HTMLElement | null)?.contains(n as Node) ?? false);
    const onDown = (e: PointerEvent) => (armed = inside(e.target));
    const restore = (from: Notes[], to: Notes[]) => {
      const snap = from.pop();
      if (!snap) return;
      to.push(current.current);
      history.current.lastKind = 'action';
      show(snap);
      void flush();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !(armed || inside(document.activeElement))) return;
      const k = e.key.toLowerCase();
      const h = history.current;
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        restore(h.past, h.future);
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        restore(h.future, h.past);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
    // flush only reads refs and the track it was made for; the editor is keyed by track.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <View ref={box}>
      <View style={styles.head}>
        <Text style={styles.title}>{title}</Text>
        <View style={{ flex: 1 }} />
        <Text style={styles.status}>{status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}</Text>
        <NotesStyleToggle style={notes.style} onChange={switchStyle} />
      </View>
      {notes.style === 'list' ? (
        <BulletEditor text={notes.bullets} onChange={(bullets, kind) => change({ bullets }, kind)} onLeave={() => void flush()} />
      ) : (
        <Field multiline value={notes.text} onChangeText={(text) => change({ text })} onBlur={() => void flush()} placeholder={PLACEHOLDER} style={styles.area} />
      )}
    </View>
  );
}

type InputRef = React.ComponentRef<typeof TextInput>;

/**
 * Desktop bullet list, just text on the page. There's always a gray "ghost" point at the end: click it
 * and it becomes a real (white) point you're typing in, with a new ghost below. Enter starts a new
 * point, Backspace on an empty one removes it, and each point has an × to delete it.
 */
function BulletEditor({ text, onChange, onLeave }: { text: string; onChange: (v: string, kind: EditKind) => void; onLeave: () => void }) {
  const parse = (t: string) => notesToBullets(t);
  // Edited as a list (re-reading the text on every keystroke would eat trailing spaces); taken
  // from the text again only when it changes from outside (another device, undo).
  const [bullets, setBullets] = useState(() => parse(text));
  const [seen, setSeen] = useState(text);
  if (text !== seen) {
    setSeen(text);
    if (text !== bulletsToNotes(bullets)) setBullets(parse(text));
  }
  const refs = useRef<(InputRef | null)[]>([]);
  const focusAt = useRef<number | null>(null);
  const box = useRef<React.ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (focusAt.current == null) return;
    refs.current[focusAt.current]?.focus();
    focusAt.current = null;
  });

  const write = (next: string[], kind: EditKind) => {
    setBullets(next);
    const t = bulletsToNotes(next);
    setSeen(t);
    onChange(t, kind);
  };
  // Leaving the list drops points that never got any text (so the ghost stays the only empty one).
  const leave = () =>
    setTimeout(() => {
      const el = box.current as unknown as HTMLElement | null;
      if (el?.contains(document.activeElement)) return;
      const kept = bullets.filter((b) => b.trim() !== '' || b.includes('\n'));
      if (kept.length !== bullets.length) {
        setBullets(kept);
        const t = bulletsToNotes(kept);
        setSeen(t);
        if (t !== text) onChange(t, 'type');
      }
      onLeave();
    }, 0);
  const startNew = () => {
    focusAt.current = bullets.length;
    write([...bullets, ''], 'action');
  };

  return (
    <View ref={box} style={styles.list}>
      {bullets.map((b, i) => (
        <BulletRow
          key={i}
          inputRef={(r) => {
            refs.current[i] = r;
          }}
          value={b}
          onFocusRow={() => refs.current[i]?.focus()}
          onDelete={() => {
            focusAt.current = null;
            write(
              bullets.filter((_, j) => j !== i),
              'action',
            );
          }}
          onChangeText={(v) =>
            write(
              bullets.map((x, j) => (j === i ? v : x)),
              'type',
            )
          }
          onBlur={leave}
          onKeyPress={(e) => {
            const ne = e.nativeEvent as unknown as KeyboardEvent;
            if (ne.key === 'Enter' && !ne.shiftKey) {
              ne.preventDefault?.();
              focusAt.current = i + 1;
              write([...bullets.slice(0, i + 1), '', ...bullets.slice(i + 1)], 'action');
            } else if (ne.key === 'Backspace' && b === '') {
              ne.preventDefault?.();
              focusAt.current = i > 0 ? i - 1 : bullets.length > 1 ? 0 : null;
              write(
                bullets.filter((_, j) => j !== i),
                'action',
              );
            } else if (ne.key === 'ArrowUp' && i > 0 && !b.includes('\n')) {
              refs.current[i - 1]?.focus();
            } else if (ne.key === 'ArrowDown' && !b.includes('\n')) {
              if (i < bullets.length - 1) refs.current[i + 1]?.focus();
              else if (b) startNew();
            }
          }}
        />
      ))}
      <GhostRow first={!bullets.length} onPress={startNew} />
    </View>
  );
}

function BulletRow({
  inputRef,
  value,
  onFocusRow,
  onDelete,
  ...input
}: {
  inputRef: (r: InputRef | null) => void;
  value: string;
  onFocusRow: () => void;
  onDelete: () => void;
} & Pick<React.ComponentProps<typeof TextInput>, 'onChangeText' | 'onFocus' | 'onBlur' | 'onKeyPress'>) {
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <View
      {...dom({
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        // The whole row is the text box: clicking beside the words still puts the cursor there.
        onMouseDown: (e: MouseEvent) => {
          if ((e.target as HTMLElement).tagName !== 'TEXTAREA' && !(e.target as HTMLElement).closest('button, [role="button"]')) {
            e.preventDefault();
            onFocusRow();
          }
        },
      })}
      style={[styles.bulletRow, styles.editRow, { cursor: focused ? 'text' : ('default' as 'auto') } as object, hover && { backgroundColor: colors.hover }]}>
      <View style={[styles.dot, styles.dotOn]} />
      <TextInput
        ref={inputRef}
        value={value}
        multiline
        rows={1}
        selectionColor={colors.text}
        {...input}
        onFocus={(e) => {
          setFocused(true);
          input.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          input.onBlur?.(e);
        }}
        style={[
          styles.bulletInput,
          web && ({ outlineStyle: 'none', fieldSizing: 'content', caretColor: colors.text, resize: 'none', cursor: focused ? 'text' : 'default' } as object),
        ]}
      />
      <View style={{ width: 22, opacity: hover || focused ? 1 : 0 }}>
        <IconButton label="Delete this point" size={22} onPress={onDelete}>
          <X size={12} color={colors.textDim} strokeWidth={2.2} />
        </IconButton>
      </View>
    </View>
  );
}

/** The gray point at the end that you click to write a new one. */
function GhostRow({ first, onPress }: { first: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  return (
    <View
      {...dom({
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onMouseDown: (e: MouseEvent) => {
          e.preventDefault(); // keep focus moving straight into the new point
          onPress();
        },
        role: 'button',
        'aria-label': 'Add a point',
      })}
      style={[styles.bulletRow, styles.editRow, { cursor: 'default' as 'auto' }, hover && { backgroundColor: colors.hover }]}>
      <View style={[styles.dot, { backgroundColor: hover ? colors.textDim : colors.textFaint }]} />
      <Text style={[styles.ghostText, { color: hover ? colors.textDim : colors.textFaint, opacity: first || hover ? 1 : 0 }]}>
        {first ? 'A point to remember…' : 'Add a point'}
      </Text>
    </View>
  );
}

function TapToEditNotes({ track, title }: { track: Track; title: string }) {
  const { style, ...both } = notesOf(track);
  const notes = style === 'list' ? both.bullets : both.text;
  const bullets = style === 'list' ? notesToBullets(notes).filter((b) => b.trim()) : [];
  const edit = async () => {
    const next = await ui.prompt({
      title: style === 'list' ? 'Notes · one point per “- ” line' : 'Notes',
      initial: style === 'list' && !notes ? '- ' : notes,
      placeholder: 'Lyrics, mix to-dos, ideas…',
      confirmLabel: 'Save',
      multiline: true,
      allowEmpty: true,
    });
    if (next === null || next === notes) return;
    try {
      await save(track, style === 'list' ? { notesBullets: bulletsToNotes(notesToBullets(next)) } : { notesText: next });
    } catch (e) {
      report(e);
    }
  };
  const switchStyle = (to: NotesStyle) => void save(track, { notesStyle: to }).catch(report);
  return (
    <View>
      <View style={styles.head}>
        <Text style={[styles.title, { fontSize: 13 }]}>{title}</Text>
        <View style={{ flex: 1 }} />
        <NotesStyleToggle style={style} onChange={switchStyle} />
      </View>
      <Touchable onPress={() => void edit()} style={styles.card} accessibilityLabel="Edit notes">
        {style === 'list' && bullets.length ? (
          <View style={{ gap: 6 }}>
            {bullets.slice(0, MAX_BULLETS).map((b, i) => (
              <View key={i} style={styles.bulletRow}>
                <View style={[styles.dot, { marginTop: 8 }]} />
                <Text style={[styles.body, { flex: 1 }]}>{b}</Text>
              </View>
            ))}
            {bullets.length > MAX_BULLETS ? <Text style={[styles.body, { color: colors.textDim, paddingLeft: 14 }]}>+{bullets.length - MAX_BULLETS} more</Text> : null}
          </View>
        ) : notes && style === 'text' ? (
          <Text style={styles.body} numberOfLines={12}>
            {notes}
          </Text>
        ) : (
          <Text style={[styles.body, { color: colors.textFaint }]}>{style === 'list' ? 'Add a point: a mix to-do, an idea…' : 'Add notes: lyrics, mix to-dos, ideas…'}</Text>
        )}
      </Touchable>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8, minHeight: 24 },
  title: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textDim },
  status: { fontSize: 11, color: colors.textFaint },
  area: { minHeight: 132, paddingTop: 10, paddingBottom: 10, lineHeight: 19, textAlignVertical: 'top', ...(web ? ({ overflowX: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as object) : null) },
  list: { minHeight: 132, gap: 1, marginHorizontal: -8 },
  editRow: { alignItems: 'center', minHeight: 30, paddingLeft: 10, paddingRight: 4, paddingVertical: 5, borderRadius: 6 },
  dotOn: { backgroundColor: colors.text, marginTop: 0, alignSelf: 'flex-start', top: 7 },
  ghostText: { flex: 1, fontSize: 13, lineHeight: 19 },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  dot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.textDim, marginTop: web ? 7.5 : 8 },
  bulletInput: { flex: 1, minWidth: 0, color: colors.text, fontFamily: fonts.regular, fontSize: web ? 13 : 15, lineHeight: 19, padding: 0, minHeight: 19, borderWidth: 0 },
  segs: { flexDirection: 'row', gap: 2, padding: 2, borderRadius: web ? 7 : 9, backgroundColor: colors.surface },
  seg: { width: web ? 24 : 32, height: web ? 20 : 26, borderRadius: web ? 5 : 7, alignItems: 'center', justifyContent: 'center' },
  card: { padding: 14, borderRadius: 12, backgroundColor: colors.surface },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
});

import { bulletsToNotes, generalNotes, notesToBullets, type NotesStyle, readPoint, type Track, writePoint } from '@shared/types';
import { AlignLeft, Check, List, ListTodo, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, TextInput, View } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { useLibrary } from '@/stores/library';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom } from './desktop/dom';
import { Field, IconButton, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const SAVE_AFTER_MS = 700;
/**
 * iPhone: every point starts with this, which can't be seen. Backspace in an empty text box isn't reported
 * there, but this disappearing is.
 */
const START = '\u200B';
const report = (e: unknown) => ui.toast(e instanceof ApiError ? e.message : 'Could not save notes.');
/** As in the to-do list and on timestamped notes. */
const TODO_COLOR = '#F2B880';
const PLACEHOLDER = 'Lyrics, mix to-dos, ideas… anything not tied to a moment in the track.';

type Written = { text: string; bullets: string; style: NotesStyle };
type NotesPatch = { notesText?: string; notesBullets?: string; notesStyle?: NotesStyle };
const notesOf = (t: Track): Written => ({ ...generalNotes(t), style: t.notesStyle ?? 'text' });
/** Only what changed: writing in one never touches the other, here or on another device. */
const diff = (from: Written, to: Written): NotesPatch => ({
  ...(to.text !== from.text ? { notesText: to.text } : {}),
  ...(to.bullets !== from.bullets ? { notesBullets: to.bullets } : {}),
  ...(to.style !== from.style ? { notesStyle: to.style } : {}),
});
const same = (a: Written, b: Written) => a.text === b.text && a.bullets === b.bullets && a.style === b.style;

async function save(track: Track, patch: NotesPatch) {
  const updated = await api.updateTrack(track.id, patch);
  useLibrary.getState().upsertTrack(updated);
  return updated;
}

/**
 * Free-form notes for the whole track (lyrics, mix to-dos, ideas): not pinned to a time. A text
 * area and a list of bullet points, kept apart: the switch only picks which one shows. Written right on the page
 * and saved as you type. (The text, on iPhone: in a bottom sheet, which rides above the keyboard.)
 */
export function GeneralNotes({ track, title = 'Notes', plain, reveal }: { track: Track; title?: string; /** Right on the page, without a box around it. */ plain?: boolean; /** iPhone: scrolls the page so that this can be seen. */ reveal?: Reveal }) {
  // Keyed by track so switching tracks in the same tab starts with a fresh editor.
  return <Notes key={track.id} track={track} title={title} plain={plain} reveal={reveal} />;
}
type Reveal = (row: React.ComponentRef<typeof View>) => void;

/** Text ⇄ bullets switch. */
export function NotesStyleToggle({ style, onChange, plain }: { style: NotesStyle; onChange: (s: NotesStyle) => void; plain?: boolean }) {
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
        style={[styles.seg, on && !plain && { backgroundColor: colors.surfaceHigh }]}>
        <Icon size={size} color={on ? colors.text : colors.textFaint} strokeWidth={2} />
      </Touchable>
    );
  };
  return (
    <View style={[styles.segs, plain && { backgroundColor: 'transparent', padding: 0 }]}>
      {seg('text', 'Write as text', AlignLeft)}
      {seg('list', 'Write as bullet points', List)}
    </View>
  );
}

/** Keystrokes this close together undo as one step. */
const TYPING_GROUP_MS = 800;
/** "type" (coalesced into one undo step per burst) or "action" (its own step: new/deleted point). */
type EditKind = 'type' | 'action';

function Notes({ track, title, plain, reveal }: { track: Track; title: string; plain?: boolean; reveal?: Reveal }) {
  const [notes, setNotes] = useState<Written>(() => notesOf(track));
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<React.ComponentRef<typeof View>>(null);
  // ⌘Z / ⌘⇧Z (⌘Y): our own history so it covers adding/deleting points too, not just typing.
  const history = useRef({ past: [] as Written[], future: [] as Written[], lastAt: 0, lastKind: 'action' as EditKind });
  const current = useRef<Written>(notes);
  /** What's saved (or on its way there). Different from `current` = something here isn't saved yet. */
  const saved = useRef<Written>(notes);
  /** Saves on their way. The answer to an older one doesn't know what was written since. */
  const pending = useRef(0);

  const show = (next: Written) => {
    current.current = next;
    setNotes(next);
  };

  // Take edits from other devices, unless there's something here that isn't saved yet. (Just having
  // the cursor in the box doesn't count: saving later would write the old text over the new one.)
  const { text: savedText, bullets: savedBullets, style: savedStyle } = notesOf(track);
  const take = (next: Written) => {
    if (pending.current || !same(saved.current, current.current)) return;
    saved.current = next;
    current.current = next;
    setNotes(next);
  };
  useEffect(() => {
    take({ text: savedText, bullets: savedBullets, style: savedStyle });
  }, [savedText, savedBullets, savedStyle]);

  const flush = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const before = saved.current;
    const now = current.current;
    if (same(before, now)) return;
    saved.current = now;
    setStatus('saving');
    pending.current++;
    try {
      const updated = await save(track, diff(before, now)).finally(() => pending.current--);
      setStatus('saved');
      take(notesOf(updated));
    } catch (e) {
      // Counts as unsaved again, so the next try sends it.
      saved.current = before;
      setStatus('idle');
      report(e);
    }
  };

  const change = (part: Partial<Written>, kind: EditKind = 'type') => {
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
    if (!web) {
      const away = AppState.addEventListener('change', (to) => to !== 'active' && saveNow());
      return () => {
        away.remove();
        saveNow();
      };
    }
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
    const restore = (from: Written[], to: Written[]) => {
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
        <NotesStyleToggle style={notes.style} onChange={switchStyle} plain={plain} />
      </View>
      {notes.style === 'list' ? (
        <BulletEditor text={notes.bullets} onChange={(bullets, kind) => change({ bullets }, kind)} onLeave={() => void flush()} reveal={reveal} plain={plain} />
      ) : !web ? (
        <TextCard
          text={notes.text}
          onChange={(text) => {
            change({ text }, 'action');
            void flush();
          }}
        />
      ) : (
        <Field multiline value={notes.text} onChangeText={(text) => change({ text })} onBlur={() => void flush()} placeholder={plain ? 'Lyrics, ideas, anything about the whole song' : PLACEHOLDER} accessibilityLabel="Notes about the whole song" style={[styles.area, plain && (styles.areaPlain as object)]} />
      )}
    </View>
  );
}

type InputRef = React.ComponentRef<typeof TextInput>;

/**
 * The bullet list, just text on the page. There's always a gray "ghost" point at the end: click it
 * and it becomes a real (white) point you're typing in, with a new ghost below. Enter starts a new
 * point, Backspace on an empty one removes it, and each point has an × to delete it (iPhone: the one you're in).
 * Beside the × it can be made a to-do: it gets a box to tick instead of its dot, and is on the to-do list.
 */
function BulletEditor({ text, onChange, onLeave, reveal, plain }: { plain?: boolean; text: string; onChange: (v: string, kind: EditKind) => void; onLeave: () => void; reveal?: Reveal }) {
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
    const input = refs.current[focusAt.current];
    focusAt.current = null;
    input?.focus();
    // A new point may be behind the keyboard. Once it's there: it has only just been put on the page.
    if (input && reveal) setTimeout(() => reveal(input as unknown as React.ComponentRef<typeof View>), 60);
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
      if (web) {
        const el = box.current as unknown as HTMLElement | null;
        if (el?.contains(document.activeElement)) return;
      } else if (refs.current.some((r) => r?.isFocused())) return;
      const kept = bullets.filter((b) => readPoint(b).text.trim() !== '' || b.includes('\n'));
      if (kept.length !== bullets.length) {
        setBullets(kept);
        const t = bulletsToNotes(kept);
        setSeen(t);
        if (t !== text) onChange(t, 'type');
      }
      onLeave();
    }, web ? 0 : 60);
  const startNew = () => {
    focusAt.current = bullets.length;
    write([...bullets, ''], 'action');
  };
  const addAfter = (i: number) => {
    focusAt.current = i + 1;
    // After a to-do comes another one.
    const next = writePoint({ text: '', todo: readPoint(bullets[i]!).todo, done: false });
    write([...bullets.slice(0, i + 1), next, ...bullets.slice(i + 1)], 'action');
  };
  const put = (i: number, point: string, kind: EditKind) =>
    write(
      bullets.map((x, j) => (j === i ? point : x)),
      kind,
    );
  const dropEmpty = (i: number) => {
    // An empty to-do is a plain point first.
    if (readPoint(bullets[i]!).todo) return put(i, '', 'action');
    const to = i > 0 ? i - 1 : bullets.length > 1 ? 0 : null;
    // iPhone: over to the other point first, or the keyboard starts to leave.
    if (!web && to !== null) refs.current[to]?.focus();
    focusAt.current = to;
    write(
      bullets.filter((_, j) => j !== i),
      'action',
    );
  };

  return (
    <View ref={box} style={[styles.list, plain && { minHeight: 0 }]}>
      {bullets.map((raw, i) => {
        const point = readPoint(raw);
        const b = point.text;
        return (
        <BulletRow
          key={i}
          inputRef={(r) => {
            refs.current[i] = r;
          }}
          value={b}
          todo={point.todo}
          done={point.done}
          onTodo={() => put(i, writePoint({ text: b, todo: !point.todo, done: false }), 'action')}
          onDone={() => put(i, writePoint({ text: b, todo: true, done: !point.done }), 'action')}
          onFocusRow={() => refs.current[i]?.focus()}
          onDelete={() => {
            focusAt.current = null;
            write(
              bullets.filter((_, j) => j !== i),
              'action',
            );
          }}
          onChangeText={(v) => put(i, writePoint({ ...point, text: v }), 'type')}
          onBlur={leave}
          // iPhone. Return on an empty point is how you finish, like in any list there.
          onReturn={() => (b.trim() ? addAfter(i) : refs.current[i]?.blur())}
          onEmptied={() => dropEmpty(i)}
          onKeyPress={(e) => {
            if (!web) return;
            const ne = e.nativeEvent as unknown as KeyboardEvent;
            if (ne.key === 'Enter' && !ne.shiftKey) {
              ne.preventDefault?.();
              addAfter(i);
            } else if (ne.key === 'Backspace' && b === '') {
              ne.preventDefault?.();
              dropEmpty(i);
            } else if (ne.key === 'ArrowUp' && i > 0 && !b.includes('\n')) {
              refs.current[i - 1]?.focus();
            } else if (ne.key === 'ArrowDown' && !b.includes('\n')) {
              if (i < bullets.length - 1) refs.current[i + 1]?.focus();
              else if (b) startNew();
            }
          }}
        />
        );
      })}
      <GhostRow first={!bullets.length} onPress={startNew} />
    </View>
  );
}

/** Room for each of the two buttons at the end of a point. */
const DELETE = web ? 22 : 30;

function BulletRow({
  inputRef,
  value,
  todo,
  done,
  onTodo,
  onDone,
  onFocusRow,
  onDelete,
  onReturn,
  onEmptied,
  onChangeText,
  ...input
}: {
  inputRef: (r: InputRef | null) => void;
  value: string;
  todo: boolean;
  done: boolean;
  onTodo: () => void;
  onDone: () => void;
  onFocusRow: () => void;
  onDelete: () => void;
  onReturn: () => void;
  onEmptied: () => void;
  onChangeText: (text: string) => void;
} & Pick<React.ComponentProps<typeof TextInput>, 'onFocus' | 'onBlur' | 'onKeyPress'>) {
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <View
      {...dom({
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        // The whole row is the text box: clicking beside the words still puts the cursor there.
        // (Its buttons leave the cursor where it is.)
        onMouseDown: (e: MouseEvent) => {
          if ((e.target as HTMLElement).tagName === 'TEXTAREA') return;
          e.preventDefault();
          if (!(e.target as HTMLElement).closest('button, [role="button"], [role="checkbox"]')) onFocusRow();
        },
      })}
      style={[styles.bulletRow, styles.editRow, { cursor: focused ? 'text' : ('default' as 'auto') } as object, hover && { backgroundColor: colors.hover }]}>
      {todo ? (
        <Touchable onPress={onDone} haptics hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={done ? 'Mark as not done' : 'Mark as done'} style={styles.tick}>
          <View style={[styles.box, done && { backgroundColor: colors.textFaint, borderColor: colors.textFaint }]}>{done ? <Check size={web ? 8 : 11} color={colors.bg} strokeWidth={3.4} /> : null}</View>
        </Touchable>
      ) : (
        <View style={[styles.dot, styles.dotOn]} />
      )}
      <TextInput
        ref={inputRef}
        {...(web
          ? { value, onChangeText, rows: 1 }
          : {
              value: START + value,
              onChangeText: (v: string) => {
                const next = v.replaceAll(START, '');
                if (!value && !next && !v.includes(START)) onEmptied();
                else onChangeText(next);
              },
              scrollEnabled: false,
              submitBehavior: 'submit' as const,
              returnKeyType: 'next' as const,
              onSubmitEditing: onReturn,
            })}
        multiline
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
          done && { color: colors.textFaint, textDecorationLine: 'line-through' },
          web && ({ outlineStyle: 'none', fieldSizing: 'content', caretColor: colors.text, resize: 'none', cursor: focused ? 'text' : 'default' } as object),
        ]}
      />
      <View pointerEvents={web || focused ? 'auto' : 'none'} style={{ flexDirection: 'row', width: DELETE * 2, marginVertical: web ? 0 : -4, opacity: hover || focused ? 1 : 0 }}>
        <IconButton label={todo ? 'Not a to-do' : 'Make it a to-do'} size={DELETE} onPress={onTodo}>
          <ListTodo size={web ? 13 : 17} color={todo ? TODO_COLOR : colors.textDim} strokeWidth={2} />
        </IconButton>
        <IconButton label="Delete this point" size={DELETE} onPress={onDelete}>
          <X size={web ? 12 : 16} color={colors.textDim} strokeWidth={2.2} />
        </IconButton>
      </View>
    </View>
  );
}

/** The gray point at the end that you click to write a new one. */
function GhostRow({ first, onPress }: { first: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  if (!web) {
    return (
      <Touchable onPress={onPress} haptics accessibilityLabel="Add a point" style={[styles.bulletRow, styles.editRow]}>
        <View style={[styles.dot, styles.dotOn, { backgroundColor: colors.textFaint }]} />
        <Text style={[styles.ghostText, { color: colors.textFaint }]}>{first ? 'A point to remember…' : 'Add a point'}</Text>
      </Touchable>
    );
  }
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
        title: 'Add a point',
      })}
      style={[styles.bulletRow, styles.editRow, { cursor: 'default' as 'auto' }, hover && { backgroundColor: colors.hover }]}>
      <View style={[styles.dot, { backgroundColor: hover ? colors.textDim : colors.textFaint }]} />
      <Text style={[styles.ghostText, { color: hover ? colors.textDim : colors.textFaint, opacity: first || hover ? 1 : 0 }]}>
        {first ? 'A point to remember…' : 'Add a point'}
      </Text>
    </View>
  );
}

/** iPhone: the text, as a card that opens where there's room to write. */
function TextCard({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const edit = async () => {
    const next = await ui.prompt({ title: 'Notes', initial: text, placeholder: 'Lyrics, mix to-dos, ideas…', confirmLabel: 'Save', multiline: true, allowEmpty: true });
    if (next !== null && next !== text) onChange(next);
  };
  return (
    <Touchable onPress={() => void edit()} style={styles.card} accessibilityLabel="Edit notes">
      <Text numberOfLines={12} style={[styles.body, !text && { color: colors.textFaint }]}>
        {text || 'Add notes: lyrics, mix to-dos, ideas…'}
      </Text>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8, minHeight: 24 },
  title: { fontFamily: fonts.semibold, fontSize: web ? 12 : 13, color: colors.textDim },
  status: { fontSize: web ? 11 : 12, color: colors.textFaint },
  area: { minHeight: 132, paddingTop: 10, paddingBottom: 10, lineHeight: 19, textAlignVertical: 'top', ...(web ? ({ overflowX: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as object) : null) },
  areaPlain: { height: 'auto', minHeight: 44, fieldSizing: 'content', resize: 'none', paddingTop: 0, paddingBottom: 0, paddingHorizontal: 0, backgroundColor: 'transparent', borderWidth: 0, borderRadius: 0, fontSize: 13.5, lineHeight: 21 } as object,
  list: web ? { minHeight: 132, gap: 1, marginHorizontal: -8 } : { padding: 6, borderRadius: 12, backgroundColor: colors.surface },
  editRow: { alignItems: 'center', minHeight: web ? 30 : 38, paddingLeft: 10, paddingRight: 4, paddingVertical: web ? 5 : 8, borderRadius: 6 },
  dotOn: { backgroundColor: colors.text, marginTop: 0, alignSelf: 'flex-start', top: web ? 7 : 8.5 },
  ghostText: { flex: 1, fontSize: web ? 13 : 15, lineHeight: web ? 19 : 22 },
  /** Takes as much room as the dot, so the words stay in line. */
  tick: { width: 5, alignSelf: 'flex-start', alignItems: 'center', overflow: 'visible', top: 2.5, left: web ? -2 : -4 },
  box: { width: web ? 14 : 18, height: web ? 14 : 18, borderRadius: 9, borderWidth: 1.5, borderColor: TODO_COLOR, alignItems: 'center', justifyContent: 'center' },
  bulletRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  dot: { width: 5, height: 5, borderRadius: 2.5, backgroundColor: colors.textDim, marginTop: 7.5 },
  bulletInput: { flex: 1, minWidth: 0, color: colors.text, fontFamily: fonts.regular, fontSize: web ? 13 : 15, lineHeight: web ? 19 : 22, padding: 0, paddingTop: 0, paddingBottom: 0, minHeight: web ? 19 : 22, borderWidth: 0 },
  segs: { flexDirection: 'row', gap: 2, padding: 2, borderRadius: web ? 7 : 9, backgroundColor: colors.surface },
  seg: { width: web ? 24 : 32, height: web ? 20 : 26, borderRadius: web ? 5 : 7, alignItems: 'center', justifyContent: 'center' },
  card: { padding: 14, borderRadius: 12, backgroundColor: colors.surface },
  body: { fontSize: 15, lineHeight: 21, color: colors.text },
});

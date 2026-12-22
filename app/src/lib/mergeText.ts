/** The part of `base` that differs in `to`: lines [start, end) of base became `lines`. */
function change(base: string[], to: string[]) {
  let start = 0;
  while (start < base.length && start < to.length && base[start] === to[start]) start++;
  let tail = 0;
  while (tail < base.length - start && tail < to.length - start && base[base.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
  return { start, end: base.length - tail, lines: to.slice(start, to.length - tail) };
}

/**
 * Combines two edits of the same text, line by line. Where both changed the same lines, theirs stay
 * and what was added here follows them: a song's lyrics or notes are never thrown away.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
  if (theirs === base || theirs === mine) return mine;
  if (mine === base) return theirs;
  const split = (s: string) => (s ? s.split('\n') : []);
  const b = split(base);
  const m = change(b, split(mine));
  const t = change(b, split(theirs));
  if (m.end <= t.start || t.end <= m.start) {
    const [first, second] = m.end <= t.start && !(t.end <= m.start) ? [m, t] : [t, m];
    return [...b.slice(0, first.start), ...first.lines, ...b.slice(first.end, second.start), ...second.lines, ...b.slice(second.end)].join('\n');
  }
  const start = Math.min(m.start, t.start);
  const end = Math.max(m.end, t.end);
  const old = new Set(b.slice(m.start, m.end));
  const now = new Set(t.lines);
  const added = m.lines.filter((l) => l.trim() && !old.has(l) && !now.has(l));
  return [...b.slice(0, start), ...b.slice(start, t.start), ...t.lines, ...b.slice(t.end, end), ...added, ...b.slice(end)].join('\n');
}

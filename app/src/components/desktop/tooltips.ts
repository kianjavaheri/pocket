import { colors, fonts } from '@/theme';

const DELAY = 380;
/** Going from one button to the next shows its tip at once. */
const WARM = 400;
const MOVES = 'opacity .12s, transform .16s ease-out';

/** It already says that, in full. */
const saysSo = (el: HTMLElement, label: string) =>
  el.innerText.trim() === label && ![el, ...el.querySelectorAll('*')].some((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).textOverflow === 'ellipsis');

/**
 * One tooltip for the whole app: anything with a `title` gets it (React Native's views drop that one, so theirs
 * is `dataSet: { hint }`), instead of the browser's own, which is slow
 * (and doesn't show in every desktop web view). A shortcut is set apart: "Label  ⌘K" or "Label (⌘K)".
 */
export function installTooltips(): () => void {
  const tip = document.createElement('div');
  tip.setAttribute('role', 'tooltip');
  tip.style.cssText = `position:fixed;z-index:10000;left:0;top:0;max-width:280px;padding:6px 9px;border-radius:8px;background:#2B2B31;color:${colors.text};font:12px/16px ${fonts.medium};box-shadow:0 6px 20px rgba(0,0,0,.45),0 0 0 .5px rgba(255,255,255,.09);pointer-events:none;opacity:0;display:flex;gap:8px;`;
  document.body.appendChild(tip);

  let on: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hidAt = 0;
  let shown = false;
  /** The title is moved out of the way while pointed at, or the browser would show it as well. */
  const take = (el: HTMLElement) => {
    const title = el.getAttribute('title');
    if (title === null) return;
    el.dataset.tip = title;
    el.removeAttribute('title');
  };
  // A button whose label changes under the mouse (Play, Pause).
  const watch = new MutationObserver((changes) => {
    if (!on || !(on.hasAttribute('title') || changes.some((c) => c.attributeName === 'data-hint'))) return;
    take(on);
    if (shown) show();
  });

  const textOf = (el: HTMLElement) => el.dataset.tip ?? el.dataset.hint;

  const show = () => {
    const text = on && textOf(on);
    if (!on?.isConnected || !text) return hide();
    const [, label, keys] = /^(.*?)(?: {2,}(.+)| \(((?:Ctrl|Shift|Alt|[⌘⇧⌥])[^)]*)\))?$/s.exec(text)!.filter((x, i) => i < 2 || x) as [string, string, string?];
    if (!keys && saysSo(on, label!)) return hide();
    tip.textContent = label!;
    if (keys) {
      const k = document.createElement('span');
      k.textContent = keys;
      k.style.color = colors.textDim;
      tip.appendChild(k);
    }
    const r = on.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = tip;
    const below = r.bottom + 7 + h < innerHeight - 4;
    // In a column of icons the next one stays in sight.
    const beside = on.dataset.hintSide;
    const x = beside === 'right' ? r.right + 9 : beside ? r.left - w - 9 : Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2));
    const y = beside ? Math.max(4, Math.min(innerHeight - h - 4, r.top + r.height / 2 - h / 2)) : below ? r.bottom + 7 : Math.max(4, r.top - h - 7);
    if (!shown) {
      // Straight to its button: only the last few pixels move, never the way from the button before.
      tip.style.transition = 'none';
      tip.style.opacity = '0';
      tip.style.transform = beside ? `translate(${beside === 'right' ? x - 4 : x + 4}px,${y}px)` : `translate(${x}px,${y + (below ? -4 : 4)}px)`;
      void tip.offsetWidth;
      tip.style.transition = MOVES;
    }
    tip.style.transform = `translate(${x}px,${y}px)`;
    tip.style.opacity = '1';
    shown = true;
  };
  function hide() {
    clearTimeout(timer);
    if (shown) hidAt = Date.now();
    shown = false;
    tip.style.opacity = '0';
  }
  const leave = () => {
    hide();
    watch.disconnect();
    if (on?.dataset.tip !== undefined) {
      if (!on.hasAttribute('title')) on.setAttribute('title', on.dataset.tip);
      delete on.dataset.tip;
    }
    on = null;
  };
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('[title],[data-tip],[data-hint]') ?? null;
    if (el === on) return;
    leave();
    if (!el || e.buttons) return;
    take(el);
    if (!textOf(el)) return;
    on = el;
    watch.observe(el, { attributes: true, attributeFilter: ['title', 'data-hint'] });
    timer = setTimeout(show, Date.now() - hidAt < WARM ? 0 : DELAY);
  };
  // Pressed: the tip is out of the way until the mouse comes back.
  const press = () => hide();
  document.addEventListener('pointerover', over);
  document.documentElement.addEventListener('pointerleave', leave);
  document.addEventListener('pointerdown', press, true);
  document.addEventListener('keydown', press, true);
  document.addEventListener('scroll', press, true);
  return () => {
    leave();
    document.removeEventListener('pointerover', over);
    document.documentElement.removeEventListener('pointerleave', leave);
    document.removeEventListener('pointerdown', press, true);
    document.removeEventListener('keydown', press, true);
    document.removeEventListener('scroll', press, true);
    tip.remove();
  };
}

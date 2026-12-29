import { colors } from '@/theme';
import { isDesktop } from './desktop';

/** Pocket opened in a phone's browser: held in a hand, whichever way it's turned. Not a narrow window on a computer, and not a tablet. */
export const isPhoneBrowser =
  typeof window !== 'undefined' && !isDesktop && window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 600;

/** Used with fingers: a phone, or a tablet without a mouse. The editor for a mouse and a keyboard is no use there. */
export const isTouchBrowser = typeof window !== 'undefined' && !isDesktop && window.matchMedia('(pointer: coarse)').matches;

/** What a page in a phone's browser needs to behave: no zooming in on a field that's tapped, no pulling the page around. */
export function installPhoneStyle() {
  if (!isPhoneBrowser || document.getElementById('pocket-phone')) return;
  const style = document.createElement('style');
  style.id = 'pocket-phone';
  style.textContent = `
    html, body { overscroll-behavior: none; background: ${colors.bg}; -webkit-text-size-adjust: 100%; }
    @supports (height: 100dvh) { html, body, #root { height: 100dvh !important; } }
    * { -webkit-tap-highlight-color: transparent; }
    body { touch-action: manipulation; }
    /* Safari zooms in on a field with smaller letters than this, and stays that way. */
    input, textarea, select { font-size: 16px !important; }
  `;
  document.head.appendChild(style);
  // Safari pushes the page up for the keyboard, and doesn't always bring it back. The page itself never scrolls.
  document.addEventListener('focusout', () =>
    setTimeout(() => {
      if (!/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')) window.scrollTo(0, 0);
    }, 60),
  );
}

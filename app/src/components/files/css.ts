// The Files page, in Pocket's own colors. What says these are the real files is the amber line at the top.
import { colors, fonts } from '@/theme';

/** A row and the gap under it, so picked ones next to each other stay separate pills. */
export const ROW = 34;
const GRID = 'minmax(180px, 1fr) 168px 84px 124px minmax(110px, 200px)';
const AMBER = (a: number) => `rgba(245,185,70,${a})`;
const CREAM = (a: number) => `rgba(242,239,230,${a})`;

export function installFilesCss() {
  if (document.getElementById('pocket-files')) return;
  const style = document.createElement('style');
  style.id = 'pocket-files';
  style.textContent = `
.fs { position: absolute; inset: 0; display: flex; flex-direction: column; background: ${colors.bg}; color: ${colors.text}; font: 13px ${fonts.regular}; user-select: none; -webkit-user-select: none; cursor: default; overflow: hidden; container-type: inline-size; }
.fs *, .fs-card *, .fs-form * { box-sizing: border-box; }
.fs button { font: inherit; color: inherit; border: 0; background: transparent; cursor: default; outline: 0; }
.fs button:focus-visible { box-shadow: 0 0 0 2px ${CREAM(0.45)}; }
.fs-told { display: grid; grid-template-rows: 1fr; flex-shrink: 0; transition: grid-template-rows .28s cubic-bezier(.2,.8,.2,1), opacity .2s; } .fs-told[data-closed=true] { grid-template-rows: 0fr; opacity: 0; }
.fs-real { position: relative; overflow: hidden; display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 0; padding: 0 44px; background: ${AMBER(0.1)}; color: ${colors.on}; font: 12.5px ${fonts.medium}; line-height: 17px; }
.fs-real svg { flex-shrink: 0; } .fs-real span { padding: 7px 0; }
.fs-real button { position: absolute; right: 12px; top: 50%; width: 24px; height: 24px; margin-top: -12px; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 12px; opacity: .75; transition: background .14s, opacity .14s; } .fs-real button:hover { background: ${AMBER(0.18)}; opacity: 1; }
.fs-bar { display: flex; align-items: center; gap: 4px; height: 58px; padding: 0 18px 0 14px; flex-shrink: 0; }
.fs-bar h1 { margin: 0 0 0 8px; font: 18px ${fonts.semibold}; letter-spacing: -0.3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 60px; }
.fs-tool { display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 30px; min-width: 30px; padding: 0 8px !important; border-radius: 8px; color: ${colors.textDim} !important; font: 12.5px ${fonts.medium} !important; white-space: nowrap; transition: background .14s, color .14s; }
.fs-tool:hover { background: ${colors.surfaceHigh} !important; color: ${colors.text} !important; } .fs-tool:active { background: #2A2A2F !important; }
.fs-tool i { font-style: normal; }
.fs-tool:disabled { opacity: .35; pointer-events: none; }
.fs-pill { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 9px 0 11px !important; margin-right: 4px; border-radius: 13px; background: ${colors.surface} !important; color: ${colors.textDim} !important; font: 12px ${fonts.medium} !important; white-space: nowrap; flex-shrink: 0; transition: background .14s; }
.fs-pill:hover { background: ${colors.surfaceHigh} !important; } .fs-pill[data-on=true] { background: ${colors.text} !important; color: ${colors.accentText} !important; }
.fs-heads, .fs-r { display: grid; grid-template-columns: ${GRID}; align-items: center; column-gap: 18px; padding: 0 26px 0 18px; }
.fs-heads { height: 28px; color: ${colors.textDim}; font-size: 12px; flex-shrink: 0; overflow-y: scroll; scrollbar-width: none; }
.fs-heads button { display: flex; align-items: center; gap: 4px; height: 27px; padding: 0; text-align: left; min-width: 0; } .fs-heads button:hover { color: ${colors.text}; } .fs-heads [aria-sort]:not([aria-sort=none]) button { color: ${colors.text}; font-family: ${fonts.semibold}; }
.fs-heads > :first-child { padding-left: 24px; }
.fs-num { text-align: right; justify-content: flex-end; }
.fs-list { flex: 1; min-height: 0; overflow-y: auto; position: relative; outline: 0; border-top: 1px solid ${colors.border}; }
.fs-list[data-over=true] { box-shadow: inset 0 0 0 2px ${colors.on}; }
.fs-r { position: absolute; left: 10px; right: 10px; height: ${ROW - 2}px; padding: 0 16px 0 8px; border-radius: ${ROW / 2}px; color: ${colors.textDim}; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.fs-r > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.fs-r:hover { background: ${colors.hover}; }
.fs-r[aria-selected=true] { background: ${CREAM(0.14)}; color: ${CREAM(0.72)}; }
.fs-r[data-over=true] { box-shadow: inset 0 0 0 2px ${colors.on}; background: ${AMBER(0.14)}; }
.fs-r[data-playing=true] .fs-n { color: ${colors.on}; }
.fs-r[data-moving=true] { opacity: .45; }
.fs-n { display: flex; align-items: center; gap: 8px; color: ${colors.text}; font: 13.5px ${fonts.medium}; min-width: 0; }
.fs-n b { font-weight: inherit; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fs-n > svg { flex-shrink: 0; }
.fs-tri { width: 18px; height: 24px; padding: 0; display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: ${colors.textDim} !important; } .fs-tri:hover { color: ${colors.text} !important; }
.fs-tri svg { transition: transform .28s cubic-bezier(.2,.8,.2,1); } .fs-tri[aria-expanded=true] svg { transform: rotate(90deg); }
.fs-n input { flex: 1; min-width: 40px; height: 24px; padding: 0 9px; margin: 0 2px 0 -5px; border: 0; border-radius: 12px; outline: 2px solid ${colors.accent}; outline-offset: -2px; background: ${colors.bg}; color: ${colors.text}; font: inherit; user-select: text; -webkit-user-select: text; }
.fs-in { display: flex; align-items: center; gap: 6px; } .fs-in svg { flex-shrink: 0; } .fs-in i { font-style: normal; overflow: hidden; text-overflow: ellipsis; }
.fs-path { display: flex; align-items: center; gap: 2px; height: 34px; padding: 0 18px 0 12px; border-top: 1px solid ${colors.border}; color: ${colors.textDim}; font-size: 12px; flex-shrink: 0; overflow: hidden; }
.fs-path button { display: flex; align-items: center; gap: 6px; height: 24px; padding: 0 9px; border-radius: 12px; white-space: nowrap; min-width: 0; overflow: hidden; text-overflow: ellipsis; } .fs-path button:hover { background: ${colors.surfaceHigh}; color: ${colors.text}; }
.fs-path button[data-over=true] { box-shadow: inset 0 0 0 2px ${colors.on}; background: ${AMBER(0.14)}; color: ${colors.text}; }
.fs-path > svg { flex-shrink: 0; opacity: .6; }
.fs-count { margin-left: auto; padding-left: 12px; white-space: nowrap; }
.fs-none { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 32px; text-align: center; color: ${colors.textDim}; line-height: 19px; }
.fs-none h2 { margin: 6px 0 0; font: 17px ${fonts.semibold}; color: ${colors.text}; } .fs-none p { margin: 0; max-width: 430px; }
.fs-main { height: 32px; padding: 0 15px !important; margin-top: 8px; border-radius: 9px; background: ${colors.accent} !important; color: ${colors.accentText} !important; font: 13px ${fonts.semibold} !important; } .fs-main:hover { background: #FFFDF6 !important; }
.fs-ghost { position: fixed; z-index: 900; pointer-events: none; display: flex; align-items: center; gap: 8px; max-width: 300px; height: 32px; padding: 0 13px 0 10px; border-radius: 16px; background: #2A2A2F; box-shadow: 0 6px 20px rgba(0,0,0,.5); color: ${colors.text}; font: 13px ${fonts.medium}; }
.fs-ghost span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fs-ghost em { font: 11px ${fonts.bold}; min-width: 19px; margin-right: -5px; padding: 3px 5px; border-radius: 10px; background: ${colors.on}; color: ${colors.accentText}; text-align: center; }
@container (max-width: 760px) { .fs-tool i { display: none; } .fs-heads, .fs-r { grid-template-columns: minmax(150px, 1fr) 120px minmax(90px, 150px); } .fs-wide { display: none !important; } }
@container (max-width: 480px) { .fs-heads, .fs-r { grid-template-columns: minmax(120px, 1fr) minmax(80px, 130px); } .fs-mid { display: none !important; } }


.fs-form { display: flex; flex-direction: column; gap: 14px; color: ${colors.text}; font: 13px ${fonts.regular}; }
.fs-form p { margin: 0; color: ${colors.textDim}; line-height: 18px; font-size: 12.5px; }
.fs-pick { display: flex; gap: 10px; padding: 7px 0; } .fs-pick input { margin: 2px 0 0; width: 15px; height: 15px; accent-color: ${colors.accent}; flex-shrink: 0; }
.fs-pick:has(:disabled) { opacity: .5; }
.fs-pick em { display: block; margin-top: 2px; font-style: normal; font-size: 12px; color: ${colors.textDim}; }
.fs-songs { max-height: min(340px, 45vh); overflow-y: auto; margin: -6px -8px 0; } .fs-songs .fs-pick { align-items: center; padding: 6px 8px; border-radius: 8px; } .fs-songs .fs-pick:hover { background: ${colors.hover}; } .fs-songs input, .fs-every input { margin: 0; }
.fs-songs span { min-width: 0; flex: 1; font-family: ${fonts.medium}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .fs-songs em { font-family: ${fonts.regular}; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
.fs-every { align-items: center; padding: 0 0 2px; color: ${colors.textDim}; }
.fs-to { display: flex; flex-wrap: wrap; gap: 4px; } .fs-form .fs-pill { border: 0; outline: 0; background: ${colors.surfaceHigh} !important; } .fs-form .fs-pill[data-on=true] { background: ${colors.text} !important; } .fs-form .fs-pill:focus-visible { box-shadow: 0 0 0 2px ${CREAM(0.45)}; }
.fs-buttons { display: flex; justify-content: flex-end; gap: 8px; }

.fs-card { position: absolute; right: 16px; bottom: 16px; z-index: 40; width: 344px; max-width: calc(100% - 32px); padding: 14px; border-radius: 12px; background: #1B1B1E; border: 1px solid #34343A; box-shadow: 0 16px 48px rgba(0,0,0,.55); color: ${colors.text}; font: 13px ${fonts.regular}; line-height: 18px; animation: fs-up .28s cubic-bezier(.3,1.2,.5,1); }
.fs-card h3 { margin: 0; padding-right: 26px; font: 14px ${fonts.semibold}; line-height: 19px; overflow-wrap: anywhere; }
.fs-card p { margin: 4px 0 0; color: ${colors.textDim}; overflow-wrap: anywhere; }
.fs-card ul { margin: 8px 0 0; padding: 0; list-style: none; color: ${colors.text}; font-size: 12.5px; } .fs-card li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; line-height: 20px; } .fs-card li em { font-style: normal; color: ${colors.textDim}; }
.fs-answers { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; }
.fs-answers button, .fs-later { font: 13px ${fonts.medium}; border: 0; outline: 0; cursor: default; }
.fs-answers button { display: flex; align-items: center; gap: 9px; min-height: 36px; padding: 6px 12px; border-radius: 8px; background: ${colors.surfaceHigh}; color: ${colors.text}; text-align: left; transition: background .12s; }
.fs-answers button:hover { background: #2C2C31; } .fs-answers button:active { background: #36363C; } .fs-answers button:disabled { opacity: .5; }
.fs-answers button span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .fs-answers button em { display: block; font: 11.5px ${fonts.regular}; color: ${colors.textDim}; overflow: hidden; text-overflow: ellipsis; }
.fs-answers button[data-danger=true] { color: ${colors.danger}; }
.fs-answers button:focus-visible, .fs-later:focus-visible { box-shadow: 0 0 0 2px rgba(242,239,230,.45); }
.fs-later { position: absolute; top: 9px; right: 9px; width: 26px; height: 26px; display: flex; align-items: center; justify-content: center; border-radius: 7px; background: transparent; color: ${colors.textDim}; } .fs-later:hover { background: ${colors.surfaceHigh}; color: ${colors.text}; }
.fs-soon { animation: fs-soon .3s 1s backwards; }
@keyframes fs-soon { from { opacity: 0; } }
@keyframes fs-up { from { opacity: 0; transform: translateY(14px); } }
@media (prefers-reduced-motion: reduce) { .fs-card { animation: none; } .fs-told, .fs-tri svg { transition: none; } }
`;
  document.head.appendChild(style);
}

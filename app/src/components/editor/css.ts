// The editor is only for the computer, so it's plain HTML with its own styles: presses, hovers and
// everything that opens or closes can move.
import { colors, fonts } from '@/theme';

export function installEditorCss() {
  if (document.getElementById('pocket-editor')) return;
  const style = document.createElement('style');
  style.id = 'pocket-editor';
  style.textContent = `
.ed { position: absolute; inset: 0; display: flex; flex-direction: column; min-width: 0; color: ${colors.text}; font: 13px ${fonts.regular}; user-select: none; -webkit-user-select: none; overflow: hidden; }
.ed * { box-sizing: border-box; }
.ed-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ed-head { padding: 12px 18px 10px; }
.ed-tools { padding: 0 18px 10px; flex-wrap: wrap; row-gap: 8px; }
.ed-space { flex: 1; min-width: 0; }
.ed-name { field-sizing: content; min-width: 70px; max-width: 420px; flex-shrink: 1; height: 30px; padding: 0 8px; border: 0; border-radius: 7px; outline: 0; background: transparent; color: ${colors.text}; font: 16px ${fonts.semibold}; letter-spacing: -0.3px; text-overflow: ellipsis; transition: background .15s; }
.ed-name:hover { background: ${colors.surface}; } .ed-name:focus { background: ${colors.surfaceHigh}; }

.ed-b { display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 30px; padding: 0 11px; border: 0; border-radius: 8px; background: ${colors.surfaceHigh}; color: ${colors.text}; font: 12.5px ${fonts.medium}; white-space: nowrap; cursor: default; outline: 0; flex-shrink: 0;
  transition: background .14s, color .14s, opacity .14s, box-shadow .14s, transform .28s cubic-bezier(.3,1.7,.5,1); }
.ed-b:hover { background: #2A2A2F; }
.ed-b:active { transform: scale(.94); transition-duration: .14s, .14s, .14s, .14s, .05s; }
.ed-b:focus-visible { box-shadow: 0 0 0 2px rgba(242,239,230,.45); }
.ed-b:disabled { opacity: .38; pointer-events: none; }
.ed-b svg { transition: transform .28s cubic-bezier(.3,1.7,.5,1); flex-shrink: 0; }
.ed-sq { width: 30px; padding: 0; }
.ed-main { background: ${colors.accent}; color: ${colors.accentText}; font-family: ${fonts.semibold}; }
.ed-main:hover { background: #FFFDF6; }
.ed-on { color: ${colors.on}; background: rgba(245,185,70,.14); } .ed-on:hover { background: rgba(245,185,70,.22); }
.ed-danger:hover { color: ${colors.danger}; background: rgba(240,122,110,.16); }
.ed-undo:active svg { transform: rotate(-38deg); } .ed-redo:active svg { transform: rotate(38deg); }

.ed-seg { position: relative; display: flex; padding: 2px; gap: 2px; border-radius: 9px; background: ${colors.surface}; }
.ed-seg .ed-b { width: 34px; height: 27px; padding: 0; border-radius: 7px; background: transparent; color: ${colors.textDim}; z-index: 1; }
.ed-seg .ed-b:hover { color: ${colors.text}; }
.ed-seg .ed-b[aria-pressed=true] { color: ${colors.accentText}; }
.ed-thumb { position: absolute; top: 2px; left: 2px; width: 34px; height: 27px; border-radius: 7px; background: ${colors.accent}; transition: transform .26s cubic-bezier(.3,1.35,.5,1); }

.ed-files { display: flex; gap: 6px; padding: 0 18px 10px; overflow-x: auto; scrollbar-width: none; flex-shrink: 0; }
.ed-file { display: flex; align-items: center; gap: 7px; height: 28px; padding: 0 5px 0 9px; border-radius: 8px; background: ${colors.surface}; font: 12px ${fonts.medium}; color: ${colors.text}; max-width: 230px; flex-shrink: 0; animation: ed-pop .28s cubic-bezier(.3,1.4,.5,1); transition: background .14s; }
.ed-file:hover { background: ${colors.surfaceHigh}; }
.ed-file span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ed-file i { width: 8px; height: 8px; border-radius: 3px; flex-shrink: 0; }
.ed-file em { font-style: normal; color: ${colors.textDim}; font-variant-numeric: tabular-nums; }
.ed-file .ed-b { width: 20px; height: 20px; padding: 0; border-radius: 6px; background: transparent; color: ${colors.textDim}; }
.ed-file .ed-b:hover { background: #2A2A2F; color: ${colors.text}; }
.ed-spin { width: 12px; height: 12px; border-radius: 50%; border: 2px solid rgba(255,255,255,.18); border-top-color: currentColor; animation: ed-spin .7s linear infinite; flex-shrink: 0; }

.ed-screen { position: relative; flex: 1 1 260px; min-height: 70px; margin: 0 18px; border-radius: 12px; overflow: hidden; background: #000; }
.ed-screen video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.ed-none { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 8px; color: ${colors.textFaint}; font: 12.5px ${fonts.medium}; text-align: center; padding: 20px; }
.ed-track { position: relative; flex: 1 1 240px; min-height: 176px; }
.ed-screen[data-sized=false] ~ .ed-track { max-height: 360px; }
.ed-grip { flex-shrink: 0; height: 16px; margin: 0 18px; display: flex; align-items: center; justify-content: center; cursor: row-resize; touch-action: none; }
.ed-grip i { width: 40px; height: 4px; border-radius: 2px; background: #3A3A41; transition: width .25s cubic-bezier(.3,1.5,.5,1), background .15s; }
.ed-grip:hover i, .ed-grip[data-on=true] i { width: 72px; background: ${colors.accent}; }
.ed-track canvas { position: absolute; inset: 0; touch-action: none; outline: 0; }
.ed-number { position: absolute; width: 46px; height: 24px; border: 0; border-radius: 6px; outline: 2px solid ${colors.accent}; background: #0D0D0F; color: ${colors.text}; font: 13px ${fonts.bold}; text-align: center; animation: ed-pop .2s cubic-bezier(.3,1.4,.5,1); user-select: text; -webkit-user-select: text; }

.ed-info { height: 46px; margin: 8px 18px 0; padding: 0 12px; border-radius: 10px; background: ${colors.surface}; gap: 16px; overflow: hidden; font-size: 12px; flex-shrink: 0; }
.ed-info > * { flex-shrink: 0; }
.ed-info label { display: flex; align-items: center; gap: 8px; color: ${colors.textDim}; }
.ed-info b { font: 12px ${fonts.medium}; color: ${colors.text}; font-variant-numeric: tabular-nums; }
.ed-info input[type=text] { width: 150px; height: 28px; border: 0; outline: 0; border-radius: 7px; padding: 0 8px; background: ${colors.surfaceHigh}; color: ${colors.text}; font: 12.5px ${fonts.medium}; }
.ed-hint { color: ${colors.textDim}; display: flex; gap: 14px; overflow: hidden; white-space: nowrap; flex-shrink: 1 !important; min-width: 0; }
.ed-hint kbd { font: 11px ${fonts.semibold}; color: ${colors.text}; background: ${colors.surfaceHigh}; border-radius: 5px; padding: 2px 5px; margin-right: 5px; }
.ed-range { -webkit-appearance: none; appearance: none; width: 104px; height: 18px; background: transparent; outline: 0; margin: 0; }
.ed-range::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(90deg, ${colors.accent} var(--at), #35353B var(--at)); }
.ed-range::-webkit-slider-thumb { -webkit-appearance: none; width: 13px; height: 13px; margin-top: -4.5px; border-radius: 50%; background: ${colors.accent}; transition: transform .2s cubic-bezier(.3,1.7,.5,1); }
.ed-range:hover::-webkit-slider-thumb { transform: scale(1.18); } .ed-range:active::-webkit-slider-thumb { transform: scale(1.32); }

.ed-bar { height: 72px; padding: 0 18px; flex-shrink: 0; display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; }
.ed-time { border: 0; padding: 5px 9px; margin-left: -9px; border-radius: 8px; background: none; color: ${colors.text}; white-space: nowrap; font: 21px ${fonts.semibold}; letter-spacing: -0.4px; font-variant-numeric: tabular-nums; }
.ed-time:enabled:hover { background: ${colors.surface}; } .ed-time small { font: 12px ${fonts.medium}; letter-spacing: 0; color: ${colors.textDim}; margin-left: 8px; }
.ed-play, .ed-stop, .ed-loop { border-radius: 50%; padding: 0; }
.ed-stop, .ed-loop { width: 38px; height: 38px; }
.ed-play { width: 50px; height: 50px; background: ${colors.accent}; color: ${colors.accentText}; }
.ed-play:hover { background: #FFFDF6; transform: scale(1.05); } .ed-play:active { transform: scale(.92); }
.ed-play[data-on=true] { animation: ed-pulse 2s ease-in-out infinite; }
.ed-stop i { width: 12px; height: 12px; border-radius: 2.5px; background: currentColor; transition: transform .28s cubic-bezier(.3,1.7,.5,1); }
.ed-stop[data-back=true] { background: #D8493D; color: #FFF; } .ed-stop[data-back=true]:hover { background: #E8584B; }
.ed-stop:active i { transform: scale(.7); }

.ed-quiet { background: transparent; color: ${colors.textDim}; } .ed-quiet:hover { color: ${colors.text}; }
.ed-saved { color: ${colors.textFaint}; font-size: 12px; }
.ed-start { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 18px 22px; animation: ed-rise .35s ease-out; }
.ed-start h3 { margin: 26px 0 12px; font: 17px ${fonts.semibold}; letter-spacing: -0.3px; }
.ed-foot { margin: 18px 0 0; color: ${colors.textFaint}; font-size: 12px; }
.ed-new { display: flex; align-items: center; flex-wrap: wrap; gap: 14px 20px; padding: 22px 24px; border-radius: 16px; background: ${colors.surface}; }
.ed-new h2 { margin: 0; font: 17px ${fonts.semibold}; letter-spacing: -0.3px; } .ed-new p { margin: 4px 0 0; color: ${colors.textDim}; }
.ed-new .ed-wave { margin: 0; }
.ed-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 20px 16px; }
.ed-project { min-width: 0; outline: 0; transition: transform .28s cubic-bezier(.3,1.7,.5,1); }
.ed-project:active:not(:has(button:active)) { transform: scale(.98); }
.ed-project .ed-row { padding: 10px 0 0 2px; }
.ed-project strong, .ed-project small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ed-project strong { font: 14.5px ${fonts.semibold}; letter-spacing: -0.2px; } .ed-project small { margin-top: 3px; font: 12px ${fonts.regular}; color: ${colors.textDim}; }
.ed-look { position: relative; aspect-ratio: 16 / 9; border-radius: 14px; overflow: hidden; background: ${colors.surface}; transition: background .14s, box-shadow .14s; }
.ed-project:hover .ed-look { background: ${colors.surfaceHigh}; box-shadow: 0 0 0 1.5px #45454D; } .ed-project:focus-visible .ed-look { box-shadow: 0 0 0 2px rgba(242,239,230,.6); }
.ed-look img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.ed-look svg { position: absolute; left: 14px; right: 14px; top: 22%; width: calc(100% - 28px); height: 56%; }
.ed-look[data-video=true]::after { content: ''; position: absolute; inset: 45% 0 0; background: linear-gradient(transparent, rgba(0,0,0,.82)); }
.ed-look[data-video=true] svg { z-index: 1; top: auto; bottom: 12px; height: 34px; }
.ed-look em { position: absolute; z-index: 1; top: 10px; right: 10px; padding: 3px 7px; border-radius: 6px; background: rgba(0,0,0,.62); color: #FFF; font: 11.5px ${fonts.medium}; font-variant-numeric: tabular-nums; }
.ed-hero { flex: 1; min-height: 0; padding: 18px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; text-align: center; animation: ed-rise .35s ease-out; }
.ed-hero h2 { margin: 0; font: 20px ${fonts.semibold}; letter-spacing: -0.4px; }
.ed-hero p { margin: 0 0 6px; max-width: 430px; line-height: 20px; color: ${colors.textDim}; }
.ed-problems { display: flex; flex-direction: column; gap: 6px; padding: 0 18px 10px; flex-shrink: 0; }
.ed-problem { display: flex; align-items: center; gap: 10px; padding: 6px 6px 6px 13px; border-radius: 10px; background: rgba(240,122,110,.13); color: ${colors.danger}; animation: ed-pop .28s cubic-bezier(.3,1.4,.5,1); }
.ed-problem span { flex: 1; min-width: 0; line-height: 18px; color: ${colors.text}; overflow-wrap: anywhere; } .ed-problem b { font-family: ${fonts.semibold}; }
.ed-wave { display: flex; align-items: center; gap: 4px; height: 44px; margin-bottom: 4px; }
.ed-wave i { width: 5px; border-radius: 3px; background: ${colors.accent}; opacity: .85; animation: ed-wave 1.5s ease-in-out infinite alternate; }

.ed-out g { transition: transform .28s cubic-bezier(.3,1.7,.5,1); }
.ed-export { flex-shrink: 0; }
.ed-export:hover .ed-out g { transform: translateY(-2.5px); }
.ed-export[aria-expanded=true] { background: #FFFDF6; }
.ed-going { position: relative; width: 218px; height: 30px; animation: ed-open .34s cubic-bezier(.3,1.25,.5,1); }
.ed-going > button:first-child { position: absolute; inset: 0; width: 100%; padding: 0; border: 0; outline: 0; border-radius: 8px; overflow: hidden; background: ${colors.surfaceHigh}; color: ${colors.text}; cursor: default; transition: transform .28s cubic-bezier(.3,1.7,.5,1); }
.ed-going > button:first-child:active:not(:disabled) { transform: scale(.96); }
.ed-going > button:first-child:focus-visible { box-shadow: 0 0 0 2px rgba(242,239,230,.45); }
.ed-face { position: absolute; inset: 0; display: flex; align-items: center; gap: 8px; padding: 0 11px; font: 12.5px ${fonts.semibold}; white-space: nowrap; }
.ed-face > svg { flex-shrink: 0; }
.ed-face span { flex: 1; min-width: 0; text-align: left; overflow: hidden; text-overflow: ellipsis; }
.ed-face em { font-style: normal; font-variant-numeric: tabular-nums; transition: opacity .12s; }
.ed-filled { background: ${colors.accent}; color: ${colors.accentText}; transition: clip-path .4s cubic-bezier(.3,.7,.4,1); }
.ed-going .ed-out g { animation: ed-lift 1.15s cubic-bezier(.5,0,.3,1) infinite; }
.ed-going[data-phase=done] { animation: ed-ta .5s cubic-bezier(.3,1.6,.5,1); }
.ed-going[data-phase=done]::after { content: ''; position: absolute; inset: 0; border-radius: 8px; box-shadow: 0 0 0 2px ${colors.accent}; opacity: 0; pointer-events: none; animation: ed-ring .7s ease-out; }
.ed-check path { stroke-dasharray: 1; animation: ed-draw .42s .12s cubic-bezier(.4,0,.2,1) backwards; }
.ed-going[data-phase=failed] > button:first-child { background: rgba(240,122,110,.16); color: ${colors.danger}; }
.ed-no { position: absolute; right: 5px; top: 5px; width: 20px; height: 20px; padding: 0; border: 0; outline: 0; display: flex; align-items: center; justify-content: center; border-radius: 6px; background: #0D0D0F; color: ${colors.text}; opacity: 0; transform: scale(.7); transition: opacity .12s, transform .24s cubic-bezier(.3,1.6,.5,1); }
.ed-going:hover .ed-no, .ed-no:focus-visible, .ed-going[data-phase=failed] .ed-no { opacity: 1; transform: none; }
.ed-no:hover { background: #2A2A2F; }
.ed-going:hover:has(.ed-no) em { opacity: 0; }
.ed-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

.ed-panel { display: flex; flex-direction: column; gap: 12px; margin: 0; padding: 2px 3px 5px; color: ${colors.text}; font: 13px ${fonts.regular}; }
.ed-panel * { box-sizing: border-box; }
.ed-panel p { margin: 0; color: ${colors.textDim}; font-size: 12px; font-variant-numeric: tabular-nums; } p.ed-panel { padding: 4px 3px 8px; }
.ed-tos { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.ed-to { display: grid; grid-template-columns: auto 1fr; column-gap: 10px; align-items: center; padding: 11px 12px; border: 0; outline: 0; border-radius: 10px; background: ${colors.surfaceHigh}; color: ${colors.text}; text-align: left; cursor: default; box-shadow: inset 0 0 0 1.5px transparent; transition: background .14s, box-shadow .14s, transform .28s cubic-bezier(.3,1.7,.5,1); }
.ed-to > :first-child { grid-row: span 2; }
.ed-to b { font: 13px ${fonts.semibold}; } .ed-to small { font: 11.5px ${fonts.regular}; color: ${colors.textDim}; }
.ed-to:hover { background: #2A2A2F; } .ed-to:active { transform: scale(.97); }
.ed-to[aria-checked=true] { box-shadow: inset 0 0 0 1.5px ${colors.on}; }
.ed-to:focus-visible { box-shadow: inset 0 0 0 1.5px ${colors.on}, 0 0 0 3px rgba(242,239,230,.25); }
.ed-opt { display: flex; align-items: center; gap: 9px; min-height: 30px; padding: 5px 8px; margin: 0 -3px; border-radius: 7px; } .ed-opt:hover { background: ${colors.surfaceHigh}; }
.ed-opt input { appearance: none; -webkit-appearance: none; margin: 0; width: 14px; height: 14px; flex-shrink: 0; border-radius: 50%; background: #3A3A40; } .ed-opt input:checked { background: radial-gradient(circle, #17130A 0 2.6px, ${colors.on} 3.1px); } .ed-opt input:focus-visible { outline: 2px solid rgba(242,239,230,.35); outline-offset: 2px; } .ed-opt span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ed-line { display: flex; align-items: center; gap: 12px; } .ed-line > span { width: 46px; color: ${colors.textDim}; }
.ed-line input, .ed-line select { flex: 1; min-width: 0; height: 32px; padding: 0 10px; border: 0; outline: 0; border-radius: 8px; background: ${colors.surfaceHigh}; color: ${colors.text}; font: 13px ${fonts.medium}; } .ed-line input:focus { box-shadow: inset 0 0 0 1.5px #55555E; }
.ed-panel > .ed-b { height: 34px; font-size: 13px; }

@keyframes ed-open { from { width: 92px; } }
@keyframes ed-lift { 0% { transform: translateY(5px); opacity: 0; } 35%, 60% { transform: none; opacity: 1; } 100% { transform: translateY(-7px); opacity: 0; } }
@keyframes ed-draw { from { stroke-dashoffset: 1; } }
@keyframes ed-ta { 40% { transform: scale(1.05); } }
@keyframes ed-ring { from { opacity: .7; } to { opacity: 0; transform: scale(1.09, 1.45); } }
@keyframes ed-pop { from { opacity: 0; transform: scale(.86); } }
@keyframes ed-rise { from { opacity: 0; transform: translateY(8px); } }
@keyframes ed-spin { to { transform: rotate(360deg); } }
@keyframes ed-wave { from { transform: scaleY(.35); } }
@keyframes ed-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(242,239,230,.22); } 50% { box-shadow: 0 0 0 7px rgba(242,239,230,0); } }
@media (max-width: 1080px) { .ed-word { display: none; } }
@media (prefers-reduced-motion: reduce) { .ed *, .ed *::after, .ed-panel *, .ed { animation: none !important; transition: none !important; } }
`;
  document.head.appendChild(style);
}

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
.ed-name { field-sizing: content; min-width: 70px; max-width: 420px; flex-shrink: 1; height: 30px; padding: 0 8px; margin-left: -8px; border: 0; border-radius: 7px; outline: 0; background: transparent; color: ${colors.text}; font: 16px ${fonts.semibold}; letter-spacing: -0.3px; text-overflow: ellipsis; transition: background .15s; }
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
.ed-time { font: 21px ${fonts.semibold}; letter-spacing: -0.4px; font-variant-numeric: tabular-nums; }
.ed-time small { font: 12px ${fonts.medium}; letter-spacing: 0; color: ${colors.textDim}; margin-left: 8px; }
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
.ed-start { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-y: auto; padding-bottom: 18px; }
.ed-projects { padding: 22px 18px 0; flex-shrink: 0; animation: ed-rise .35s ease-out; }
.ed-projects h3 { margin: 0 0 10px; font: 13px ${fonts.semibold}; color: ${colors.textDim}; }
.ed-projects > p { margin: 12px 0 0; color: ${colors.textFaint}; font-size: 12px; }
.ed-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 10px; }
.ed-project { min-width: 0; padding: 12px 8px 10px 12px; border-radius: 12px; background: ${colors.surface}; outline: 0; transition: background .14s, transform .28s cubic-bezier(.3,1.7,.5,1); }
.ed-project:hover { background: ${colors.surfaceHigh}; } .ed-project:active:not(:has(button:active)) { transform: scale(.98); } .ed-project:focus-visible { box-shadow: 0 0 0 2px rgba(242,239,230,.45); }
.ed-project strong, .ed-project em { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ed-project strong { font: 13px ${fonts.semibold}; } .ed-project em { margin-top: 3px; font: 11.5px ${fonts.regular}; color: ${colors.textDim}; }
.ed-strip { display: block; width: calc(100% - 4px); height: 26px; margin-bottom: 10px; }
.ed-empty { flex: 1 0 300px; margin: 0 18px; border-radius: 18px; border: 1.5px dashed #34343A; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; text-align: center; animation: ed-rise .35s ease-out; }
.ed-empty h2 { margin: 0; font: 20px ${fonts.semibold}; letter-spacing: -0.4px; }
.ed-empty p { margin: 0 0 6px; max-width: 430px; line-height: 20px; color: ${colors.textDim}; }
.ed-wave { display: flex; align-items: center; gap: 4px; height: 44px; margin-bottom: 4px; }
.ed-wave i { width: 5px; border-radius: 3px; background: ${colors.accent}; opacity: .85; animation: ed-wave 1.5s ease-in-out infinite alternate; }

@keyframes ed-pop { from { opacity: 0; transform: scale(.86); } }
@keyframes ed-rise { from { opacity: 0; transform: translateY(8px); } }
@keyframes ed-spin { to { transform: rotate(360deg); } }
@keyframes ed-wave { from { transform: scaleY(.35); } }
@keyframes ed-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(242,239,230,.22); } 50% { box-shadow: 0 0 0 7px rgba(242,239,230,0); } }
@media (max-width: 1080px) { .ed-word { display: none; } }
@media (prefers-reduced-motion: reduce) { .ed *, .ed { animation: none !important; transition: none !important; } }
`;
  document.head.appendChild(style);
}

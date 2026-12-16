import { colors, formatDuration, monogram } from "../../shared/design.ts";
import type { PublicShare } from "../../shared/types.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** Minimal standalone player page for share links — works in any browser, no app needed. */
export function renderSharePage(share: PublicShare | null): string {
	const title = share ? share.title : "Link unavailable";
	const sub = share ? `${share.kind === "pack" ? `${share.tracks.length} tracks · ` : ""}shared by ${share.ownerName}` : "";
	const rows = (share?.tracks ?? [])
		.map((t, i) => {
			const m = monogram(t.title);
			const art = t.coverUrl
				? `<img class="art" src="${esc(t.coverUrl)}" alt="">`
				: `<div class="art mono" style="color:${m.tint};background:${m.tint}22">${esc(m.letter)}</div>`;
			return `<button class="row" data-i="${i}">${art}<div class="meta"><div class="t">${esc(t.title)}</div><div class="d">${formatDuration(t.durationMs)}</div></div></button>`;
		})
		.join("");
	const data = JSON.stringify(share?.tracks ?? []).replace(/</g, "\\u003c");

	return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} · Pocket</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(sub)}">
<meta name="theme-color" content="${colors.bg}">
<style>
*{box-sizing:border-box;margin:0}
body{background:${colors.bg};color:${colors.text};font:16px/1.4 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;min-height:100vh;padding:48px 20px 160px}
main{max-width:560px;margin:0 auto}
.brand{font-size:12px;letter-spacing:.2em;color:${colors.textDim};text-transform:uppercase;margin-bottom:28px}
h1{font-size:30px;font-weight:650;letter-spacing:-.02em}
.sub{color:${colors.textDim};margin:6px 0 28px}
.row{all:unset;display:flex;gap:16px;align-items:center;padding:10px 0;width:100%;cursor:pointer}
.art{width:56px;height:56px;border-radius:8px;object-fit:cover;flex:none}
.mono{display:grid;place-items:center;font-weight:650;font-size:22px}
.t{font-weight:600;font-size:17px;letter-spacing:-.01em}
.d{color:${colors.textDim};font-size:14px}
.row.on .t{color:${colors.accent};text-decoration:underline;text-underline-offset:4px}
.bar{position:fixed;left:0;right:0;bottom:0;background:${colors.surface}ee;backdrop-filter:blur(20px);border-top:1px solid ${colors.border};padding:14px 20px calc(14px + env(safe-area-inset-bottom))}
.bar-in{max-width:560px;margin:0 auto;display:flex;gap:14px;align-items:center}
.play{all:unset;width:44px;height:44px;border-radius:50%;background:${colors.accent};color:${colors.accentText};display:grid;place-items:center;cursor:pointer;flex:none}
canvas{flex:1;height:44px;cursor:pointer;min-width:0}
.time{font-variant-numeric:tabular-nums;color:${colors.textDim};font-size:13px;min-width:84px;text-align:right}
.empty{color:${colors.textDim}}
</style></head><body><main>
<div class="brand">Pocket</div>
<h1>${esc(title)}</h1>
${share ? `<p class="sub">${esc(sub)}</p>${rows}` : `<p class="sub empty">This share link was revoked or the track was removed.</p>`}
</main>
${share ? `<div class="bar"><div class="bar-in"><button class="play" id="pp" aria-label="Play">▶</button><canvas id="wf"></canvas><div class="time" id="tm">0:00</div></div></div>` : ""}
<script>
const T=${data};const a=new Audio();a.preload="metadata";let cur=-1;
const pp=document.getElementById("pp"),wf=document.getElementById("wf"),tm=document.getElementById("tm");
const fmt=s=>{s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0")};
function sel(i,play){if(i!==cur){cur=i;a.src=T[i].streamUrl;document.querySelectorAll(".row").forEach((r,j)=>r.classList.toggle("on",j===i));}if(play)a.play();draw();}
document.querySelectorAll(".row").forEach(r=>r.onclick=()=>sel(+r.dataset.i,true));
if(pp){pp.onclick=()=>{if(cur<0)return sel(0,true);a.paused?a.play():a.pause()};
a.onplay=a.onpause=()=>{pp.textContent=a.paused?"▶":"❚❚"};
a.onended=()=>{if(cur<T.length-1)sel(cur+1,true)};
a.ontimeupdate=()=>{tm.textContent=fmt(a.currentTime)+" / "+fmt(a.duration||(T[cur]?.durationMs||0)/1000);draw()};
wf.onclick=e=>{const r=wf.getBoundingClientRect();if(a.duration)a.currentTime=(e.clientX-r.left)/r.width*a.duration};
window.onresize=draw;sel(0,false);}
function draw(){if(!wf)return;const d=devicePixelRatio||1,w=wf.clientWidth,h=wf.clientHeight;wf.width=w*d;wf.height=h*d;const c=wf.getContext("2d");c.scale(d,d);
const p=(T[cur]&&T[cur].peaks)||Array.from({length:120},()=>.25);const n=Math.max(1,Math.floor(w/4)),prog=a.duration?a.currentTime/a.duration:0;
for(let i=0;i<n;i++){const v=p[Math.floor(i/n*p.length)]||0,bh=Math.max(2,v*h);c.fillStyle=i/n<prog?"${colors.accent}":"${colors.textFaint}";c.fillRect(i*4,(h-bh)/2,2,bh);}}
</script></body></html>`;
}

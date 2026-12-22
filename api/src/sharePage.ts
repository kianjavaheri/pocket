import { colors, formatDuration, monogram } from "../../shared/design.ts";
import type { PublicShare } from "../../shared/types.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export type SharePageState =
	| { state: "ok"; share: PublicShare; key: string; token: string }
	| { state: "locked"; token: string; wrong: boolean }
	| { state: "gone" };

const css = `
*{box-sizing:border-box;margin:0}
html{-webkit-text-size-adjust:100%}
body{background:${colors.bg};color:${colors.text};font:15px/1.45 -apple-system,BlinkMacSystemFont,"Inter","Segoe UI",sans-serif;min-height:100vh;display:flex;flex-direction:column;align-items:center;padding:56px 20px 48px}
main{width:100%;max-width:520px}
.brand{font-size:11px;letter-spacing:.22em;color:${colors.textFaint};text-transform:uppercase;margin-bottom:36px}
.hero{display:flex;gap:18px;align-items:flex-end}
.art{width:112px;height:112px;border-radius:12px;object-fit:cover;flex:none;background:${colors.surface}}
.mono{display:grid;place-items:center;font-weight:650;font-size:40px}
h1{font-size:26px;font-weight:650;letter-spacing:-.02em;line-height:1.15;word-break:break-word}
.by{color:${colors.textDim};margin-top:4px}
.now{font-weight:550;margin-top:10px;word-break:break-word}
.player{display:flex;gap:14px;align-items:center;margin-top:28px}
.play{all:unset;width:48px;height:48px;border-radius:50%;background:${colors.accent};color:${colors.accentText};display:grid;place-items:center;cursor:pointer;flex:none}
.play svg{width:18px;height:18px}
.wave{flex:1;min-width:0;position:relative}
canvas{display:block;width:100%;height:52px;cursor:pointer;touch-action:none}
.under{display:flex;justify-content:space-between;color:${colors.textFaint};font-size:12px;font-variant-numeric:tabular-nums;margin-top:6px}
.under a{color:${colors.textDim};text-decoration:none}
.under a:hover{color:${colors.text}}
.list{margin-top:28px;border-top:1px solid ${colors.border}}
.row{all:unset;display:flex;gap:12px;align-items:center;padding:10px 0;width:100%;cursor:pointer;border-bottom:1px solid ${colors.border}}
.row .n{width:18px;color:${colors.textFaint};font-size:13px;text-align:right}
.row .t{flex:1;font-weight:550}
.row .d{color:${colors.textFaint};font-size:13px;font-variant-numeric:tabular-nums}
.row.on .t{color:${colors.text}}
.row:not(.on) .t{color:${colors.textDim}}
form.c{margin-top:32px;display:flex;flex-direction:column;gap:8px}
input{all:unset;box-sizing:border-box;width:100%;background:${colors.surface};border:1px solid ${colors.border};border-radius:10px;padding:11px 13px;color:${colors.text};font-size:15px}
input::placeholder{color:${colors.textFaint}}
input:focus{border-color:#3a3a40}
.line{display:flex;gap:8px}
.send{all:unset;cursor:pointer;padding:0 16px;border-radius:10px;background:${colors.surfaceHigh};color:${colors.text};font-weight:550;font-size:14px;display:grid;place-items:center}
.send:disabled{opacity:.4;cursor:default}
.mine{margin-top:14px;display:flex;flex-direction:column;gap:8px}
.mine div{color:${colors.textDim};font-size:14px}
.mine b{color:#F2B880;font-weight:600;font-variant-numeric:tabular-nums;margin-right:8px}
.center{max-width:340px;text-align:center;margin-top:10vh}
.center h1{font-size:22px}
.center p{color:${colors.textDim};margin-top:8px}
.center form{margin-top:22px;display:flex;flex-direction:column;gap:10px}
.center .send{padding:11px 0}
.err{color:${colors.danger};font-size:13px}
`;

const page = (title: string, body: string, sub = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)} · Pocket</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(sub)}">
<meta name="robots" content="noindex">
<meta name="theme-color" content="${colors.bg}">
<style>${css}</style></head><body>${body}</body></html>`;

const PLAY = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>`;
const PAUSE = `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z"/></svg>`;

/** Standalone player page for share links — works in any browser, no app needed. */
export function renderSharePage(p: SharePageState): string {
	if (p.state === "gone") {
		return page(
			"Link unavailable",
			`<main class="center"><div class="brand">Pocket</div><h1>This link isn't available</h1><p>It may have expired or been turned off.</p></main>`,
		);
	}
	if (p.state === "locked") {
		return page(
			"Password required",
			`<main class="center"><div class="brand">Pocket</div><h1>Enter the password</h1>
<form method="post" action="/s/${esc(p.token)}"><input type="password" name="password" placeholder="Password" autofocus autocomplete="current-password">
${p.wrong ? `<div class="err">That password isn't right.</div>` : ""}<button class="send" type="submit">Listen</button></form></main>`,
		);
	}

	const { share } = p;
	const first = share.tracks[0]!;
	const sub = `${share.kind === "pack" ? `${share.tracks.length} tracks · ` : ""}by ${share.ownerName}`;
	const art = (t: PublicShare["tracks"][number]) => {
		const m = monogram(t.title);
		return t.coverUrl
			? `<img class="art" id="art" src="${esc(t.coverUrl)}" alt="">`
			: `<div class="art mono" id="art" style="color:${m.tint};background:${m.tint}22">${esc(m.letter)}</div>`;
	};
	const multi = share.tracks.length > 1;
	const rows = multi
		? `<div class="list">${share.tracks
				.map(
					(t, i) =>
						`<button class="row${i === 0 ? " on" : ""}" data-i="${i}"><span class="n">${i + 1}</span><span class="t">${esc(t.title)}</span><span class="d">${formatDuration(t.durationMs)}</span></button>`,
				)
				.join("")}</div>`
		: "";
	const comments = share.allowComments
		? `<form class="c" id="cf" autocomplete="off">
<input id="cn" maxlength="60" placeholder="Your name" hidden>
<div class="line"><input id="cb" maxlength="1000" placeholder="Comment at 0:00"><button class="send" id="cs" type="submit" disabled>Send</button></div>
<div class="mine" id="mine"></div></form>`
		: "";
	const data = JSON.stringify({ art: multi ? share.tracks.map(art) : [], tracks: share.tracks, token: p.token, key: p.key }).replace(/</g, "\\u003c");

	return page(
		share.title,
		`<main>
<div class="brand">Pocket</div>
<div class="hero" id="hero">${art(first)}<div><h1>${esc(multi ? share.title : first.title)}</h1><div class="by">${esc(sub)}</div>${multi ? `<div class="now" id="ti">${esc(first.title)}</div>` : ""}</div></div>
<div class="player"><button class="play" id="pp" aria-label="Play">${PLAY}</button>
<div class="wave"><canvas id="wf"></canvas><div class="under"><span id="tm">0:00</span><span>${
			first.downloadUrl ? `<a id="dl" href="${esc(first.downloadUrl)}">Download</a> · ` : ""
		}<span id="du">${formatDuration(first.durationMs)}</span></span></div></div></div>
${rows}${comments}
</main>
<script>
const D=${data},T=D.tracks,a=new Audio();a.preload="metadata";let cur=0,drag=null;const mine=[];
const $=id=>document.getElementById(id),pp=$("pp"),wf=$("wf"),tm=$("tm"),du=$("du");
const fmt=s=>{s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+":"+String(s%60).padStart(2,"0")};
const dur=()=>a.duration||(T[cur].durationMs||0)/1000;
function sel(i,play){cur=i;a.src=T[i].streamUrl;du.textContent=fmt(dur());
document.querySelectorAll(".row").forEach((r,j)=>r.classList.toggle("on",j===i));
const dl=$("dl");if(dl&&T[i].downloadUrl)dl.href=T[i].downloadUrl;
if(T.length>1){$("ti").textContent=T[i].title;$("art").outerHTML=D.art[i]}
if(play)a.play();draw();hint()}
document.querySelectorAll(".row").forEach(r=>r.onclick=()=>sel(+r.dataset.i,true));
pp.onclick=()=>a.paused?a.play():a.pause();
a.onplay=a.onpause=()=>{pp.innerHTML=a.paused?'${PLAY}':'${PAUSE}';pp.setAttribute("aria-label",a.paused?"Play":"Pause")};
a.onended=()=>{if(cur<T.length-1)sel(cur+1,true)};
a.onloadedmetadata=()=>{du.textContent=fmt(dur());draw()};
a.ontimeupdate=()=>{tm.textContent=fmt(a.currentTime);draw();hint()};
const frac=e=>{const r=wf.getBoundingClientRect();return Math.min(1,Math.max(0,(e.clientX-r.left)/r.width))};
wf.onpointerdown=e=>{wf.setPointerCapture(e.pointerId);drag=frac(e);draw()};
wf.onpointermove=e=>{if(drag!==null){drag=frac(e);draw()}};
wf.onpointerup=e=>{if(drag===null)return;const f=frac(e);drag=null;if(dur())a.currentTime=f*dur();draw();hint()};
document.addEventListener("keydown",e=>{if(e.code==="Space"&&document.activeElement.tagName!=="INPUT"){e.preventDefault();pp.click()}});
window.onresize=draw;
function draw(){const d=devicePixelRatio||1,w=wf.clientWidth,h=wf.clientHeight;wf.width=w*d;wf.height=h*d;const c=wf.getContext("2d");c.scale(d,d);
const p=T[cur].peaks||Array.from({length:120},()=>.12),n=Math.max(1,Math.floor(w/4)),prog=drag!==null?drag:(dur()?a.currentTime/dur():0);
for(let i=0;i<n;i++){const v=Math.max(.06,p[Math.floor(i/n*p.length)]||0),bh=Math.max(2,v*h);c.fillStyle=i/n<prog?"${colors.text}":"#3A3936";c.beginPath();c.roundRect(i*4,(h-bh)/2,2.5,bh,1.25);c.fill()}
c.fillStyle="#F2B880";for(const m of mine)if(m.i===cur&&dur()){c.beginPath();c.arc(Math.min(w-3,Math.max(3,m.at/dur()*w)),3,3,0,7);c.fill()}}
const cf=$("cf"),cn=$("cn"),cb=$("cb"),cs=$("cs");
function hint(){if(cb)cb.placeholder="Comment at "+fmt(a.currentTime)}
if(cf){const saved=localStorage.getItem("pocket.name")||"";cn.value=saved;
cb.oninput=()=>{cs.disabled=!cb.value.trim();if(!cn.value.trim())cn.hidden=false};
cf.onsubmit=async e=>{e.preventDefault();const body=cb.value.trim(),name=cn.value.trim();
if(!body)return;if(!name){cn.hidden=false;cn.focus();return}
cs.disabled=true;const at=Math.round(a.currentTime*1000);
try{const r=await fetch("/api/public/shares/"+D.token+"/comments",{method:"POST",headers:{"content-type":"application/json","x-share-key":D.key},body:JSON.stringify({trackId:T[cur].id,atMs:at,name,body})});
if(!r.ok)throw new Error((await r.json().catch(()=>({}))).message||"Couldn't send");
localStorage.setItem("pocket.name",name);cn.hidden=true;cb.value="";mine.push({i:cur,at:at/1000});
const el=document.createElement("div");el.innerHTML="<b></b>";el.firstChild.textContent=fmt(at/1000);el.append(body);$("mine").prepend(el);draw()}
catch(err){cs.disabled=false;alert(err.message)}}}
sel(0,false);
</script>`,
		sub,
	);
}

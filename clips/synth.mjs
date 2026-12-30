// made-up songs for the landing page's recordings: real arrangements, so waveforms, bars and stems look like music
import { writeFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const R=22050; const hz=m=>440*2**((m-69)/12);
let seed=1; const rnd=()=>{seed=(seed*16807)%2147483647;return seed/1073741823.5-1};
const CH={minor:[[0,3,7,10],[-4,0,3,7],[-9,-5,-2,3],[-2,2,5,10]],major:[[0,4,7,11],[-3,0,4,7],[-7,-3,0,4],[-5,-1,2,7]]};
/** parts: k kick, s snare, h hats, b bass, p pad, l lead, v voice */
export function render({bpm,root,mode='minor',sections,swing=0,style='house',s=1,gain=1}){
 seed=s*7919+13; const beat=60/bpm, bars=sections.reduce((a,x)=>a+x[1],0), len=bars*4*beat+1.5, n=Math.round(len*R);
 const stem=()=>new Float32Array(n), S={drums:stem(),bass:stem(),keys:stem(),vocals:stem()}; let bar=0;
 const add=(buf,at,dur,f)=>{const i0=Math.round(at*R),m=Math.min(n-i0,Math.round(dur*R));for(let i=0;i<m;i++)buf[i0+i]+=f(i/R)};
 for(const [,count,parts,lv=1] of sections){ for(let b=0;b<count;b++,bar++){ const t0=bar*4*beat, c=CH[mode][bar%4], last=b===count-1, g=lv*(0.82+0.18*Math.min(1,(b+1)/Math.min(count,4)));
  const kicks=style==='house'?[0,1,2,3]:style==='trap'?[0,.75,2.5]:[0,1.5,2.75], snares=style==='house'?[1,3]:style==='trap'?[2]:[1,3];
  if(parts.includes('k')) for(const q of kicks) if(!(last&&q>=3)) add(S.drums,t0+q*beat,.32,t=>g*.85*Math.sin(2*Math.PI*(48*t+9*(1-Math.exp(-t*38))))*Math.exp(-t*11));
  if(parts.includes('s')) for(const q of snares){let y=0;add(S.drums,t0+q*beat,.22,t=>{y=y*.45+rnd()*.55;return g*.42*(y+.35*Math.sin(2*Math.PI*190*t))*Math.exp(-t*20)})}
  if(parts.includes('h')) for(let q=0;q<4;q+=style==='trap'?.25:.5){const off=(q%1===.5);add(S.drums,t0+(q+(off?swing:0))*beat,.06,t=>g*(off?.16:.09)*rnd()*Math.exp(-t*70))}
  if(last&&parts.includes('s')) for(let q=2;q<4;q+=.25) add(S.drums,t0+q*beat,.1,t=>g*.12*(q-1)*rnd()*Math.exp(-t*35));
  if(parts.includes('b')) for(const q of style==='house'?[.5,1.5,2.5,3.5,3.75]:[0,1.5,2.25,3]){const f=hz(root-24+c[0]);add(S.bass,t0+q*beat,beat*.62,t=>g*.38*Math.tanh(1.6*Math.sin(2*Math.PI*f*t)+.4*Math.sin(4*Math.PI*f*t))*Math.min(1,t*200)*Math.exp(-t*3.2))}
  if(parts.includes('p')) for(const [j,x] of c.entries()){const f=hz(root+x);add(S.keys,t0,4*beat,t=>{const e=Math.min(1,t*3)*Math.min(1,(4*beat-t)*6);const duck=parts.includes('k')?.45+.55*Math.min(1,((t/beat)%1)*1.6):1;return g*.075*e*duck*(Math.sin(2*Math.PI*f*t)+.5*Math.sin(2*Math.PI*f*1.004*2*t+j)+.25*Math.sin(2*Math.PI*f*3*t))})}
  if(parts.includes('l')) for(const [j,q] of [0,.75,1.5,2,2.75,3.25].entries()){const f=hz(root+12+c[(j*3+bar)%4]);add(S.keys,t0+q*beat,beat*1.1,t=>g*.15*(Math.sin(2*Math.PI*f*t)+.3*Math.sin(6*Math.PI*f*t))*Math.min(1,t*300)*Math.exp(-t*5.5))}
  if(parts.includes('v')) for(const [j,q] of [.25,.75,1.25,2,2.5,3].entries()){ if((bar%4===3)&&q>1.5)continue; const f=hz(root+c[(j+bar)%3]+(j===3?2:0)),d=beat*(j%3===2?.7:.42);add(S.vocals,t0+q*beat,d,t=>{const v=2*Math.PI*f*t+.25*Math.sin(2*Math.PI*5.4*t);return g*.21*Math.min(1,t*40)*Math.min(1,(d-t)*30)*(Math.sin(v)+.6*Math.sin(2*v)+.35*Math.sin(3*v)+.12*rnd())})}
 }}
 const mix=stem(); for(const k in S) for(let i=0;i<n;i++) mix[i]+=S[k][i];
 for(let i=0;i<n;i++) mix[i]=.94*Math.tanh(mix[i]*1.15*gain);
 const markers=[];{let b=0;for(const x of sections){markers.push({atMs:Math.round(b*4*beat*1000),name:x[0]});b+=x[1]}}
 return {mix,stems:S,ms:Math.round(n/R*1000),markers}; }
export function peaksOf(d,k=400){const o=[],w=d.length/k;let m=0;for(let i=0;i<k;i++){let p=0,e=0;const a=Math.floor(i*w),b=Math.floor((i+1)*w);for(let j=a;j<b;j++){const x=Math.abs(d[j]);if(x>p)p=x;e+=x*x}const v=p*.55+Math.sqrt(e/(b-a))*1.5*.45;o.push(v);if(v>m)m=v}return o.map(x=>+Math.min(1,x/(m||1)).toFixed(3))}
export function save(d,file){const b=Buffer.alloc(44+d.length*2);b.write('RIFF');b.writeUInt32LE(36+d.length*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(R,24);b.writeUInt32LE(R*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(d.length*2,40);for(let i=0;i<d.length;i++)b.writeInt16LE(Math.round(32700*Math.max(-1,Math.min(1,d[i]))),44+i*2);writeFileSync('/tmp/pk/land/tmp.wav',b);execFileSync('ffmpeg',['-v','error','-y','-i','/tmp/pk/land/tmp.wav','-ar','44100','-ac','2',...(file.endsWith('.mp3')?['-b:a','192k']:[]),file])}

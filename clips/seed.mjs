import { render, peaksOf, save } from './synth.mjs'; import { readFileSync, writeFileSync, statSync, openSync, readSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const B='http://localhost:8788', DB=process.env.DB; const day=864e5, now=Date.now();
const r=await (await fetch(B+'/api/auth/signup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:`demo-${crypto.randomUUID()}@example.com`,password:crypto.randomUUID(),displayName:'Juno Vale'})})).json();
const A={authorization:'Bearer '+r.token}, H={...A,'content-type':'application/json'};
const api=async(m,p,b)=>{const x=await fetch(B+'/api'+p,{method:m,headers:H,body:b&&JSON.stringify(b)});const t=await x.text();if(!x.ok)throw Error(m+p+' '+t);return t?JSON.parse(t):null};
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 8000',DB,q]);
const MIME={wav:'audio/wav',mp3:'audio/mpeg',flac:'audio/flac'};
async function up(d,name,extra={},opt={}){const file='/tmp/pk/land/audio/'+name;save(d,file);const size=statSync(file).size,buf=readFileSync(file);const u=await api('POST','/uploads',{filename:name,sizeBytes:size,mime:MIME[name.split('.').pop()],...opt});const parts=[];const P=16*1048576;for(let i=0;i*P<size;i++){const e=await(await fetch(`${B}/api/uploads/${u.versionId}/parts/${i+1}`,{method:'PUT',headers:A,body:buf.subarray(i*P,(i+1)*P)})).json();parts.push({partNumber:i+1,etag:e.etag})}
 const t=await api('POST',`/uploads/${u.versionId}/complete`,{parts,...extra});return {t,v:u.versionId}}
const cover=async(id,n,kind='tracks')=>{const x=await fetch(`${B}/api/${kind}/${id}/cover`,{method:'PUT',headers:{...A,'content-type':'image/jpeg'},body:readFileSync(`/tmp/pk/land/covers/${n.replace(/ /g,'_')}.jpg`)});if(!x.ok)throw Error(await x.text())};
const tag={};for(const [n,c] of [['Vocals needed','#E879B9'],['For Kit','#7CC4E8'],['Pitch','#F2B880'],['Late night','#8B7CF6']])tag[n]=(await api('POST','/tags',{name:n,color:c})).id;
const an=(lufs,peakDb)=>({lufs,peakDb,sampleRate:44100,channels:2});
// Night Bus: five versions, stems
const NB={bpm:122,root:57,mode:'minor'}; const full=[['Intro',8,'ph',.6],['Verse',16,'kbph',.8],['Build',8,'psh',.7],['Drop',16,'kshbpl',1],['Break',12,'pv',.6],['Drop 2',16,'kshbplv',1],['Outro',8,'kbp',.6]];
const ver=[[[['Loop',16,'kshb',.8]],.7,-13.8,41],[[['Intro',8,'ph',.6],['Drop',16,'kshbp',.9],['Outro',8,'kb',.6]],.8,-12.1,33],[[full[0],full[1],full[2],full[3],full[6]],.9,-10.9,20],[[...full.slice(0,5),['Drop 2',16,'kshbpl',.92],full[6]],.85,-10.2,6],[full,1.15,-8.7,1]];
let nb;const nv=[];for(const [i,[sec,gain,l,ago]] of ver.entries()){const x=render({...NB,sections:sec,gain});const extra={durationMs:x.ms,peaks:peaksOf(x.mix),analysis:{...an(l,-.4),bpm:122,key:'A minor'},bars:{bpm:122,beats:4,startMs:0,markers:x.markers}};const o=await up(x.mix,`night bus${i?' v'+(i+1):''}.wav`,extra);nb=o.t;nv.push({v:o.v,ago,x,t:o.t.id})}
if(new Set(nv.map(z=>z.t)).size!==1)throw Error('versions split');
await api('PATCH','/tracks/'+nb.id,{title:'Night Bus',artist:'Juno Vale',producer:'Juno Vale, Kit Mercer',vocalist:'Odessa Lane',genre:'House',tagIds:[tag['Late night'],tag['Vocals needed']],status:'refining',notesStyle:'text',notesText:'Keep the intro short. Odessa wants a harmony on the last hook.'}); await cover(nb.id,'Night Bus');
for(const [k,n] of [['drums','Drums'],['bass','Bass'],['keys','Keys'],['vocals','Vocals']]){const d=nv[4].x.stems[k];const g=d.map(v=>Math.tanh(v*1.3));await up(g,`night bus ${n}.wav`,{durationMs:nv[4].x.ms,peaks:peaksOf(g),analysis:{...an(-16,-3),bpm:122,key:'A minor'},stemOf:nb.id},{forceNewTrack:true});}
const at=b=>Math.round(b*4*60/122*1000); const ids={};
for(const [i,bar,body,kind,end] of [[4,8,'Bring the bass in a bar later','todo'],[4,28,'Riser is too loud here','todo'],[4,33,'This is the moment. Leave it alone.','comment',40],[4,52,'Try the vocal an octave up','todo'],[4,68,'More room on the snare','todo'],[3,33,'Kick is fighting the bass','todo'],[3,50,'Break needs a voice','todo']]){const n=await api('POST','/notes',{trackId:nb.id,versionId:nv[i].v,atMs:at(bar),kind,body,...(end?{endMs:at(end)}:{})});ids[body]=n.id;if(i===3||bar===8)await api('PATCH','/notes/'+n.id,{done:true})}
for(const z of nv)sql(`UPDATE track_versions SET created_at=${Math.round(now-z.ago*day-3e6)} WHERE id='${z.v}'`);
sql(`UPDATE tracks SET created_at=${now-41*day},updated_at=${now-9e5} WHERE id='${nb.id}'`);
const N=(h)=>h; const songs=[
 ['Paper Moons','flac',94,60,'major','lofi',[['Intro',4,'p',.6],['A',16,'ksbph',.8],['B',8,'pl',.6],['A2',16,'ksbphl',.9],['Out',6,'p',.5]],'mixing',2,['For Kit'],'Juno Vale','Juno Vale','F major',-11.4],
 ['Slow Burn','wav',140,53,'minor','trap',[['Intro',8,'p',.6],['Hook',16,'kshbpl',1],['Verse',24,'kshbp',.8],['Hook',16,'kshbpl',1],['Out',8,'pl',.5]],'refining',3,['Pitch'],'Juno Vale, Ash Rivera','Odessa Lane','F minor',-8.9],
 ['Glasshouse','wav',126,62,'minor','house',[['In',16,'kh',.6],['Build',16,'kbh',.75],['Drop',32,'kshbpl',1],['Break',16,'p',.5],['Drop',32,'kshbpl',1],['Out',16,'kh',.6]],'done',4,['Pitch','Late night'],'Juno Vale','Juno Vale','D minor',-8.2],
 ['Low Tide','mp3',82,55,'major','lofi',[['In',4,'p',.5],['A',16,'ksbp',.7],['B',8,'pl',.6],['Out',8,'p',.5]],'wip',5,[],'Ash Rivera','Ash Rivera','G major',-13.1],
 ['Copper','wav',150,50,'minor','trap',[['Hook',8,'kshbpl',1],['Verse',16,'kshb',.8],['Hook',8,'kshbpl',1]],'idea',7,['For Kit'],'Kit Mercer','Kit Mercer','D minor',-9.8],
 ['Afterglow','wav',118,64,'major','house',[['In',8,'p',.6],['Verse',16,'kbph',.8],['Hook',16,'kshbpl',1],['Break',8,'pv',.5],['Hook',24,'kshbplv',1],['Out',8,'p',.5]],'mixing',9,['Vocals needed'],'Juno Vale, Kit Mercer','Juno Vale','E major',-9.4],
 ['Static Bloom','flac',174,57,'minor','trap',[['In',16,'p',.5],['Roll',32,'kshbp',.95],['Air',16,'pl',.5],['Roll',32,'kshbpl',1]],'refining',12,[],'Juno Vale','Juno Vale','A minor',-8.6],
 ['Second Wind','wav',128,59,'minor','house',[['In',8,'kh',.6],['Up',16,'kbph',.8],['Drop',24,'kshbpl',1],['Out',8,'kb',.6]],'done',15,['Pitch'],'Juno Vale','Odessa Lane','B minor',-8.8],
 ['Velvet Rope','wav',98,58,'minor','lofi',[['In',4,'p',.6],['A',16,'ksbph',.85],['B',8,'plv',.6],['A',16,'ksbphv',.95]],'wip',18,['Late night'],'Ash Rivera, Juno Vale','Odessa Lane','Bb minor',-10.7],
 ['Kitchen Radio','mp3',104,65,'major','lofi',[['A',12,'ksbph',.8],['B',8,'pl',.6],['A',12,'ksbphl',.9]],'done',23,[],'Juno Vale','Juno Vale','F major',-12.2],
 ['Orchid','wav',132,54,'minor','house',[['In',8,'p',.6],['Drop',16,'kshbpl',1],['Out',4,'p',.5]],'idea',27,['For Kit'],'Kit Mercer','Kit Mercer','F# minor',-9.9],
 ['Long Way Home','wav',88,55,'major','lofi',[['In',8,'p',.5],['A',16,'ksbp',.8],['B',16,'ksbplv',.95],['Out',8,'pl',.5]],'refining',34,['Vocals needed'],'Juno Vale','Odessa Lane','G major',-10.3],
 ['Halogen','flac',136,52,'minor','house',[['In',16,'kh',.6],['Drop',32,'kshbpl',1],['Break',8,'p',.5],['Drop',24,'kshbpl',1]],'done',48,['Late night'],'Juno Vale','Juno Vale','E minor',-7.9]];
const id={'Night Bus':nb.id};let s=2;
for(const [t,ext,bpm,root,mode,style,sec,status,ago,tags,prod,art,key,l] of songs){const x=render({bpm,root,mode,style,sections:sec,s:s++});const o=await up(x.mix,`${t.toLowerCase()}.${ext}`,{durationMs:x.ms,peaks:peaksOf(x.mix),analysis:{...an(l,-.5),bpm,key},bars:{bpm,beats:4,startMs:0,markers:x.markers}},{forceNewTrack:true});id[t]=o.t.id;await api('PATCH','/tracks/'+o.t.id,{title:t,status,producer:prod,artist:art,tagIds:tags.map(z=>tag[z])});await cover(o.t.id,t);
 sql(`UPDATE tracks SET created_at=${now-ago*day},updated_at=${now-ago*day} WHERE id='${o.t.id}'; UPDATE track_versions SET created_at=${now-ago*day} WHERE track_id='${o.t.id}'`);}
for(const [n,list,c] of [['Night drive EP',['Night Bus','Glasshouse','Afterglow','Static Bloom','Halogen']],['Beats for Kit',['Copper','Orchid','Paper Moons']],['Summer tape',['Afterglow','Kitchen Radio','Second Wind','Long Way Home','Low Tide'],'Summer tape']]){const p=await api('POST','/packs',{name:n,order:list.map(z=>id[z])});if(c)await cover(p.id,c,'packs')}
const share=await api('POST','/shares',{kind:'track',targetId:nb.id,allowComments:true,allowDownload:true,showNotes:false}).catch(e=>{console.log(String(e));return null});
writeFileSync('/tmp/pk/land/demo.json',JSON.stringify({id,nv:nv.map(z=>z.v),share,uid:r.user.id,token:r.token}));
writeFileSync('/tmp/pk/land/user.js',`localStorage.setItem('pocket.token',${JSON.stringify(r.token)});localStorage.setItem('pocket.user',${JSON.stringify(JSON.stringify(r.user))});`);console.log('seeded',Object.keys(id).length,share&&Object.keys(share));

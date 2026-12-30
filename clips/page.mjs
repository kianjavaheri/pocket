import { open, sleep } from './cdp.mjs';
const w=+process.argv[2]||1440,h=+process.argv[3]||900,touch=w<800,tag='p'+w;
const p=await open({port:9700+w%97,w,h,touch,user:'',base:'http://localhost:8788'}); await p.go('/',2500); const land=n=>p.shot('land/'+n);
await land(tag+'_0'); const H=await p.ev('document.documentElement.scrollHeight'); let i=1; for(let y=h-90;y<H&&i<14;y+=h-90){await p.ev(`scrollTo({top:${y},behavior:'instant'})`);await sleep(900);await land(tag+'_'+i++)}
console.log(H, 'overflow', await p.ev('document.documentElement.scrollWidth-innerWidth'), await p.ev(`[...document.querySelectorAll('.tabs button')].map(b=>b.getAttribute('aria-selected')).join()`), await p.ev('document.fonts.size+" "+[...document.fonts].map(f=>f.status).join()'), p.errors); p.close();

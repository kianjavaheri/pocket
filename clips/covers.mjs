// made-up cover art, drawn in a page
import { open } from './cdp.mjs'; import { writeFileSync } from 'node:fs';
const p=await open({port:9510,w:600,h:600,touch:false,user:'',base:'about:blank'}); await p.ev(`document.body.style.margin=0`);
const C={
'Night Bus':['#0b1030','#2a3fd0','#f3a14a','bus'],'Paper Moons':['#f1e6d2','#e2694a','#2b2a33','moons'],'Slow Burn':['#2a0a0a','#d6381f','#ffb14d','burn'],'Glasshouse':['#0d2b26','#3fae8a','#d9f2d0','grid'],
'Low Tide':['#a9c9d6','#2f6f8f','#f4ead9','waves'],'Copper':['#1b1210','#b8622f','#f0b98a','rings'],'Afterglow':['#3a1147','#f0578a','#ffc27a','sun'],'Static Bloom':['#e9e4f7','#7a5cf0','#1c1733','bloom'],
'Second Wind':['#dfe9e2','#4b8f6a','#143325','stripes'],'Velvet Rope':['#1a0612','#a11d4c','#f2c7d2','rope'],'Kitchen Radio':['#f6d25a','#e5562f','#26211c','dots'],'Orchid':['#f7d9e6','#c43f86','#4a1236','petal'],
'Long Way Home':['#101418','#5d7689','#f5e6c8','road'],'Halogen':['#0c0c0e','#f2f0e6','#f5b946','bar'],'Summer tape':['#ff9a5a','#ff5d7a','#fff0d0','sun']};
for(const [name,[a,b,c,k]] of Object.entries(C)){ const url=await p.ev(`(()=>{const W=800,x=Object.assign(document.createElement('canvas'),{width:W,height:W}),g=x.getContext('2d');const [a,b,c,k]=${JSON.stringify([a,b,c,k])};
 const lin=(...s)=>{const q=g.createLinearGradient(0,0,0,W);s.forEach((z,i)=>q.addColorStop(i/(s.length-1),z));return q}; const rad=(X,Y,r,z,al='ff')=>{const q=g.createRadialGradient(X,Y,0,X,Y,r);q.addColorStop(0,z+al);q.addColorStop(1,z+'00');g.fillStyle=q;g.fillRect(0,0,W,W)}; const circ=(X,Y,r,z)=>{g.fillStyle=z;g.beginPath();g.arc(X,Y,r,0,7);g.fill()};
 g.fillStyle=a;g.fillRect(0,0,W,W);
 ({bus(){g.fillStyle=lin('#0a0f33','#1b2aa0','#0a0f33');g.fillRect(0,0,W,W);rad(640,150,420,'#5b74ff','cc');g.save();g.translate(400,400);g.rotate(-.16);for(let i=0;i<6;i++){const q=g.createLinearGradient(0,-80,0,80);q.addColorStop(0,'#ffd08a');q.addColorStop(1,c);g.fillStyle=q;g.shadowColor=c;g.shadowBlur=50;g.beginPath();g.roundRect(-520+i*178,-85,148,170,26);g.fill()}g.shadowBlur=0;g.fillStyle='#f4f0ff';g.fillRect(-700,150,1400,7);g.globalAlpha=.35;g.fillRect(-700,185,1400,4);g.restore();g.globalAlpha=1},
 moons(){circ(300,330,190,b);circ(385,290,175,a);circ(560,560,110,c);circ(520,530,100,a)},
 burn(){rad(400,820,760,b);rad(400,860,430,c);circ(400,300,70,c)},
 grid(){g.fillStyle=lin(b,a);g.fillRect(0,0,W,W);g.strokeStyle=c;g.lineWidth=5;for(let i=1;i<6;i++){g.globalAlpha=.25+.12*i;g.beginPath();g.moveTo(400,90);g.lineTo(i*160-80,W);g.stroke();g.beginPath();g.moveTo(0,90+i*i*24);g.lineTo(W,90+i*i*24);g.stroke()}g.globalAlpha=1;circ(400,230,90,c)},
 waves(){g.fillStyle=lin(c,a);g.fillRect(0,0,W,W);for(let i=0;i<7;i++){g.fillStyle=b;g.globalAlpha=.16+.1*i;g.beginPath();g.moveTo(0,W);for(let X=0;X<=W;X+=8)g.lineTo(X,330+i*66+Math.sin(X/(90+i*8)+i*1.7)*26);g.lineTo(W,W);g.fill()}g.globalAlpha=1},
 rings(){for(let i=9;i>0;i--)circ(400,400,i*42,i%2?b:a);rad(250,200,520,c,'66');circ(400,400,22,c)},
 sun(){g.fillStyle=lin(a,b,c);g.fillRect(0,0,W,W);circ(400,420,190,c);g.fillStyle=b;for(let i=0;i<6;i++)g.fillRect(180,440+i*32,440,6+i*3)},
 bloom(){g.translate(400,400);for(let i=0;i<12;i++){g.rotate(Math.PI/6);g.globalAlpha=.42;g.fillStyle=b;g.beginPath();g.ellipse(0,-170,62,170,0,0,7);g.fill()}g.globalAlpha=1;g.setTransform(1,0,0,1,0,0);circ(400,400,56,c)},
 stripes(){g.translate(400,400);g.rotate(-.5);for(let i=-9;i<9;i++){g.fillStyle=i%3?b:c;g.globalAlpha=i%3===1?.45:1;g.fillRect(-700,i*74,1400,i%3?38:16)}g.globalAlpha=1;g.setTransform(1,0,0,1,0,0)},
 rope(){rad(400,360,560,b);g.strokeStyle=c;g.lineWidth=26;g.lineCap='round';g.beginPath();g.moveTo(120,230);g.quadraticCurveTo(400,720,680,230);g.stroke();circ(120,220,34,c);circ(680,220,34,c)},
 dots(){for(let y=0;y<9;y++)for(let X=0;X<9;X++)circ(80+X*80,80+y*80,8+20*Math.abs(Math.sin(X*.6+y*.45)),(X+y)%5?c:b)},
 petal(){g.translate(400,430);for(let i=0;i<5;i++){g.rotate(Math.PI*2/5);const q=g.createLinearGradient(0,0,0,-330);q.addColorStop(0,c);q.addColorStop(1,b);g.fillStyle=q;g.beginPath();g.moveTo(0,0);g.bezierCurveTo(-190,-120,-120,-330,0,-330);g.bezierCurveTo(120,-330,190,-120,0,0);g.fill()}g.setTransform(1,0,0,1,0,0);circ(400,430,34,a)},
 road(){g.fillStyle=lin(b,a);g.fillRect(0,0,W,W);circ(400,330,70,c);g.fillStyle=a;g.beginPath();g.moveTo(0,W);g.lineTo(370,360);g.lineTo(430,360);g.lineTo(W,W);g.fill();g.fillStyle=c;for(let i=0;i<5;i++){const s=1+i*1.5;g.fillRect(400-3*s,400+i*i*22,6*s,22*s*.6)}},
 bar(){rad(400,400,520,c,'55');g.shadowColor=c;g.shadowBlur=90;g.fillStyle=b;g.beginPath();g.roundRect(150,382,500,36,18);g.fill();g.fill();g.shadowBlur=0}})[k]();
 const d=g.getImageData(0,0,W,W);for(let i=0;i<d.data.length;i+=4){const n=(Math.random()-.5)*22;d.data[i]+=n;d.data[i+1]+=n;d.data[i+2]+=n}g.putImageData(d,0,0);return x.toDataURL('image/jpeg',.88)})()`);
 if(!String(url).startsWith('data:')){console.log(name,url);continue} writeFileSync(`/tmp/pk/land/covers/${name.replace(/ /g,'_')}.jpg`,Buffer.from(url.split(',')[1],'base64')); } p.close();

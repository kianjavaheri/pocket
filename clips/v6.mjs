import { render, save } from './synth.mjs';
const full=[['Intro',8,'ph',.65],['Verse',16,'kbph',.85],['Build',8,'pshb',.6],['Drop',16,'kshbpl',1],['Break',12,'pvb',.75],['Drop 2',16,'kshbplv',1],['Outro',8,'kbph',.8]];
const x=render({bpm:122,root:57,mode:'minor',sections:full,gain:1.15}); save(x.mix,'/tmp/pk/land/dist/night bus v6.wav');

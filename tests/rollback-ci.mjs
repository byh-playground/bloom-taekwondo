import {probe} from './rollback-fixture.js';import {build} from 'esbuild';import {chromium,firefox} from 'playwright';
const full=await probe(600,true), print=r=>{const {summary,...rest}=r;return rest;};console.log('Node independent native worlds',print(full));
const bundle=await build({entryPoints:['tests/rollback-fixture.js'],bundle:true,platform:'browser',format:'iife',globalName:'Probe',write:false});
for(const [name,engine] of [['chromium',chromium],['firefox',firefox]]){
 const b=await engine.launch({headless:true});try{
 const p=await b.newPage();await p.addScriptTag({content:bundle.outputFiles[0].text});
 const result=await p.evaluate(async()=>await Probe.probe(100,false));
 const bad=result.summary.findIndex((h,i)=>h[0]!==full.summary[i][0]);console.log(name,print(result),'first inequality tick',bad,'node',full.summary[bad],'browser',result.summary[bad]);}
 finally{await b.close();}
}
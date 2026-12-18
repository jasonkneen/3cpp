import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
const browser=await chromium.launch({channel:'chrome'})
try{
let reference
for(const url of [pathToFileURL(process.argv[2]).href,pathToFileURL('dist/Rusthawk.html').href,process.argv[3]]){
 const p=await browser.newPage({viewport:{width:960,height:540}})
 p.on('pageerror',e=>console.error(e.stack?.slice(0,420)))
 p.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,150))})
 await p.addInitScript(()=>{let seed=123;Math.random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);window.requestAnimationFrame=()=>0})
 await p.goto(url)
 await p.waitForFunction(()=>window.__game?.W.done,null,{polling:100,timeout:15000})
 const result=await p.evaluate(()=>{
 const g=window.__game
 g.lockRes(0);g.takeover()
 const frames=[]
 function hash(data){let x=0;for(const byte of data)x=Math.imul(x^byte,16777619);return x}
 for(let theme=0;theme<2;theme++)for(let v=0;v<3;v++){
 g.setTheme(theme,true);g.setView(v,true);g.input({fire:true});g.step(20);g.render(.2)
 const [w,h,a,b]=g.res,pixels=new Uint8Array(w*h*4),gl=document.getElementById('gl').getContext('webgl2')
 gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
 frames.push([hash(pixels),hash(document.getElementById('hud').getContext('2d').getImageData(0,0,a,b).data),gl.getError()])
 }
 return {frames,errors:g.errs,pos:[g.h.x,g.h.y,g.h.z]}
 })
 console.log(url,result)
 assert.deepEqual(result.errors,[])
 if(reference)assert.deepEqual(result,reference)
 reference=result
 await p.close()
}
}finally{await browser.close()}

import {build,transform} from 'esbuild'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
const {outputFiles:[game]}=await build({entryPoints:['examples/rusthawk/main.js'],format:'esm',target:'es2022',write:false,bundle:true,minify:true,legalComments:'none'})
function leb(n){const a=[];do{a.push((n&127)|(n>127?128:0));n>>>=7}while(n);return Buffer.from(a)}
function section(key,value){
 const data=Buffer.concat([leb(key.length),Buffer.from(key),Buffer.from(value)])
 return Buffer.concat([Buffer.of(0),leb(data.length),data])
}
const html=readFileSync('examples/rusthawk/index.html','utf8')
const css=await transform(html.split('<style>')[1].split('</style>')[0],{loader:'css',minify:true})
const layout='<style>'+css.code+'</style>'+html.split('<body>')[1].split('<script')[0].trim()
const wasm=Buffer.concat([readFileSync('dist/rusthawk-engine.wasm'),section('layout',layout),section('app',game.contents)])
new WebAssembly.Module(wasm)
const out='dist/rusthawk/'
mkdirSync(out,{recursive:true})
writeFileSync(out+'rusthawk.wasm',wasm)
for(const standalone of [false,true]){
 const source=standalone?'WebAssembly.compile(Uint8Array.from(atob("'+wasm.toString('base64')+'"),c=>c.charCodeAt(0)))':'WebAssembly.compileStreaming(fetch("./rusthawk.wasm"))'
 const loader=await transform(`const mod=globalThis.rusthawkModule=await ${source}
 const get=name=>new TextDecoder().decode(WebAssembly.Module.customSections(mod,name)[0])
 document.body.insertAdjacentHTML('afterbegin',get('layout'))
 const s=document.createElement('script');s.type='module';s.textContent=get('app');document.body.append(s)`,{minify:true,target:'es2022'})
 writeFileSync(standalone?'dist/Rusthawk.html':out+'index.html',html.split('<meta name="claude')[0].replace(/\n/g,'')+'</head><body><script type="module">'+loader.code+'</script></body></html>')
}

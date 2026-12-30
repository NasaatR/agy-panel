const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const path=require('node:path');
process.chdir(path.join(__dirname,'..'));
const Panel=require(path.resolve('src/core.js'));
const source=name=>fs.readFileSync('src/'+name,'utf8').replace(/\r\n/g,'\n');
const css=source('panel.css');
if (/<\/style/i.test(css)) throw Error('Unsafe style boundary');
const coreSrc=source('core.js');
const code='(function(){\n"use strict";\n'+coreSrc.split('module.exports=Panel;')[0]+source('app.js')+'\n})();';
execFileSync(process.execPath,['--check'],{input:code,stdio:['pipe','inherit','inherit']});
if (/<\/script/i.test(code)) throw Error('Unsafe script boundary');
const digest=createHash('sha256').update(code).digest('base64');
const html=source('shell.html').replace('SCRIPT_DIGEST',digest)
  .replace('/* PANEL_CSS */',()=>css).replace('/* PANEL_JS */',()=>code);
const cspMatch=html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
if(!cspMatch) throw Error('Missing CSP meta tag');
const connectDir=cspMatch[1].split(';').map(s=>s.trim()).find(s=>s.startsWith('connect-src '));
if(!connectDir) throw Error('Missing CSP connect-src directive');
const cspTokens=connectDir.split(/\s+/).slice(1);
const cspHosts=cspTokens.filter(t=>t!=="'self'").map(t=>{
  const m=t.match(/^https:\/\/\*\.([a-z0-9.-]+)$/);
  if(!m) throw Error('Unsupported connect-src token: '+t);
  return m[1].toLowerCase();
});
const reMatch=coreSrc.match(/\(\?:([a-z0-9\\.|_-]+)\)\$\/\.test\(host\)/);
if(!reMatch) throw Error('Missing Panel.apiOrigin host allowlist regex');
const coreHosts=reMatch[1].split('|').map(s=>s.replace(/\\\./g,'.').toLowerCase());
if(cspHosts.length!==coreHosts.length || [...cspHosts].sort().join()!==[...coreHosts].sort().join()) {
  throw Error('CSP connect-src / Panel.apiOrigin allowlist mismatch');
}
for(const suffix of coreHosts){
  if(Panel.apiOrigin('https://demo.'+suffix)!=='https://demo.'+suffix ||
     Panel.apiOrigin('https://a.b.'+suffix)!=='https://a.b.'+suffix ||
     Panel.apiOrigin('https://evil'+suffix)!=='') {
    throw Error('Panel.apiOrigin failed for allowlisted suffix: '+suffix);
  }
}
const boot=JSON.parse(html.match(/<script id="agy-boot" type="application\/json">(.*?)<\/script>/)[1]);
if(boot.allowInitDataApi!==false || Object.keys(boot).sort().join()!=='allowInitDataApi,version') throw Error('Invalid static boot');
if(!html.includes(code)||!html.includes(css)||!html.includes(digest)||!fs.existsSync('.nojekyll'))throw Error('Incomplete build');
fs.writeFileSync('index.html',html);
console.log('Pages index.html · '+Buffer.byteLength(html)+' bytes · inline JS syntax OK');

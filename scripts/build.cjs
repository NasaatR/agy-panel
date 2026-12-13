const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const path=require('node:path');
process.chdir(path.join(__dirname,'..'));
const source=name=>fs.readFileSync('src/'+name,'utf8').replace(/\r\n/g,'\n');
const code='(function(){\n"use strict";\n'+source('core.js').split('module.exports=Panel;')[0]+source('app.js')+'\n})();';
execFileSync(process.execPath,['--check'],{input:code,stdio:['pipe','inherit','inherit']});
if (/<\/script/i.test(code)) throw Error('Unsafe script boundary');
const digest=createHash('sha256').update(code).digest('base64');
const html=source('shell.html').replace('SCRIPT_DIGEST',digest)
  .replace('/* PANEL_CSS */',()=>source('panel.css')).replace('/* PANEL_JS */',()=>code);
const boot=JSON.parse(html.match(/<script id="agy-boot" type="application\/json">(.*?)<\/script>/)[1]);
if(boot.allowInitDataApi!==false || Object.keys(boot).sort().join()!=='allowInitDataApi,version') throw Error('Invalid static boot');
if(!html.includes(code)||!html.includes(digest)||!fs.existsSync('.nojekyll'))throw Error('Incomplete build');
fs.writeFileSync('index.html',html);
console.log('Pages index.html · '+Buffer.byteLength(html)+' bytes · inline JS syntax OK');

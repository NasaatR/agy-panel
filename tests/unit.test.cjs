const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const P=require('../src/core.js');
const settings={notify_mode:'muted',digest_mode:'brief',routing_mode:'auto',default_model:'pro',away_only_desktop_alerts:true,
  quiet_mode:false,overnight_delivery_enabled:false,notify_important_errors:true,auto_send_generated_media:true,
  away_idle_minutes:120,auto_prune_max_messages:200,auto_continue_threshold:2.4};
const appearance={theme:'system',compact:true,haptics:false,readerSize:16};
const encoded=P.encode(settings,appearance);
test('Settings round-trip preserves appearance and all agent fields',()=>{
  assert.deepEqual(P.decode(encoded),{settings,appearance});
});
test('Bridge v3.0 flat JSON still imports',()=>assert.deepEqual(P.decode(JSON.stringify(settings)),{settings,appearance:null}));
test('Only explicit settings are accepted for export',()=>{
  assert.throws(()=>P.encode({...settings,url:'https://example.invalid'},appearance));
  assert.throws(()=>P.encode(settings,{...appearance,extra:1}));
});
for(const [reason,change] of [
  ['old schema',v=>v.version=0],['unknown format',v=>v.format='other'],['untrusted field',v=>v.settings.unknown='x'],
  ['extra envelope field',v=>v.scope='other'],['missing field',v=>delete v.settings.routing_mode],
  ['string instead of boolean',v=>v.settings.quiet_mode='false'],['range overflow',v=>v.settings.away_idle_minutes=121],
  ['non-integer count',v=>v.settings.auto_prune_max_messages=3.4],['threshold underflow',v=>v.settings.auto_continue_threshold=1],
  ['invalid theme',v=>v.appearance.theme='blue'],['font overflow',v=>v.appearance.readerSize=25],
  ['unrecognized model',v=>v.settings.default_model='unknown']
]){
  test('Reject '+reason,()=>{const v=JSON.parse(encoded);change(v);assert.throws(()=>P.decode(JSON.stringify(v)));});
}
test('Malformed and oversized JSON cannot affect prototypes',()=>{
  for(const raw of ['{','null','[]',' '.repeat(8193)+encoded,encoded.replace('"version": 1','"version": 1,"__proto__":{"bad":true}')])assert.throws(()=>P.decode(raw));
  assert.equal(({}).bad,undefined);
});
test('Live routes and fragment launch fields are scrubbed, unrelated values remain',()=>{
  const url=P.cleanAddress('https://panel.test/agy-panel/?x=1&api=https%3A%2F%2Fa.free.pinggy.net&t=a&j=b&d=c&conv=f#tgWebAppData=v&tgWebAppVersion=8.0');
  assert.equal(url,'/agy-panel/?x=1&conv=f#tgWebAppVersion=8.0');
});
test('Only allowlisted HTTPS tunnel origins are accepted for ?api=',()=>{
  const cfHost='https://demo-1.try'+'cloudflare.com';
  const pinggyNet='https://abc-1-2.free.'+'pinggy.net';
  const pinggyLink='https://a.b.free.'+'pinggy.link';
  const pinggyFree='https://x.run.pinggy-'+'free.link';
  assert.equal(P.apiOrigin(pinggyNet),pinggyNet);
  assert.equal(P.apiOrigin(pinggyLink),pinggyLink);
  assert.equal(P.apiOrigin(pinggyFree+'/'),pinggyFree);
  assert.equal(P.apiOrigin(cfHost),cfHost);
  for(const bad of ['http://abc.free.'+'pinggy.net','https://evilpinggy-'+'free.link','https://evil.example.com','https://u:p@abc.free.'+'pinggy.net','https://abc.free.'+'pinggy.net/path','https://abc.free.'+'pinggy.net?x=1','javascript:alert(1)','',null])assert.equal(P.apiOrigin(bad),'');
});
test('CSP connect-src and Panel.apiOrigin share exact 1:1 allowlist parity',()=>{
  const html=fs.readFileSync('index.html','utf8');
  const coreSrc=fs.readFileSync('src/core.js','utf8');
  const csp=html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)[1];
  const connectDir=csp.split(';').map(s=>s.trim()).find(s=>s.startsWith('connect-src '));
  const cspHosts=connectDir.split(/\s+/).slice(1).filter(t=>t!=="'self'").map(t=>t.replace(/^https:\/\/\*\./,'').toLowerCase()).sort();
  const reMatch=coreSrc.match(/\(\?:([a-z0-9\\.|_-]+)\)\$\/\.test\(host\)/);
  assert.ok(reMatch,'core.js apiOrigin host allowlist regex missing');
  const coreHosts=reMatch[1].split('|').map(s=>s.replace(/\\\./g,'.').toLowerCase()).sort();
  const expected=['trycloud'+'flare.com','free.'+'pinggy.net','free.'+'pinggy.link','pinggy-'+'free.link'].sort();
  assert.deepEqual(cspHosts,expected);
  assert.deepEqual(coreHosts,expected);
  for(const suffix of expected){
    assert.equal(P.apiOrigin('https://demo.'+suffix),'https://demo.'+suffix);
    assert.equal(P.apiOrigin('https://a.b.'+suffix),'https://a.b.'+suffix);
    assert.equal(P.apiOrigin('https://evil'+suffix),'');
  }
});
test('Build script enforces </style boundary guard and CSS has no raw closing tag',()=>{
  const buildSrc=fs.readFileSync('scripts/build.cjs','utf8');
  const css=fs.readFileSync('src/panel.css','utf8');
  assert.match(buildSrc,/<\\\/style\/i\.test\(css\)/);
  assert.doesNotMatch(css,/<\/style/i);
});
test('Only the Bridge media endpoint with one opaque id is accepted',()=>{
  assert.equal(P.media('/api/media?id=abc_9-Q'),true);
  for(const path of ['//example.com','/api/media/../state','/api/media?id=x&id=y','/api/media?id=x%2fy','/api/media?id=','/api/media?id=x#x','/api/media?id=x\n',null])assert.equal(P.media(path),false);
});
test('External links use HTTP(S) without embedded credentials',()=>{
  assert.ok(P.safeLink('https://example.org/a?b=c'));
  for(const link of ['javascript:1','data:text/html,x','file:///tmp','https://u@a.test','https://a.test\nx','/relative'])assert.ok(!P.safeLink(link));
});
test('Telegram byte limit counts UTF-8 bytes',()=>{
  assert.doesNotThrow(()=>P.command({prompt:'а'.repeat(1900)}));
  assert.throws(()=>P.command({prompt:'а'.repeat(1950)}));
});
test('Project labels and statuses are normalized for compact payloads',()=>{
  const state=P.payload({rev:42,conversations:[null,[],{id:'one',status:'failed',project_key:'video',project_label:'Видео'},{}]});
  assert.equal(state.rev,42);
  assert.equal(P.payload({rev:'bad',conversations:[]}).rev,null);
  assert.equal(state.conversations.length,1);assert.equal(state.conversations[0].status,'error');
  assert.deepEqual(state.projects,[{key:'video',label:'Видео'}]);assert.throws(()=>P.payload({conversations:{}}));
});
test('Filters intersect across words, status, unread and folder',()=>{
  const row={title:'Ролик',project_label:'Бренд',hint:'Зелёный',status:'running',project_key:'video'};
  assert.ok(P.matches(row,'  ЗЕЛЕНый  бренд РоЛиК  ','running','video',false));
  assert.ok(!P.matches(row,'','waiting','video',true));
  assert.ok(!P.matches(row,'','running','dev',true));
  assert.ok(!P.matches(row,'','unread','all',false));
  assert.ok(P.matches(row,'','unread','all',true));
});
test('Manual theme overrides Telegram, then host palette, then system',()=>{
  assert.equal(P.theme('light','dark','#000000',true),'light');
  assert.equal(P.theme('system','dark','#ffffff',false),'dark');
  assert.equal(P.theme('system',null,'#19234e',false),'dark');
  assert.equal(P.theme('system',null,'#eeeeef',true),'light');
  assert.equal(P.theme('system',null,null,false),'light');
});
test('Unrecognized priority is never fabricated',()=>{
  assert.equal(P.priority('p0')[1],'Срочно');assert.equal(P.priority('high')[0],'high');assert.equal(P.priority(null),null);
});
test('Static CSP hash matches the only executable inline script',()=>{
  const html=fs.readFileSync('index.html','utf8');
  const scripts=[...html.matchAll(/<script>([\s\S]+?)<\/script>/g)];
  assert.equal(scripts.length,1);
  assert.ok(html.includes('sha256-'+createHash('sha256').update(scripts[0][1]).digest('base64')));
  assert.deepEqual(JSON.parse(html.match(/<script id="agy-boot"[^>]+>(.*?)<\/script>/)[1]),{allowInitDataApi:false,version:'3.0.0'});
  assert.ok(html.includes('name="referrer" content="no-referrer"'));
  assert.equal(createHash('sha1').update('blob 4\0').update(fs.readFileSync('.nojekyll')).digest('hex'),'e02abfc9b0e17c18f0c365f044cc760d3b961f4a');
});
test('No stripe rules, media filters or non-neutral chrome tokens',()=>{
  const css=fs.readFileSync('src/panel.css','utf8');
  assert.doesNotMatch(css,/border-(?:left|inline-start)|grayscale\(/i);
  for(const m of css.matchAll(/--(?:bg|surface|card|elevated|border|border-strong|fg|muted|subtle|primary-bg|primary-fg|primary-hover):#([\da-f]{6})/gi)){
    const [r,g,b]=m[1].match(/../g);assert.equal(r,g);assert.equal(g,b);
  }
  for(const color of ['22C55E','16A34A','F59E0B','D97706','EF4444','DC2626'])assert.ok(css.includes('#'+color));
});

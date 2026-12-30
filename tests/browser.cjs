const {chromium}=require('playwright-core');
const fs=require('node:fs');
const {deflateSync}=require('node:zlib');
const assert=require('node:assert/strict');

const conversations=[
  {id:'clip',title:'Монтаж шоурила',project_key:'video',project_label:'Видео',pinned:true,priority:'high',status:'running',elapsed:'2 мин',hint:'Собираю финальную версию ролика'},
  {id:'web',title:'Новая главная страница',project_key:'site',project_label:'Портфолио',status:'waiting',elapsed:'8 мин',hint:'Какой из двух вариантов оставляем?'},
  {id:'motion',title:'Анимация логотипа',project_key:'studio',project_label:'Студия',status:'done',elapsed:'26 мин',hint:'Экспортировал три версии для клиента'},
  {id:'build',title:'Сборка приложения',project_key:'dev',project_label:'Разработка',status:'error',elapsed:'1 ч',priority:'urgent',hint:'Сборка остановилась на проверке типов'},
  {id:'music',title:'Подбор музыки',project_key:'video',project_label:'Видео',status:'done',elapsed:'2 ч',hint:'Нашёл четыре трека для монтажа'},
  {id:'long',title:'ОченьДлинныйЗаголовок'.repeat(12),project_key:'long',project_label:'ОченьДлинноеИмяБезПробелов'.repeat(7),status:'waiting',priority:'high',hint:'д'.repeat(300),elapsed:'минут'.repeat(12)}
];
const fixture={conversations,projects:conversations.filter(c=>c.id!=='music').map(c=>({key:c.project_key,label:c.project_label})),settings:{away_idle_minutes:108,auto_prune_max_messages:161},work_status:{plain:'Текущие задачи\n'+'Продолжается работа. '.repeat(60)}};
const packed=data=>deflateSync(JSON.stringify(data)).toString('base64url');
function launch(){
  const executablePath=process.env.CHROMIUM_PATH;
  return chromium.launch({executablePath,headless:true,args:['--disable-dev-shm-usage','--disable-gpu']});
}
async function pageFor(browser,options={}){
  const {width=390,height=844,theme='dark',live=false,initData='',data=fixture,telegram=true,query='',reducedMotion='reduce',mobile=width<600,realFetch=false}=options;
  const page=await browser.newPage({viewport:{width,height},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1,colorScheme:theme,reducedMotion});
  page.setDefaultTimeout(3500);
  const errors=[];
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  page.on('pageerror',e=>errors.push(String(e)));
  const html=fs.readFileSync('index.html','utf8');
  await page.route('https://telegram.org/**',r=>r.fulfill({contentType:'text/javascript',body:'/* mock host */'}));
  await page.route('https://panel.test/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:live?html.replace('"allowInitDataApi": false','"allowInitDataApi": true'):html}));
  if(options.noStorage)await page.addInitScript(()=>{
    for(const key of ['localStorage','sessionStorage']){
      Object.defineProperty(window,key,{get(){throw new DOMException('unavailable','SecurityError');}});
    }
  });
  await page.addInitScript(({data,theme,live,initData,telegram,realFetch})=>{
    const hooks=new Map();
    const host=window.host={calls:[],sends:[],hits:[],haptics:[],status:200,events:[],eventAborts:[],counter:0,data,details:{},uploads:[],copy:'',fire:name=>hooks.get(name)?.(),actions:[],deniedClipboard:false};
    if(telegram)window.Telegram={WebApp:{
      platform:'test',initData:initData||(live?crypto.randomUUID():''),themeParams:{bg_color:theme==='dark'?'#192457':'#defafc'},colorScheme:theme,
      ready:()=>host.calls.push('ready'),expand:()=>host.calls.push('expand'),close:()=>host.calls.push('close'),isVersionAtLeast:()=>true,
      disableVerticalSwipes:()=>host.calls.push('lock'),setBackgroundColor:c=>host.background=c,
      setHeaderColor:c=>host.header=c,setBottomBarColor:c=>host.bottom=c,
      sendData:v=>host.sends.push(JSON.parse(v)),onEvent:(k,fn)=>hooks.set(k,fn),offEvent:k=>hooks.delete(k),
      BackButton:{show(){},hide(){},onClick(fn){host.back=fn;}},
      HapticFeedback:{selectionChanged:()=>host.haptics.push('select'),impactOccurred:v=>host.haptics.push(v),notificationOccurred:v=>host.haptics.push(v)}
    }};
    Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async s=>{if(host.deniedClipboard)throw Error();host.copy=s;},
      readText:async()=>{if(host.deniedClipboard)throw Error();return host.copy;}
    }});
    if(realFetch)return;
    window.fetch=async(path,opt={})=>{
      const reqPath=String(path).replace(/^https:\/\/[^/]+/,'');
      const isStrBody=typeof opt.body==='string';
      const body=isStrBody?JSON.parse(opt.body):null;
      host.hits.push({url:String(path),path:reqPath,body,redirect:opt.redirect,mode:opt.mode,auth:!!opt.headers['X-Telegram-Init-Data'],noScreen:opt.headers['X-Pinggy-No-Screen']||''});
      if(host.override){const r=await host.override(reqPath,opt,String(path));if(r)return r;}
      if(host.status!==200)return Response.json({error:'sensitive upstream message'},{status:host.status});
      if(reqPath==='/api/events')return new Response(new ReadableStream({start(c){
        const idx=host.events.length;
        host.events.push(c);
        opt.signal?.addEventListener('abort',()=>{
          host.eventAborts.push(idx);
          try{c.error(new DOMException('Aborted','AbortError'));}catch{}
        },{once:true});
      }}),{headers:{'Content-Type':'text/event-stream; charset=utf-8'}});
      if(reqPath==='/api/state')return Response.json(host.data);
      if(reqPath==='/api/settings'){host.data.settings=body.patch;return Response.json({settings:body.patch});}
      if(reqPath==='/api/upload'){
        const name=decodeURIComponent(opt.headers['X-Filename']||'file.bin');
        const ctype=opt.headers['Content-Type']||'application/octet-stream';
        const size=opt.body&&typeof opt.body.size==='number'?opt.body.size:0;
        const id='up'+(host.uploads.length+1);
        const kind=ctype.startsWith('image/')?'image':'file';
        host.uploads.push({id,name,ctype,size,kind});
        return Response.json({ok:true,id,name,size,kind});
      }
      if(reqPath==='/api/dispatch'){host.actions.push(body);return Response.json({ok:true});}
      if(reqPath.startsWith('/api/conversation?id=')){
        const params=new URLSearchParams(reqPath.split('?')[1]||'');
        const id=params.get('id')||'';
        const key=params.get('limit')==='all'?(id+':all'):id;
        return Response.json(host.details[key]||host.details[id]||{...host.data.conversations.find(c=>c.id===id),turns:[{role:'assistant',text:'Ответ '+id}]});
      }
      if(reqPath.startsWith('/api/media?id=')){
        const canvas=document.createElement('canvas');
        canvas.width=510;canvas.height=360;
        const ctx=canvas.getContext('2d');ctx.fillStyle=reqPath.endsWith('first')?'orangered':'royalblue';ctx.fillRect(0,0,510,360);
        return new Response(await new Promise(resolve=>canvas.toBlob(resolve,'image/png')));
      }
      throw Error('unexpected network request');
    };
  },{data,theme,live,initData,telegram,realFetch});
  if(options.beforeGoto)await options.beforeGoto(page);
  await page.goto('https://panel.test/agy-panel/'+(query||(live?'':'?d='+packed(data))));
  await page.waitForFunction(()=>document.querySelector('#home-recent-box')?.children.length>0 || !document.querySelector('#thread-view').classList.contains('hidden') || !document.querySelector('#connection-note').classList.contains('hidden'),null,{timeout:2500}).catch(()=>{throw Error('Startup '+errors.join('; '));});
  return {page,errors};
}
async function geometry(page){
  const issues=await page.evaluate(()=>{
    const problems=[];
    const width=innerWidth;
    const root=document.querySelector('dialog[open]')||document.getElementById('app-shell');
    for(const node of [document.documentElement,root,...root.querySelectorAll('*')]){
      const r=node.getBoundingClientRect();
      if(!r.width||!r.height||getComputedStyle(node).visibility==='hidden'||node.closest('details:not([open]) > :not(summary)'))continue;
      const label=node.id||node.className||node.tagName;
      const inHScroll=node.closest('.h-scroll')&&node!==node.closest('.h-scroll');
      if(!inHScroll&&(r.left<-.51||r.right>width+.51))problems.push([label,'bounds',r.left,r.right]);
      if(node.matches('button,summary,input,textarea')&&(r.width<43.99||r.height<43.99))problems.push([label,'tap',r.width,r.height]);
      if(node.matches('input,textarea')&&parseFloat(getComputedStyle(node).fontSize)<16)problems.push([label,'font']);
      if(node.matches('html,main,section,dialog,.sheet,.sheet-body,.drawer,.drawer-body,.drawer-filters,.chat-row,.row-main,.row-meta,.bottom-dock,.setting-row,.setting-ctrl,.seg,.card,.thread-view,.msg-row,.lightbox-bar,.composer-pill')&&node.scrollWidth>node.clientWidth+1)problems.push([label,'overflow',node.scrollWidth,node.clientWidth]);
    }
    return problems;
  });
  assert.deepEqual(issues,[]);
}
module.exports={launch,pageFor,fixture,geometry,packed};

const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {launch,pageFor,fixture,geometry,packed}=require('./browser.cjs');

let browser;
before(async()=>{browser=await launch();});
after(async()=>{await browser?.close();});
function scenario(title,options,exercise){
  test(title,{timeout:18000},async()=>{
    const {page,errors}=await pageFor(browser,options);
    try{await exercise(page);}
    finally{await page.close();assert.deepEqual(errors,[],'console and page errors: '+errors.join('; '));}
  });
}
const chat=(p,id)=>p.click('#home-recent-box [data-open-conv="'+id+'"]');
const click=(p,sel)=>p.locator(sel).first().click();
const closed=(p)=>p.keyboard.press('Escape');
const state=(p)=>p.evaluate(()=>window.host);
const visible=(p,sel)=>p.locator(sel).first().isVisible();

async function swipe(p,sel,x,y,dx,dy,cancel=false){
  await p.locator(sel).first().evaluate((el,[x,y,dx,dy,cancel])=>{
    for(const [type,scale] of [['touchstart',0],['touchmove',.55],['touchmove',1],[cancel?'touchcancel':'touchend',1]]){
      const point=new Touch({identifier:4,target:el,clientX:x+dx*scale,clientY:y+dy*scale});
      const end=type==='touchend'||type==='touchcancel';
      el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,touches:end?[]:[point],changedTouches:[point]}));
    }
  },[x,y,dx,dy,cancel]);
}

for(const [width,height] of [[360,720],[390,844],[430,932],[1280,900]]){
  for(const theme of ['dark','light']){
    scenario(`${width}×${height} ${theme} · reflow, touch, palette, 6 surfaces`,{width,height,theme},async p=>{
      await geometry(p);
      assert.equal(await p.getAttribute('html','data-theme'),theme);
      const palette=await p.evaluate(()=>{
        const css=getComputedStyle(document.documentElement);
        return ['--ok','--warn','--err'].map(k=>css.getPropertyValue(k).trim());
      });
      assert.deepEqual(palette,theme==='dark'?['#22C55E','#F59E0B','#EF4444']:['#16A34A','#D97706','#DC2626']);
      assert.deepEqual((await state(p)).calls,['ready','expand','lock']);
      assert.equal(await p.locator('#home-recent-box .chat-row').count(),6);
      for(const id of ['chats','projects','work','settings']){
        await p.click('#nav-'+id);
        await p.waitForSelector('dialog[open]');
        if(id==='settings')await p.evaluate(()=>document.querySelectorAll('details').forEach(d=>d.open=true));
        await geometry(p);
        await closed(p);
      }
      await chat(p,'long');await geometry(p);
      assert.equal((await state(p)).hits.length,0);
    });
  }
}
scenario('Host safe areas, viewport lock and keyboard shrink',{width:360,height:720},async p=>{
  await p.evaluate(()=>{
    const tg=window.Telegram.WebApp;
    tg.safeAreaInset={top:22,bottom:15,left:4,right:4};
    tg.contentSafeAreaInset={top:18,bottom:5};
    window.host.fire('safeAreaChanged');
  });
  assert.equal(await p.locator('#app-shell').evaluate(el=>getComputedStyle(el).paddingTop),'40px');
  await geometry(p);
  await p.focus('#chat-input');await p.setViewportSize({width:360,height:380});
  await p.waitForSelector('html.short');await geometry(p);
  assert.ok(await p.locator('#btn-send').evaluate(e=>e.getBoundingClientRect().bottom<=innerHeight));
  await p.setViewportSize({width:360,height:720});await p.waitForSelector('html:not(.short)');
  await p.click('#nav-settings');await p.setViewportSize({width:360,height:410});await p.waitForSelector('html.short');
  await geometry(p);
});
scenario('Desktop physical keys work with Cyrillic input, no IME submit',{width:1280},async p=>{
  await p.evaluate(()=>document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyK',key:'л',ctrlKey:true,bubbles:true})));
  assert.equal(await p.evaluate(()=>document.activeElement.id),'search-input');
  await p.keyboard.press('Alt+4');assert.ok(await visible(p,'#sheet-settings'));
  await p.evaluate(()=>document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyO',key:'Щ',ctrlKey:true,shiftKey:true,bubbles:true})));
  await p.fill('#chat-input','Привет');
  await p.locator('#chat-input').dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true});
  assert.equal((await state(p)).sends.length,0);
  await p.keyboard.press('Enter');assert.deepEqual((await state(p)).sends,[{action:'triage',prompt:'Привет'}]);
});
scenario('Filter intersection, reset, exact result opens and back',{width:360},async p=>{
  await p.click('[data-home-filter=error]');assert.equal(await p.locator('#home-recent-box .chat-row').count(),1);
  await p.click('#focus-search');await p.fill('#search-input','АНИМАЦИЯ  студия');
  await p.click('[data-sb-proj=studio]');await p.click('[data-sb-filter=done]');
  assert.equal(await p.locator('#tasks-list .chat-row').count(),1);
  await p.click('[data-sb-filter=error]');await p.click('#clear-filters');
  assert.equal(await p.locator('#tasks-list .chat-row').count(),6);
  await p.click('#tasks-list [data-open-conv=web]');assert.ok(await visible(p,'#thread-view'));
  await p.evaluate(()=>window.host.back());assert.ok(await visible(p,'#home-view'));
});
scenario('Folder lookup and task routing use the selected project',{},async p=>{
  await p.click('#nav-projects');await p.fill('#project-search','видео');
  assert.equal(await p.locator('.proj-row').count(),1);
  await p.click('[data-compose-proj=video]');await p.fill('#chat-input','Тест');
  await p.click('#btn-send');assert.deepEqual((await state(p)).sends,[{action:'new_task',project:'video',prompt:'Тест'}]);
});
scenario('Draft isolation and restoration across views',{},async p=>{
  await p.fill('#chat-input','Общий черновик');
  await chat(p,'clip');assert.equal(await p.inputValue('#chat-input'),'');
  await p.fill('#chat-input','Первый черновик');
  await p.click('#nav-chats');await p.click('#tasks-list [data-open-conv=web]');
  assert.equal(await p.inputValue('#chat-input'),'');
  await p.fill('#chat-input','Второй черновик');await p.click('#btn-new-chat');
  assert.equal(await p.inputValue('#chat-input'),'Общий черновик');
  await chat(p,'clip');assert.equal(await p.inputValue('#chat-input'),'Первый черновик');
  assert.doesNotMatch(await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/черновик/);
});
scenario('System, manual appearance and density survive reload',{width:360},async p=>{
  await p.evaluate(()=>{window.Telegram.WebApp.colorScheme='light';window.host.fire('themeChanged');});
  assert.equal(await p.getAttribute('html','data-theme'),'light');
  await p.click('#nav-settings');
  const before=await p.locator('#appearance-preview .chat-row').boundingBox();
  await p.click('#sw-compact');await p.click('#theme-mode [data-val=dark]');
  assert.ok((await p.locator('#appearance-preview .chat-row').boundingBox()).height<before.height);
  await p.evaluate(()=>window.host.fire('themeChanged'));
  assert.equal(await p.getAttribute('html','data-theme'),'dark');
  await p.reload();await p.waitForSelector('#home-recent-box .chat-row');
  assert.equal(await p.getAttribute('html','data-compact'),'true');
  await p.click('#nav-settings');await p.click('#reset-local');
  assert.equal(await p.getAttribute('html','data-compact'),'false');
  assert.equal(await p.getAttribute('[data-val=system]','aria-pressed'),'true');
});
scenario('Copy and import stay allowlisted, atomic and staged until Apply',{live:true},async p=>{
  await p.click('#nav-settings');await p.click('#btn-copy-json');
  const before=JSON.parse((await state(p)).copy);
  assert.equal(before.settings.away_idle_minutes,108);
  assert.equal(before.settings.auto_prune_max_messages,161);
  assert.doesNotMatch(JSON.stringify(before),/https?:|initData|token|Montage|проект|video|agentId/i);
  before.settings.auto_continue_threshold=2.45;before.appearance.compact=true;before.settings.quiet_mode=true;
  await p.evaluate(v=>window.host.copy=JSON.stringify(v),before);
  await p.click('#btn-import-json');
  assert.equal(await p.getAttribute('#sw-quiet','aria-checked'),'true');
  assert.equal(await p.getAttribute('#sw-compact','aria-checked'),'true');
  assert.ok(!(await state(p)).hits.some(h=>h.path==='/api/settings'));
  await p.click('#btn-apply-tg-settings');
  await p.waitForFunction(()=>window.host.hits.some(h=>h.path==='/api/settings'));
  assert.deepEqual((await state(p)).hits.find(h=>h.path==='/api/settings').body.patch,before.settings);
});
scenario('Clipboard denial, manual paste, rejection and legacy settings',{},async p=>{
  await p.click('#nav-settings');await p.click('#btn-copy-json');
  const settings=JSON.parse((await state(p)).copy).settings;
  await p.evaluate(()=>window.host.deniedClipboard=true);
  await p.click('#btn-import-json');await p.fill('#transfer-text',JSON.stringify({...settings,unexpected:true,quiet_mode:true}));
  await p.click('#apply-import');assert.equal(await p.getAttribute('#sw-quiet','aria-checked'),'false');
  await p.fill('#transfer-text',JSON.stringify({...settings,quiet_mode:true}));await p.click('#apply-import');
  assert.equal(await p.getAttribute('#sw-quiet','aria-checked'),'true');
  await p.click('#btn-apply-tg-settings');assert.equal((await state(p)).sends[0].action,'apply_settings');
});
scenario('Reset slider by double-click and accessible button; out-of-range data blocked',{},async p=>{
  await p.click('#nav-settings');await click(p,'summary');
  await p.dblclick('#rng-away');assert.equal(await p.inputValue('#num-away'),'10');
  await p.click('[data-reset-number=prune]');assert.equal(await p.inputValue('#num-prune'),'16');
  await p.fill('#num-away','125');await p.click('#btn-apply-tg-settings');
  assert.equal((await state(p)).sends.length,0);
});
scenario('Snapshot query takes precedence and removes sensitive address fields',{query:'?d='+packed(fixture)+'&t=sample#tgWebAppData=sample&j=invalid'},async p=>{
  assert.equal(p.url(),'https://panel.test/agy-panel/');
  assert.equal(await p.locator('#home-recent-box .chat-row').count(),6);assert.deepEqual((await state(p)).hits,[]);
});
scenario('Uncompressed fragment and conversation deep link',{query:'?conv=web#j='+Buffer.from(JSON.stringify(fixture)).toString('base64url')},async p=>{
  assert.equal(await p.textContent('#chat-header-title'),'Новая главная страница');
  assert.ok(await visible(p,'#thread-view'));
});
scenario('Malformed snapshot cannot reuse an earlier conversation',{query:'?d=broken'},async p=>{
  assert.match(await p.textContent('#connection-note'),/повреждён/);
  assert.equal(await p.locator('.chat-row[data-open-conv]').count(),0);
});
scenario('No host or storage required for a readable fallback',{telegram:false,noStorage:true,query:'?entry=plain'},async p=>{
  assert.match(await p.textContent('#home-recent-box'),/Telegram/);await p.click('#nav-settings');await geometry(p);
});
scenario('Swipe drawer, excluded inputs, drag dismissal, tabs and pull refresh',{live:true,reducedMotion:'no-preference'},async p=>{
  await swipe(p,'#chat-input',42,710,105,4);assert.ok(!await visible(p,'#drawer-dialog'));
  await swipe(p,'#chat-canvas',40,200,120,7,true);assert.ok(!await visible(p,'#drawer-dialog'));
  await swipe(p,'#chat-canvas',42,180,118,5);assert.ok(await visible(p,'#drawer-dialog'));
  await swipe(p,'#tasks-list',235,400,-140,1);assert.ok(!await visible(p,'#drawer-dialog'));
  await p.click('#nav-projects');await swipe(p,'#sheet-projects .sheet-body',260,420,-140,2);
  assert.ok(await visible(p,'#sheet-work'));
  await swipe(p,'#sheet-work .sheet-drag-zone',160,120,3,111);
  assert.ok(!await visible(p,'#sheet-work'));
  const n=(await state(p)).hits.length;
  await swipe(p,'#chat-canvas',130,120,3,115);
  await p.waitForFunction(n=>window.host.hits.length>n,n);
  assert.ok((await state(p)).haptics.length>0);
});
scenario('Disconnected send retains draft and reconnect reloads data',{live:true},async p=>{
  await p.fill('#chat-input','Не потерять');
  await p.context().setOffline(true);await p.waitForSelector('#connection-note:not(.hidden)');
  assert.ok(await p.isDisabled('#btn-send'));
  await p.context().setOffline(false);await p.waitForSelector('#connection-note.hidden',{state:'attached'});
  assert.equal(await p.inputValue('#chat-input'),'Не потерять');
  assert.equal((await state(p)).actions.length,0);
});
scenario('Failed send does not leak upstream text or discard a draft',{live:true},async p=>{
  await p.evaluate(()=>window.host.status=503);await p.fill('#chat-input','Повторить');await p.click('#btn-send');
  await p.waitForSelector('#toast.show');
  assert.doesNotMatch(await p.textContent('#toast'),/sensitive/);
  assert.equal(await p.inputValue('#chat-input'),'Повторить');
  await p.click('#btn-refresh');await p.waitForSelector('#connection-note:not(.hidden)');
  await p.evaluate(()=>window.host.status=200);await p.click('#retry');
  await p.waitForSelector('#connection-note.hidden',{state:'attached'});assert.ok(!await visible(p,'#connection-note'));
});
scenario('Expired access clears rendered content and blocks dispatch',{live:true},async p=>{
  await p.evaluate(()=>window.host.status=403);await p.click('#btn-refresh');
  await p.waitForSelector('#connection-note:not(.hidden)');
  assert.match(await p.textContent('#connection-note'),/Доступ истёк/);
  assert.equal(await p.locator('[data-open-conv]').count(),0);
  await p.fill('#chat-input','Тест');assert.ok(await p.isDisabled('#btn-send'));
});
scenario('SSE handles split frames, banner, refresh and EOF recovery',{live:true},async p=>{
  await p.evaluate(()=>{
    const stream=window.host.events[0],encode=s=>new TextEncoder().encode(s);
    stream.enqueue(encode('data: {"type":"reply",'));
    stream.enqueue(encode('"conv_id":"web","title":"Чат","preview":"Привет"}\r\n\r\n'));
  });
  await p.waitForSelector('#live-banner.show');assert.equal(await p.textContent('#live-banner-sub'),'Привет');
  await p.evaluate(()=>window.host.events[0].close());
  await p.waitForFunction(()=>window.host.events.length>=2);
  assert.ok((await state(p)).hits.every(h=>h.redirect==='error'&&h.mode==='same-origin'&&h.auth));
});
scenario('Late conversation response cannot replace a different thread',{live:true},async p=>{
  await p.evaluate(()=>window.host.override=(path)=>path.endsWith('id=clip')?new Promise(r=>window.host.release=()=>r(Response.json({id:'clip',turns:[{text:'stale'}]}))):null);
  await chat(p,'clip');await p.click('#nav-chats');await p.click('#tasks-list [data-open-conv=web]');
  await p.evaluate(()=>window.host.release());await p.waitForFunction(()=>document.querySelector('#thread-messages').textContent.includes('Ответ web'));
  assert.doesNotMatch(await p.textContent('#thread-messages'),/stale/);
});
scenario('Serialized settings writes preserve the last edit',{live:true},async p=>{
  await p.evaluate(()=>{
    window.host.override=async(path,opt)=>{
      if(path!=='/api/settings')return;
      window.host.counter++;
      window.host.max=Math.max(window.host.max||0,window.host.counter);
      await new Promise(r=>setTimeout(r,90));
      window.host.counter--;
      return Response.json({settings:JSON.parse(opt.body).patch});
    };
  });
  await p.click('#nav-settings');
  await p.evaluate(()=>{const el=document.querySelector('#sw-quiet');el.click();el.click();el.click();});
  await p.waitForFunction(()=>window.host.hits.filter(h=>h.path==='/api/settings').length===3 && window.host.counter===0);
  assert.equal((await state(p)).max,1);
  assert.equal((await state(p)).hits.filter(h=>h.path==='/api/settings').at(-1).body.patch.quiet_mode,true);
});
scenario('Untrusted markup, invalid media and message counts cannot inject HTML',{live:true},async p=>{
  await p.evaluate(()=>{
    const text='<img src=x onerror="window.unsafe=1"> [x](javascript:alert(1)) **текст**';
    window.host.details.clip={id:'clip',total_turns:text,turns:[{role:'assistant',text,media:[{url:'https://example.test/a'},{url:'/api/media?id=q&other=y'}]}]};
  });
  await chat(p,'clip');
  await p.waitForSelector('#thread-messages strong');
  assert.equal(await p.locator('#thread-view img,#thread-view [onerror],#thread-view a[href^="javascript:"]').count(),0);
  assert.equal(await p.evaluate(()=>window.unsafe),undefined);
  assert.match(await p.textContent('#thread-messages'),/onerror/);
  assert.equal((await state(p)).hits.filter(h=>h.path.includes('media')).length,0);
});
scenario('Image-only turns, gallery navigation, color, zoom, keyboard and Escape',{live:true,width:360},async p=>{
  await p.evaluate(()=>window.host.details.clip={id:'clip',status:'done',turns:[{role:'assistant',media:[
    {url:'/api/media?id=first',caption:'Кадр 1'},{url:'/api/media?id=second',caption:'Кадр 2'}]}]});
  await chat(p,'clip');await p.waitForSelector('.media-thumb img[src^="blob:"]');
  await click(p,'.media-thumb');await p.waitForSelector('#lightbox-img[src^="blob:"]');
  await geometry(p);assert.equal(await p.locator('#lightbox-img').evaluate(el=>getComputedStyle(el).filter),'none');
  await p.click('#lightbox-img');assert.equal(await p.getAttribute('#lightbox-img','aria-pressed'),'true');
  await p.keyboard.press('ArrowRight');assert.match(await p.textContent('#lightbox-cap'),/2\/2/);
  await p.click('#media-prev');assert.match(await p.textContent('#lightbox-cap'),/1\/2/);
  await closed(p);assert.ok(!await visible(p,'#lightbox-dialog'));
});
scenario('Long response, code copy in reader, font persistence and reduced motion',{live:true,width:360},async p=>{
  await p.evaluate(()=>window.host.details.clip={id:'clip',turns:[{text:'Ответ '.repeat(72)+'\n\x60\x60\x60js\nconst a = 1;\n\x60\x60\x60\n| Имя | Данные |\n|---|---|\n| a | '+ 'x'.repeat(100)+' |'}]});
  await chat(p,'clip');await p.click('[data-open-reader]');
  await geometry(p);await p.click('#reader-font-inc');await p.click('#reader-body .code-copy-btn');
  assert.equal((await state(p)).copy,'const a = 1;');
  assert.equal(await p.locator('#reader-body .reader-content').evaluate(el=>getComputedStyle(el).fontSize),'17px');
  assert.equal(await p.locator('#sheet-reader .sheet').evaluate(el=>getComputedStyle(el).animationName),'none');
});
scenario('An in-flight poll cannot undo a confirmed settings write',{live:true},async p=>{
  await p.evaluate(()=>{
    const host=window.host;
    host.override=(path,opt)=>{
      if(path==='/api/settings')return new Promise(resolve=>{
        host.finishSave=()=>resolve(Response.json({settings:JSON.parse(opt.body).patch}));
      });
      if(path==='/api/state')return new Promise(resolve=>{
        host.finishRead=()=>resolve(Response.json({...host.data,version:'stale-poll'}));
      });
    };
  });
  await p.click('#nav-settings');
  await p.evaluate(()=>document.querySelector('#sw-quiet').click());
  await p.waitForFunction(()=>window.host.finishSave!==undefined);
  await p.evaluate(()=>document.querySelector('#btn-refresh').click());
  await p.waitForFunction(()=>window.host.finishRead!==undefined);
  await p.evaluate(()=>window.host.finishSave());
  await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Сохранено'));
  await p.evaluate(()=>window.host.finishRead());
  await p.waitForFunction(()=>document.querySelector('#ver-footer').textContent.includes('stale-poll'));
  assert.equal(await p.getAttribute('#sw-quiet','aria-checked'),'true');
});
scenario('Conversation details with a conflicting identifier stay out of the thread',{live:true},async p=>{
  await p.evaluate(()=>window.host.details.clip={id:'web',turns:[{text:'wrong conversation'}]});
  await chat(p,'clip');
  await p.waitForSelector('#toast.show');
  assert.match(await p.textContent('#toast'),/другого чата/);
  assert.doesNotMatch(await p.textContent('#thread-messages'),/wrong conversation/);
});
scenario('Nested inline code inside markdown link unrolls cleanly without raw stash tokens',{live:true},async p=>{
  await p.evaluate(()=>window.host.details.clip={id:'clip',turns:[{text:'Смотри [`api_docs`](https://example.org/docs) и `plain`'}]});
  await chat(p,'clip');
  await p.waitForSelector('#thread-messages a[data-ext-link="https://example.org/docs"] code.inline-code');
  const txt=await p.textContent('#thread-messages');
  assert.match(txt,/api_docs/);
  assert.doesNotMatch(txt,/ST\d/);
});
scenario('Rich Markdown renders alerts, checklists, nested lists, fences, snake_case, and full history loader',{live:true,width:390},async p=>{
  await p.evaluate(()=>{
    const md=[
      '### Итоги релиза',
      '',
      '> [!IMPORTANT]',
      '> Проверь `read_file` и `snake_case_name`, а также ***жирный курсив*** и _курсив_.',
      '',
      '- [x] Готовый пункт',
      '- [ ] Следующий шаг',
      '  - Вложенный подпункт',
      '',
      '~~~~python',
      'print("ok")',
      '~~~~',
      '',
      'Параметр | Значение',
      '---|---',
      'Статус | Готово'
    ].join('\n');
    window.host.details.clip={id:'clip',total_turns:5,turns:[
      {role:'user',text:'',attachments:[{kind:'image',name:'frame.png'}]},
      {role:'assistant',text:md}
    ]};
    window.host.details['clip:all']={id:'clip',total_turns:5,turns:[
      {role:'user',text:'Самый первый запрос'},
      {role:'assistant',text:'Первый ответ'},
      {role:'user',text:'',attachments:[{kind:'image',name:'frame.png'}]},
      {role:'assistant',text:md}
    ]};
  });
  await chat(p,'clip');
  await p.waitForSelector('#thread-messages .md-callout');
  assert.equal(await p.locator('#thread-messages .task-item.done').count(),1);
  assert.equal(await p.locator('#thread-messages .task-item').count(),2);
  assert.equal(await p.locator('#thread-messages ul ul').count(),1);
  assert.equal(await p.locator('#thread-messages .user-attach-chip').count(),1);
  assert.equal(await p.locator('#thread-messages .code-card').count(),1);
  assert.equal(await p.locator('#thread-messages table.md-table').count(),1);
  assert.match(await p.textContent('#thread-messages'),/snake_case_name/);
  assert.equal(await p.locator('#thread-messages em', {hasText:'case'}).count(),0);
  await geometry(p);
  await p.click('#btn-load-older');
  await p.waitForFunction(()=>document.querySelector('#thread-messages').textContent.includes('Самый первый запрос'));
});
scenario('File input upload and clipboard image paste attach, render chips, and dispatch cleanly',{live:true,width:390},async p=>{
  await p.setInputFiles('#file-input',{name:'бюджет.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 test')});
  await p.waitForSelector('#attach-strip .attach-chip:not(.uploading)');
  assert.equal((await state(p)).uploads.length,1);
  assert.equal((await state(p)).uploads[0].name,'бюджет.pdf');
  assert.equal(await p.isDisabled('#btn-send'),false);
  await geometry(p);
  await p.evaluate(()=>{
    const dt=new DataTransfer();
    const bytes=new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,13]);
    dt.items.add(new File([bytes],'paste.png',{type:'image/png'}));
    const ev=new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true});
    document.getElementById('chat-input').dispatchEvent(ev);
  });
  await p.waitForFunction(()=>document.querySelectorAll('#attach-strip .attach-chip:not(.uploading)').length===2);
  assert.equal((await state(p)).uploads.length,2);
  await p.locator('#attach-strip .attach-remove').first().click();
  assert.equal(await p.locator('#attach-strip .attach-chip').count(),1);
  await p.click('#btn-send');
  await p.waitForSelector('#attach-strip.hidden',{state:'attached'});
  assert.deepEqual((await state(p)).actions[0],{action:'triage',prompt:'',attachments:['up2']});
});
scenario('Static Pages shell connects live over CORS when given allowlisted ?api= tunnel',{live:false,initData:'signed-init-data',query:'?api='+encodeURIComponent('https://demo-1.free.pinggy.net')},async p=>{
  assert.equal(p.url(),'https://panel.test/agy-panel/');
  const hits=(await state(p)).hits;
  assert.ok(hits.some(h=>h.url==='https://demo-1.free.pinggy.net/api/state'&&h.mode==='cors'&&h.auth&&h.noScreen==='true'));
  await p.setInputFiles('#file-input',{name:'phone.png',mimeType:'image/png',buffer:Buffer.from([137,80,78,71])});
  await p.waitForSelector('#attach-strip .attach-chip:not(.uploading)');
  assert.equal((await state(p)).uploads[0].name,'phone.png');
});
scenario('Opening a long chat lands at the start of the latest reply and resists a racing background poll',{live:true,width:390,height:640},async p=>{
  await p.evaluate(()=>{
    const oldTurns=[];
    for(let i=1;i<=24;i++){
      oldTurns.push({role:'user',text:'Старый вопрос '+i});
      oldTurns.push({role:'assistant',text:'Старый ответ '+i+' — '.repeat(14)});
    }
    const longReply='### Начало последнего ответа\n\n'+Array.from({length:48},(_,i)=>'- Строка ответа #'+(i+1)+' с подробным описанием проверки.').join('\n');
    oldTurns.push({role:'user',text:'Финальный вопрос'});
    oldTurns.push({role:'assistant',text:longReply});
    window.host.details.clip={id:'clip',total_turns:oldTurns.length,last_reply_step:120,turns:oldTurns};
    const shortTurns=[...oldTurns.slice(0,40),{role:'user',text:'Короткий вопрос'},{role:'assistant',text:'Короткий финальный ответ.'}];
    window.host.details.web={id:'web',total_turns:shortTurns.length,last_reply_step:90,turns:shortTurns};

    let convCalls=0;
    window.host.override=(path)=>{
      if(path.startsWith('/api/conversation?id=clip')){
        convCalls++;
        if(convCalls===1){
          return new Promise(r=>setTimeout(()=>r(Response.json(window.host.details.clip)),220));
        }
        return new Promise(r=>setTimeout(()=>r(Response.json(window.host.details.clip)),80));
      }
      return null;
    };
  });
  await p.click('#home-recent-box [data-open-conv=clip]');
  // Fire a competing background refresh right after opening (reproduces the ~1s jump-to-old-message race!)
  await p.evaluate(()=>document.getElementById('btn-refresh').click());
  await p.waitForFunction(()=>document.querySelectorAll('#thread-messages .msg-row').length>=50);
  await p.waitForTimeout(260);
  const pos=await p.evaluate(()=>{
    const canvas=document.getElementById('chat-canvas');
    const rows=document.querySelectorAll('#thread-messages .msg-row');
    const last=rows[rows.length-1];
    const cRect=canvas.getBoundingClientRect();
    const lRect=last.getBoundingClientRect();
    return {
      scrollTop:canvas.scrollTop,
      scrollHeight:canvas.scrollHeight,
      clientHeight:canvas.clientHeight,
      deltaTop:lRect.top-cRect.top,
      lastHeight:lRect.height
    };
  });
  assert.ok(pos.scrollTop>400,'should NOT stay at turn #1 (scrollTop='+pos.scrollTop+')');
  assert.ok(pos.lastHeight>pos.clientHeight,'test fixture last reply must exceed viewport height');
  assert.ok(pos.deltaTop>=-4 && pos.deltaTop<=32,'viewport must start at the top of the latest assistant reply (deltaTop='+pos.deltaTop+')');

  // Another background refresh 1s later must keep the exact reading position
  await p.evaluate(()=>document.getElementById('btn-refresh').click());
  await p.waitForTimeout(200);
  const afterRefreshTop=await p.evaluate(()=>document.getElementById('chat-canvas').scrollTop);
  assert.ok(Math.abs(afterRefreshTop-pos.scrollTop)<=4,'background poll must not jump scroll position');

  // Short final reply in another chat scrolls cleanly to the bottom showing the entire reply
  await p.click('#nav-chats');
  await p.click('#tasks-list [data-open-conv=web]');
  await p.waitForFunction(()=>document.querySelector('#thread-messages').textContent.includes('Короткий финальный ответ'));
  await p.waitForTimeout(200);
  const shortPos=await p.evaluate(()=>{
    const canvas=document.getElementById('chat-canvas');
    const dist=canvas.scrollHeight-canvas.scrollTop-canvas.clientHeight;
    return {scrollTop:canvas.scrollTop,dist};
  });
  assert.ok(shortPos.scrollTop>400,'short final reply chat must scroll down to latest turn');
  assert.ok(shortPos.dist<=4,'short final reply must align flush to bottom (dist='+shortPos.dist+')');
});

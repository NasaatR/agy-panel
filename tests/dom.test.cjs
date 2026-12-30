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
scenario('Expired access clears rendered content, drafts, search, selected project, timers and disables input',{live:true},async p=>{
  await p.fill('#chat-input','Секретный черновик 1');
  await p.click('#nav-projects');
  await p.fill('#project-search','видео');
  await p.click('#projects-close');
  await p.click('#nav-chats');
  await p.fill('#search-input','секретный запрос');
  await p.click('[data-sb-proj=video]');
  assert.match(await p.textContent('#sidebar-new-in-proj'),/Видео/);
  await p.click('#sidebar-close');
  await chat(p,'clip');
  await p.fill('#chat-input','Секретный черновик 2');
  await p.evaluate(()=>window.host.status=403);await p.click('#btn-refresh');
  await p.waitForSelector('#connection-note:not(.hidden)');
  assert.match(await p.textContent('#connection-note'),/Доступ истёк/);
  assert.equal(await p.locator('[data-open-conv]').count(),0);
  assert.equal(await p.inputValue('#chat-input'),'');
  assert.ok(await p.isDisabled('#chat-input'));
  assert.ok(await p.isDisabled('#btn-send'));
  assert.ok(!await visible(p,'#retry'));
  assert.ok(await visible(p,'#btn-reopen-panel'));
  // Reopening sidebar / projects after 401/403 must reveal zero stale search, project label or filter counts
  await p.click('#nav-chats');
  assert.equal(await p.inputValue('#search-input'),'');
  assert.ok(!await visible(p,'#sidebar-new-in-proj'));
  assert.doesNotMatch(await p.textContent('#sidebar-new-in-proj'),/Видео/);
  assert.equal(await p.locator('[data-sb-filter] .pill-cnt').count(),0);
  await closed(p);
  await p.click('#nav-projects');
  assert.equal(await p.inputValue('#project-search'),'');
  await closed(p);
  await p.click('#btn-reopen-panel');
  assert.ok((await state(p)).calls.includes('close'));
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
  assert.equal(await p.locator('#thread-messages .prose-assistant').count(),0);
  assert.equal(await p.locator('#thread-messages [data-copy-msg]').count(),0);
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

test('Real browser CSP allows *.free.pinggy.link and all allowlisted hosts while blocking evil.example.com',{timeout:18000},async()=>{
  const allowedHost='https://a.b.free.'+'pinggy.link';
  const cfHost='https://demo.trycloud'+'flare.com';
  const netHost='https://demo.free.'+'pinggy.net';
  const freeHost='https://x.run.pinggy-'+'free.link';
  const evilHost='https://evil.example.com';
  const seenRoutes=[];
  const {page,errors}=await pageFor(browser,{
    live:false,realFetch:true,initData:'signed-init-data',
    query:'?api='+encodeURIComponent(allowedHost),
    beforeGoto:async p=>{
      for(const origin of [allowedHost,cfHost,netHost,freeHost,evilHost]){
        await p.route(origin+'/**',r=>{
          seenRoutes.push(r.request().url());
          const cors={'Access-Control-Allow-Origin':'https://panel.test','Access-Control-Allow-Headers':'*'};
          if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:cors});
          if(r.request().url().includes('/api/events')){
            return r.fulfill({status:200,headers:{...cors,'Content-Type':'text/event-stream'},body:': connected\n\n'});
          }
          return r.fulfill({status:200,headers:{...cors,'Content-Type':'application/json'},body:JSON.stringify(fixture)});
        });
      }
    }
  });
  try{
    await page.waitForSelector('#home-recent-box .chat-row');
    assert.ok(seenRoutes.some(u=>u.startsWith(allowedHost+'/api/state')),'CSP must allow real fetch to '+allowedHost);
    for(const origin of [cfHost,netHost,freeHost]){
      const ok=await page.evaluate(async url=>(await fetch(url,{mode:'cors'})).ok,origin+'/api/state');
      assert.equal(ok,true,'CSP must allow '+origin);
    }
    const blocked=await page.evaluate(async url=>{
      try{await fetch(url,{mode:'cors'});return false;}catch{return true;}
    },evilHost+'/api/state');
    assert.equal(blocked,true,'CSP must block evil.example.com');
    assert.ok(!seenRoutes.some(u=>u.startsWith(evilHost)),'evil.example.com request must never leave browser');
  }finally{
    await page.close();
    const unexpected=errors.filter(e=>!/Content Security Policy|evil\.example\.com|Failed to fetch/i.test(e));
    assert.deepEqual(unexpected,[],'unexpected errors: '+unexpected.join('; '));
  }
});

scenario('SSE api_origin rotation swaps origin cleanly, ignores duplicate/invalid, and surfaces Reopen after >=3 failures',{
  live:false,width:360,height:720,initData:'signed-init-data',
  query:'?api='+encodeURIComponent('https://old-1.free.'+'pinggy.link')
},async p=>{
  const oldOrigin='https://old-1.free.'+'pinggy.link';
  const newOrigin='https://new-2.free.'+'pinggy.link';
  await p.waitForFunction(()=>window.host.events.length>=1);
  const hitsBefore=(await state(p)).hits.length;
  // Duplicate connect-replay and disallowed origin are both no-ops
  await p.evaluate(([oldO])=>{
    const enc=s=>new TextEncoder().encode(s);
    window.host.events[0].enqueue(enc('data: {"type":"api_origin","url":"'+oldO+'"}\n\n'));
    window.host.events[0].enqueue(enc('data: {"type":"api_origin","url":"https://evil.example.com"}\n\n'));
  },[oldOrigin]);
  await p.waitForTimeout(120);
  assert.equal((await state(p)).events.length,1,'duplicate/invalid api_origin must not reconnect SSE');
  assert.equal((await state(p)).hits.length,hitsBefore,'duplicate api_origin must not trigger redundant state fetch');

  // Valid new origin swaps apiOrigin, aborts old SSE, reconnects & refreshes on new origin;
  // a late 401 from an in-flight request on the OLD origin must NOT invoke denyAccess()!
  await p.fill('#chat-input','Черновик пережить ротацию');
  await p.evaluate(([oldO])=>{
    window.host.override=(path,_opt,fullUrl)=>{
      if(fullUrl===oldO+'/api/state'){
        return new Promise(resolve=>{
          window.host.releaseOld401=()=>resolve(Response.json({error:'old origin retired'},{status:401}));
        });
      }
      return null;
    };
  },[oldOrigin]);
  await p.click('#btn-refresh');
  await p.waitForFunction(()=>typeof window.host.releaseOld401==='function');
  await p.evaluate(([newO])=>{
    window.host.events[0].enqueue(new TextEncoder().encode('data: {"type":"api_origin","url":"'+newO+'"}\n\n'));
  },[newOrigin]);
  await p.evaluate(()=>window.host.releaseOld401());
  await p.waitForFunction(o=>window.host.hits.some(h=>h.url===o+'/api/state')&&window.host.hits.some(h=>h.url===o+'/api/events'),newOrigin);
  assert.ok((await state(p)).eventAborts.includes(0),'old SSE stream must be aborted on rotation');
  assert.equal(await p.isDisabled('#chat-input'),false,'late 401 from old origin must NOT trigger denyAccess()');
  assert.equal(await p.inputValue('#chat-input'),'Черновик пережить ротацию');
  await p.evaluate(()=>{window.host.override=null;});

  // >=3 consecutive live failures surface 1-tap Reopen button calling tg.close()
  await p.evaluate(()=>window.host.status=503);
  for(let i=0;i<3;i++){
    await p.click('#btn-refresh');
    await p.waitForFunction(()=>!document.getElementById('btn-refresh').hasAttribute('aria-busy'));
  }
  await p.waitForSelector('#btn-reopen-panel:not([hidden])');
  assert.ok(await visible(p,'#retry'));
  await geometry(p);
  await p.click('#btn-reopen-panel');
  assert.ok((await state(p)).calls.includes('close'));
});

test('SSE 45s stale watchdog, 28s/3.5s adaptive poll, visibility suspend/resume and 20s backoff gate',{timeout:18000},async()=>{
  const {page,errors}=await pageFor(browser,{
    live:true,
    beforeGoto:async p=>{await p.clock.install();}
  });
  try{
    await page.waitForFunction(()=>window.host.events.length>=1);
    const stateHits=()=>page.evaluate(()=>window.host.hits.filter(h=>h.path==='/api/state').length);
    const before=await stateHits();
    // Healthy SSE: adaptive poll stays at 28s (0 polls at 10s, >=1 poll at 29s)
    await page.clock.runFor(10000);
    assert.equal(await stateHits(),before,'must NOT poll at 3.5s while SSE is connected');
    await page.clock.runFor(19000);
    assert.ok((await stateHits())>before,'adaptive 28s poll should fire around 28s');

    // Heartbeat chunk resets 45s watchdog; 25s idle triggers wake reconnect on online; 45s silence aborts zombie SSE
    await page.evaluate(()=>window.host.events[0].enqueue(new TextEncoder().encode(': ping\n\n')));
    await page.clock.runFor(26000);
    assert.equal(await page.evaluate(()=>window.host.events.length),1,'26s after ping must still be open before wake');
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.clock.runFor(100);
    assert.ok(await page.evaluate(()=>window.host.eventAborts.includes(0)),'online wake after >25s idle must abort stale SSE');
    await page.clock.runFor(2000);
    assert.ok(await page.evaluate(()=>window.host.events.length>=2),'wake abort must open replacement SSE');

    // 45s silence watchdog aborts zombie stream without external wake event
    const idx2=await page.evaluate(()=>window.host.events.length-1);
    await page.evaluate(i=>window.host.events[i].enqueue(new TextEncoder().encode(': connected\n\n')),idx2);
    await page.clock.runFor(46000);
    assert.ok(await page.evaluate(i=>window.host.eventAborts.includes(i),idx2),'45s stale watchdog must abort zombie stream');
    await page.clock.runFor(2000);
    assert.ok(await page.evaluate(i=>window.host.events.length>i+1,idx2),'stale abort must open replacement SSE');

    // Rapid EOF (<20s stream) escalates backoff (2400ms -> 3840ms) instead of resetting retryMs on : connected
    const idx3=await page.evaluate(()=>window.host.events.length-1);
    await page.evaluate(i=>{
      window.host.events[i].enqueue(new TextEncoder().encode(': connected\n\n'));
      window.host.events[i].close();
    },idx3);
    await page.clock.runFor(1800);
    assert.equal(await page.evaluate(()=>window.host.events.length),idx3+1,'rapid EOF #1 (<20s) must back off >=1.92s');
    await page.clock.runFor(800);
    const idx4=await page.evaluate(()=>window.host.events.length-1);
    assert.ok(idx4>idx3,'rapid EOF #1 reconnects by 2.6s');
    await page.evaluate(i=>{
      window.host.events[i].enqueue(new TextEncoder().encode(': connected\n\n'));
      window.host.events[i].close();
    },idx4);
    await page.clock.runFor(2900);
    assert.equal(await page.evaluate(()=>window.host.events.length),idx4+1,'rapid EOF #2 (<20s) must escalate backoff >=3.07s');
    await page.clock.runFor(1200);
    assert.ok(await page.evaluate(i=>window.host.events.length>i+1,idx4),'escalated backoff reconnects cleanly by 4.1s');

    // Fallback poll drops to 3.5s when SSE disconnects
    await page.evaluate(()=>{
      window.host.override=(path)=>path==='/api/events'?Promise.resolve(new Response('',{status:502})):null;
      window.host.events[window.host.events.length-1].close();
    });
    await page.clock.runFor(100);
    const fbBefore=await stateHits();
    await page.clock.runFor(4000);
    assert.ok((await stateHits())>fbBefore,'fallback poll must fire at 3.5s when SSE is down');

    // Restore SSE and verify visibilitychange hidden -> suspendLive() aborts SSE, visible resumes
    await page.evaluate(()=>{window.host.override=null;});
    await page.clock.runFor(15000);
    const evCount=await page.evaluate(()=>window.host.events.length);
    await page.evaluate(()=>{
      Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.runFor(100);
    assert.ok(await page.evaluate(n=>window.host.eventAborts.includes(n-1),evCount),'hidden tab must suspend & abort SSE');
    await page.evaluate(()=>{
      Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.runFor(200);
    assert.ok(await page.evaluate(n=>window.host.events.length>n,evCount),'visible tab must resume SSE');
  }finally{
    await page.close();
    assert.deepEqual(errors,[],'console and page errors: '+errors.join('; '));
  }
});

scenario('live_activity mutation preserves table DOM nodes and manual refresh still fetches detail',{live:true},async p=>{
  await p.evaluate(()=>{
    window.host.data={...window.host.data,rev:10};
    window.host.details.clip={
      id:'clip',status:'running',live_activity:'Читает src/app.js…',
      turns:[{role:'assistant',text:'| Col | Val |\n|---|---|\n| K | V |'}]
    };
    window.host.details.motion={
      id:'motion',status:'done',rev:10,
      turns:[{role:'assistant',text:'Финальный ответ motion.'}]
    };
  });
  await chat(p,'clip');
  await p.waitForSelector('#thread-messages td');
  await p.waitForSelector('#live-typing-row:not(.hidden)');
  assert.equal(await p.textContent('#live-typing-text'),'Читает src/app.js…');
  await p.evaluate(()=>{window.__savedTd=document.querySelector('#thread-messages td');});
  for(const act of ['Запускает тесты…','Проверяет сборку…','Пишет отчёт…']){
    await p.evaluate(a=>{window.host.details.clip={...window.host.details.clip,live_activity:a};},act);
    await p.click('#btn-refresh');
    await p.waitForFunction(a=>document.getElementById('live-typing-text').textContent===a,act);
  }
  assert.equal(await p.evaluate(()=>window.__savedTd && window.__savedTd.isConnected),true,'table <td> must stay connected across live_activity ticks');

  await p.click('#nav-chats');
  await p.click('#tasks-list [data-open-conv=motion]');
  await p.waitForFunction(()=>document.getElementById('thread-messages').textContent.includes('Финальный ответ motion.'));
  const convHits=()=>p.evaluate(()=>window.host.hits.filter(h=>h.path.startsWith('/api/conversation?id=motion')).length);
  const c0=await convHits();
  await p.click('#btn-refresh');
  await p.waitForFunction(()=>!document.getElementById('btn-refresh').hasAttribute('aria-busy'));
  assert.equal(await convHits(),c0+1,'manual refresh must always fetch /api/conversation');
});

test('Safe rev-gated /api/conversation skip skips only idle/done <15s and never skips running/waiting',{timeout:18000},async()=>{
  const {page,errors}=await pageFor(browser,{
    live:true,
    data:{...fixture,rev:7},
    beforeGoto:async p=>{await p.clock.install();}
  });
  try{
    await page.evaluate(()=>{
      window.host.details.motion={id:'motion',status:'done',rev:7,turns:[{role:'assistant',text:'Готово'}]};
      window.host.details.web={id:'web',status:'waiting',rev:7,turns:[{role:'assistant',text:'Жду'}]};
      // Force fallback 3.5s poll by closing SSE
      window.host.override=(path)=>path==='/api/events'?Promise.resolve(new Response('',{status:502})):null;
      window.host.events[0]?.close();
    });
    await page.click('#home-recent-box [data-open-conv=motion]');
    await page.waitForFunction(()=>document.getElementById('thread-messages').textContent.includes('Готово'));
    const hits=id=>page.evaluate(cid=>window.host.hits.filter(h=>h.path.startsWith('/api/conversation?id='+cid)).length,id);
    const stateCount=()=>page.evaluate(()=>window.host.hits.filter(h=>h.path==='/api/state').length);
    const m0=await hits('motion');
    const s0=await stateCount();
    // Poll at 4.5s with unchanged rev=7 and status=done (<15s) -> skips /api/conversation
    await page.clock.runFor(4500);
    assert.ok((await stateCount())>s0,'/api/state poll should have run');
    assert.equal(await hits('motion'),m0,'unchanged rev on done chat <15s must skip /api/conversation');
    // Bumping rev to 8 within <15s MUST fetch /api/conversation immediately
    await page.evaluate(()=>{
      window.host.data={...window.host.data,rev:8};
      window.host.details.motion={...window.host.details.motion,rev:8};
    });
    await page.clock.runFor(4000);
    const m1=await hits('motion');
    assert.ok(m1>m0,'rev bump must fetch /api/conversation');
    // After >15s elapsed with unchanged rev=8, /api/conversation fetches again
    await page.clock.runFor(16500);
    assert.ok((await hits('motion'))>m1,'stale >15s must re-fetch /api/conversation');
    // Open waiting chat 'web' with unchanged rev=8 -> ALWAYS fetches /api/conversation
    await page.evaluate(()=>{window.host.details.web={...window.host.details.web,rev:8};});
    await page.click('#nav-chats');
    await page.click('#tasks-list [data-open-conv=web]');
    await page.waitForFunction(()=>document.getElementById('thread-messages').textContent.includes('Жду'));
    const w0=await hits('web');
    await page.clock.runFor(4500);
    assert.ok((await hits('web'))>w0,'waiting chat must never skip /api/conversation');
  }finally{
    await page.close();
    assert.deepEqual(errors,[],'console and page errors: '+errors.join('; '));
  }
});

scenario('Per-chat attachment isolation prevents sync and delayed cross-chat leakage',{live:true},async p=>{
  await chat(p,'clip');
  await p.setInputFiles('#file-input',{name:'A.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 A')});
  await p.waitForSelector('#attach-strip .attach-chip:not(.uploading)');
  await p.click('#nav-chats');await p.click('#tasks-list [data-open-conv=web]');
  assert.equal(await p.locator('#attach-strip .attach-chip').count(),0,'web must not inherit clip attachments');
  await p.fill('#chat-input','B');await p.click('#btn-send');
  await p.waitForFunction(()=>window.host.actions.length===1);
  assert.deepEqual((await state(p)).actions[0],{action:'followup',conv_id:'web',prompt:'B'});

  // Return to clip: A.pdf is still attached and sends ONLY from clip
  await p.click('#nav-chats');await p.click('#tasks-list [data-open-conv=clip]');
  assert.equal(await p.locator('#attach-strip .attach-chip').count(),1);
  await p.click('#btn-send');
  await p.waitForFunction(()=>window.host.actions.length===2);
  assert.deepEqual((await state(p)).actions[1],{action:'followup',conv_id:'clip',prompt:'',attachments:['up1']});

  // Delayed upload started in clip must attach ONLY to clip even if user switches to web before completion
  await p.evaluate(()=>{
    window.host.override=(path)=>{
      if(path==='/api/upload')return new Promise(r=>{
        window.host.finishUpload=()=>r(Response.json({ok:true,id:'up_late',name:'late.pdf',size:12,kind:'file'}));
      });
      return null;
    };
  });
  await p.setInputFiles('#file-input',{name:'late.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 late')});
  await p.waitForFunction(()=>typeof window.host.finishUpload==='function');
  await p.click('#nav-chats');await p.click('#tasks-list [data-open-conv=web]');
  await p.evaluate(()=>window.host.finishUpload());
  await p.waitForTimeout(80);
  assert.equal(await p.locator('#attach-strip .attach-chip').count(),0,'late clip upload must not leak into web');
  await p.fill('#chat-input','Web only');await p.click('#btn-send');
  await p.waitForFunction(()=>window.host.actions.length===3);
  assert.deepEqual((await state(p)).actions[2],{action:'followup',conv_id:'web',prompt:'Web only'});
  await p.click('#nav-chats');await p.click('#tasks-list [data-open-conv=clip]');
  assert.equal(await p.locator('#attach-strip .attach-chip:not(.uploading)').count(),1,'late upload must be ready back in clip');
});

scenario('Markdown scanner preserves pipes in backticks/escaped pipes and metadata-bearing fences',{live:true},async p=>{
  await p.evaluate(()=>{
    const md=[
      '| Field | Type | Note |',
      '|---|---|---|',
      '| id | `string | null` | END |',
      '| gfm | `int \\| str` | OK |',
      '| raw | a \\| b | tail |',
      '',
      '```python title="x.py"',
      'print(1)',
      '```',
      '',
      '```' + 'x'.repeat(40),
      'long_badge()',
      '```',
      '',
      'AFTER'
    ].join('\n');
    window.host.details.clip={id:'clip',turns:[{role:'assistant',text:md}]};
  });
  await chat(p,'clip');
  await p.waitForSelector('#thread-messages table.md-table');
  const rows=await p.evaluate(()=>Array.from(document.querySelectorAll('#thread-messages tbody tr')).map(tr=>Array.from(tr.querySelectorAll('td')).map(td=>td.textContent)));
  assert.deepEqual(rows,[['id','string | null','END'],['gfm','int | str','OK'],['raw','a | b','tail']]);
  assert.equal(await p.locator('#thread-messages tbody code.inline-code',{hasText:'string | null'}).count(),1);
  assert.equal(await p.locator('#thread-messages .code-card-head span').first().textContent(),'PYTHON');
  assert.equal((await p.locator('#thread-messages .code-card-head span').nth(1).textContent()).length,24,'fence badge must be capped at 24 chars');
  assert.equal(await p.locator('#thread-messages .code-card pre').first().textContent(),'print(1)');
  assert.equal(await p.locator('#thread-messages .prose-assistant > p',{hasText:'AFTER'}).count(),1);
});

scenario('Monochrome #pending-question-card renders when non-empty and hides when null',{live:true,width:360},async p=>{
  await p.evaluate(()=>{
    window.host.details.clip={
      id:'clip',status:'waiting',pending_ui_question:'Выбери вариант: **A** или **B**?',
      turns:[{role:'assistant',text:'Готов продолжить.'}]
    };
  });
  await chat(p,'clip');
  await p.waitForSelector('#pending-question-card');
  assert.match(await p.textContent('#pending-question-card'),/Выбери вариант: A или B\?/);
  const aboveActions=await p.evaluate(()=>{
    const card=document.getElementById('pending-question-card');
    const acts=document.querySelector('#thread-messages .msg-actions');
    return Boolean(card && acts && (card.compareDocumentPosition(acts) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  assert.equal(aboveActions,true,'#pending-question-card must appear above .msg-actions');
  await geometry(p);

  await p.evaluate(()=>{window.host.details.clip={...window.host.details.clip,status:'done',pending_ui_question:null};});
  await p.click('#btn-refresh');
  await p.waitForFunction(()=>!document.getElementById('pending-question-card'));
});

scenario('Proxy HTML/text 403 preserves draft and keeps Retry enabled, while 401 always denies',{live:true},async p=>{
  await p.fill('#chat-input','Черновик пережить 403');
  await p.evaluate(()=>{
    window.host.override=(path)=>{
      if(path==='/api/state'||path==='/api/events')return Promise.resolve(new Response('<html>403 Edge</html>',{status:403,headers:{'Content-Type':'text/html; charset=utf-8'}}));
      return null;
    };
  });
  await p.click('#btn-refresh');
  await p.waitForSelector('#connection-note:not(.hidden)');
  assert.match(await p.textContent('#connection-note'),/Мост недоступен/);
  assert.ok(await visible(p,'#retry'),'proxy HTML 403 must keep #retry enabled');
  assert.equal(await p.inputValue('#chat-input'),'Черновик пережить 403');
  assert.equal(await p.isDisabled('#chat-input'),false);

  // Also test text/plain 403 stays transient
  await p.evaluate(()=>{
    window.host.override=(path)=>path==='/api/state'?Promise.resolve(new Response('Forbidden',{status:403,headers:{'Content-Type':'text/plain'}})):null;
  });
  await p.click('#retry');
  await p.waitForFunction(()=>!document.getElementById('btn-refresh').hasAttribute('aria-busy'));
  assert.equal(await p.inputValue('#chat-input'),'Черновик пережить 403');
  assert.ok(await visible(p,'#retry'));

  // HTTP 401 even with text/html ALWAYS calls denyAccess()
  await p.evaluate(()=>{
    window.host.override=(path)=>path==='/api/state'?Promise.resolve(new Response('<html>Unauthorized</html>',{status:401,headers:{'Content-Type':'text/html'}})):null;
  });
  await p.click('#retry');
  await p.waitForFunction(()=>document.getElementById('chat-input').disabled===true);
  assert.equal(await p.inputValue('#chat-input'),'');
  assert.match(await p.textContent('#connection-note'),/Доступ истёк/);
});

scenario('Upload abort-on-remove, non-auth error Retry chip, and 45s timeout never lock composer',{live:true,width:390},async p=>{
  // 1. Stall upload -> click X -> signal aborted & composer unlocked
  await p.evaluate(()=>{
    window.host.uploadAborted=false;
    window.host.override=(path,opt)=>{
      if(path==='/api/upload')return new Promise((_,rej)=>{
        opt.signal.addEventListener('abort',()=>{window.host.uploadAborted=true;rej(new DOMException('Aborted','AbortError'));},{once:true});
      });
      return null;
    };
  });
  await p.fill('#chat-input','Текст задачи');
  await p.setInputFiles('#file-input',{name:'hang.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 hang')});
  await p.waitForSelector('#attach-strip .attach-chip.uploading');
  assert.equal(await p.isDisabled('#btn-send'),true);
  await p.click('#attach-strip .attach-remove');
  assert.equal(await p.evaluate(()=>window.host.uploadAborted),true,'removing uploading chip must abort fetch');
  assert.equal(await p.isDisabled('#btn-send'),false);

  // 2. Non-auth HTTP 500 keeps error chip with 1-tap Retry without locking #btn-send
  await p.evaluate(()=>{
    window.host.uploadTries=0;
    window.host.override=(path,opt)=>{
      if(path!=='/api/upload')return null;
      window.host.uploadTries++;
      if(window.host.uploadTries===1)return Promise.resolve(Response.json({ok:false,error:'fail'},{status:500}));
      const name=decodeURIComponent(opt.headers['X-Filename']||'');
      return Promise.resolve(Response.json({ok:true,id:'up_retried',name,size:opt.body.size,kind:'file'}));
    };
  });
  await p.setInputFiles('#file-input',{name:'retry.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 retry')});
  await p.waitForSelector('#attach-strip .attach-chip.error');
  assert.equal(await p.isDisabled('#btn-send'),false,'error chip must NOT lock #btn-send');
  await geometry(p);
  await p.click('#attach-strip [data-retry-attach]');
  await p.waitForSelector('#attach-strip .attach-chip:not(.uploading):not(.error)');
  assert.equal(await p.evaluate(()=>window.host.uploadTries),2);
});

test('Upload 45s timeout transitions chip to error with Retry and unlocks send',{timeout:18000},async()=>{
  const {page,errors}=await pageFor(browser,{
    live:true,
    beforeGoto:async p=>{await p.clock.install();}
  });
  try{
    await page.evaluate(()=>{
      window.host.timedOutAbort=false;
      window.host.override=(path,opt)=>{
        if(path==='/api/upload')return new Promise((_,rej)=>{
          opt.signal.addEventListener('abort',()=>{window.host.timedOutAbort=true;rej(new DOMException('Aborted','AbortError'));},{once:true});
        });
        return null;
      };
    });
    await page.fill('#chat-input','После таймаута');
    await page.setInputFiles('#file-input',{name:'slow.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 slow')});
    await page.waitForSelector('#attach-strip .attach-chip.uploading');
    await page.clock.runFor(45500);
    await page.waitForSelector('#attach-strip .attach-chip.error');
    assert.equal(await page.evaluate(()=>window.host.timedOutAbort),true);
    assert.match(await page.textContent('#attach-strip .attach-size'),/Таймаут/);
    assert.equal(await page.isDisabled('#btn-send'),false);
  }finally{
    await page.close();
    assert.deepEqual(errors,[],'console and page errors: '+errors.join('; '));
  }
});

scenario('Pro Max 430x932 -> 596px keyboard shrink activates data-kbd=1, hides bottom-nav, and collapses --safe-b',{width:430,height:932},async p=>{
  await p.evaluate(()=>{
    const tg=window.Telegram.WebApp;
    tg.safeAreaInset={top:47,bottom:34,left:0,right:0};
    window.host.fire('safeAreaChanged');
  });
  assert.equal(await p.getAttribute('html','data-kbd'),'0');
  assert.ok(await visible(p,'#bottom-nav'));
  await p.focus('#chat-input');
  await p.setViewportSize({width:430,height:596});
  await p.waitForSelector('html[data-kbd="1"]');
  assert.ok(!await visible(p,'#bottom-nav'),'Pro Max 596px keyboard must hide .bottom-nav via data-kbd=1');
  const safeB=await p.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--safe-b').trim());
  assert.equal(safeB,'0px');
  assert.ok(await p.locator('#btn-send').evaluate(e=>e.getBoundingClientRect().bottom<=596));
  await geometry(p);
  await p.setViewportSize({width:430,height:932});
  await p.waitForSelector('html[data-kbd="0"]');
  assert.ok(await visible(p,'#bottom-nav'));
});

scenario('Media cache enforces 40 MB LRU budget, deduplicates concurrent fetches, and trims SEEN_LIMIT=500',{live:true},async p=>{
  // Seed 550 seen keys and reload to verify SEEN_LIMIT = 500 trimming
  await p.evaluate(()=>{
    const big={};
    for(let i=0;i<550;i++)big['k'+i]='step:'+i;
    localStorage.setItem('agy_seen_steps_v4',JSON.stringify(big));
  });
  await p.reload();
  await p.waitForSelector('#home-recent-box .chat-row');
  await chat(p,'clip');
  const seenCount=await p.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('agy_seen_steps_v4')||'{}')).length);
  assert.ok(seenCount<=500,'seen map must be capped at SEEN_LIMIT=500 (got '+seenCount+')');

  // Media dedupe + 40 MB LRU eviction (5 x 10 MB blobs -> oldest evicted)
  await p.evaluate(()=>{
    window.host.revoked=[];
    const origRevoke=URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL=u=>{window.host.revoked.push(u);return origRevoke(u);};
    const bigBuf=new Uint8Array(10*1024*1024);
    window.host.override=(path)=>{
      if(path.startsWith('/api/media?id=big')){
        return new Promise(r=>setTimeout(()=>r(new Response(new Blob([bigBuf],{type:'image/png'}))),30));
      }
      return null;
    };
    window.host.details.web={id:'web',status:'done',turns:[{role:'assistant',media:[
      {url:'/api/media?id=big1',caption:'1'},
      {url:'/api/media?id=big1',caption:'1 dup'},
      {url:'/api/media?id=big2',caption:'2'},
      {url:'/api/media?id=big3',caption:'3'},
      {url:'/api/media?id=big4',caption:'4'},
      {url:'/api/media?id=big5',caption:'5'}
    ]}]};
  });
  await p.click('#nav-chats');
  await p.click('#tasks-list [data-open-conv=web]');
  await p.waitForFunction(()=>document.querySelectorAll('#thread-messages .media-thumb img[src^="blob:"]').length===6);
  const big1Hits=await p.evaluate(()=>window.host.hits.filter(h=>h.path==='/api/media?id=big1').length);
  assert.equal(big1Hits,1,'duplicate media URL must hit network only once');
  const revokedCount=await p.evaluate(()=>window.host.revoked.length);
  assert.ok(revokedCount>=1,'5 x 10 MB blobs must evict oldest under 40 MB budget (revoked='+revokedCount+')');
});

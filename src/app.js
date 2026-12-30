
  const el = id => document.getElementById(id);
  const field = id => /** @type {HTMLInputElement} */ (el(id));
  const dialog = id => /** @type {HTMLDialogElement} */ (el(id));
  const closest = (e,selector) => e.target instanceof Element ? /** @type {HTMLElement} */ (e.target.closest(selector)) : null;
  const elements = selector => /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll(selector));
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const inTelegram = Boolean(tg && ((tg.platform && tg.platform !== "unknown") || tg.initData));
  function tgCan(minVer){
    return Boolean(inTelegram && tg && typeof tg.isVersionAtLeast === "function" && tg.isVersionAtLeast(minVer));
  }
  const bootEl = document.getElementById("agy-boot");
  let boot = {};
  try { boot = bootEl ? JSON.parse(bootEl.textContent || "{}") : {}; } catch{}
  bootEl?.remove();
  const ac = new AbortController();
  const sig = { signal: ac.signal };

  function syncViewportHeight(){
    let h = window.innerHeight || 0;
    const tgHeight = inTelegram && (tg.viewportStableHeight || tg.viewportHeight);
    if (tgHeight > 180) h = Math.min(h || tgHeight, tgHeight);
    for (const edge of ["top","bottom","left","right"]) {
      const px = [tg?.safeAreaInset, tg?.contentSafeAreaInset].reduce((sum,item) => sum + Math.max(0,Number(item?.[edge])||0),0);
      document.documentElement.style.setProperty("--inset-"+edge,px+"px");
    }
    if (window.visualViewport && window.visualViewport.scale === 1 && window.visualViewport.height > 160) {
      h = Math.min(h || window.visualViewport.height, window.visualViewport.height);
    }
    document.documentElement.classList.toggle("short",h<520);
    if (h > 160) {
      document.documentElement.style.setProperty("--app-h", Math.round(h) + "px");
    }
    if (window.scrollY && (!window.visualViewport || visualViewport.scale===1)) window.scrollTo(0,0);
  }
  syncViewportHeight();
  window.addEventListener("resize", syncViewportHeight, sig);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewportHeight, sig);
    window.visualViewport.addEventListener("scroll", syncViewportHeight, sig);
  }
  if (inTelegram && tg && typeof tg.onEvent === "function") {
    for (const event of ["viewportChanged","safeAreaChanged","contentSafeAreaChanged","fullscreenChanged"]) {
      try {tg.onEvent(event,syncViewportHeight);} catch{}
      ac.signal.addEventListener("abort",()=>tg.offEvent?.(event,syncViewportHeight),{once:true});
    }
  }

  const THEME_KEY = "agy_theme_v2";
  const SEEN_KEY = "agy_seen_steps_v4";
  const SNAP_CACHE_KEY = "agy_last_snap_v4";
  try {sessionStorage.removeItem("agy_last_snap_v3"); localStorage.removeItem("agy_seen_steps_v3");} catch{}
  const LOCAL_KEY="agy_appearance_v4";
  const READER_SIZE_KEY = "agy_reader_size_v3";

  function loadSavedTheme(){
    try {
      const v = localStorage.getItem(THEME_KEY);
      return (v === "dark" || v === "light") ? v : "";
    } catch{ return ""; }
  }
  function loadSeenMap(){
    try { return Object.assign(Object.create(null), JSON.parse(localStorage.getItem(SEEN_KEY) || "{}")); } catch{ return {}; }
  }
  function saveSeenMap(m){ try { localStorage.setItem(SEEN_KEY, JSON.stringify(m)); } catch{} }
  function loadReaderSize(){
    try {
      const n = parseInt(localStorage.getItem(READER_SIZE_KEY) || "16", 10);
      return Number.isFinite(n) && n >= 13 && n <= 24 ? n : 16;
    } catch{ return 16; }
  }

  const sysDarkMq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const localDefaults = {theme:"system",compact:false,haptics:true,readerSize:16};
  let local = {...localDefaults, theme:(!inTelegram && loadSavedTheme()) || "system",readerSize:loadReaderSize()};
  try {
    const saved=localStorage.getItem(LOCAL_KEY);
    if (saved) local=Panel.appearance(JSON.parse(saved));
  } catch{}
  function currentTheme(){
    return Panel.theme(local.theme,inTelegram && tg.colorScheme,inTelegram && tg.themeParams?.bg_color,sysDarkMq?.matches ?? true);
  }
  const initialQuery = new URLSearchParams(location.search);
  const initialHash = new URLSearchParams(location.hash.slice(1));
  const initialConvParam = String(initialQuery.get("conv") || tg?.initDataUnsafe?.start_param || "").trim();
  const apiOrigin = Panel.apiOrigin(initialQuery.get("api") || initialHash.get("api") || "");
  const launch = [initialQuery,initialHash].flatMap(p=>["d","j"].map(mode=>({mode,value:p.get(mode)}))).filter(x=>x.value);
  const cleanAddress = Panel.cleanAddress(location.href);
  try { history.replaceState(null,"",cleanAddress); } catch{}
  for (const params of [initialQuery,initialHash]) params.forEach((v,k)=>{if(v)params.set(k,"");});
  let invalidSnapshot=false;
  let disconnected = false;
  let streamController = null;
  let detailEpoch=0;
  let toastTimer;
  let homeFilter="all";
  let homePosition=0;
  let importedDraft=false;

  const state = {
    mode: boot.localToken ? "live" : "snapshot",
    localToken: boot.localToken || "",
    initData: tg && tg.initData ? tg.initData : "",
    version: boot.version || "3.0.0",
    data: null,
    activeConvId: "",
    activeConvDetail: null,
    composeProject: "",
    sidebarFilter: "all",
    sidebarProject: "all",
    search: "",
    seen: loadSeenMap(),
    settingsDirty: false,
    theme: currentTheme(),
    recording: false,
    sseConnected: false,
    authDenied: false,
    pendingNewReplyInActive: false,
    runningSinceTs: 0,
    autoFollowTriageId: "",
    readerSize: local.readerSize,
    readerRawText: "",
    codeBlocks: [],
    msgRawTexts: [],
    mediaBlobUrls: new Map(),
    deepLinkApplied: false,
    loadedAllConvId: "",
    pendingInitialScroll: false
  };

  function haptic(kind){
    try {
      if (!local.haptics || !tgCan("6.1") || !tg.HapticFeedback) return;
      if (kind === "select" && typeof tg.HapticFeedback.selectionChanged === "function") tg.HapticFeedback.selectionChanged();
      else if (kind === "success" && typeof tg.HapticFeedback.notificationOccurred === "function") tg.HapticFeedback.notificationOccurred("success");
      else if (typeof tg.HapticFeedback.impactOccurred === "function") tg.HapticFeedback.impactOccurred("light");
    } catch{}
  }

  function esc(s){
    return String(s || "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
  }

  function showToast(msg){
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    const openDlg = document.querySelector("dialog[open]");
    let usedPopover = false;
    if (typeof el.showPopover === "function") {
      try {
        if (el.matches && el.matches(":popover-open")) el.hidePopover();
        el.showPopover();
        usedPopover = true;
      } catch{}
    }
    if (!usedPopover) {
      if (openDlg && el.parentElement !== openDlg) openDlg.appendChild(el);
      else if (!openDlg && el.parentElement !== document.body) document.body.appendChild(el);
    }
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
      if (typeof el.hidePopover === "function") {
        try { el.hidePopover(); } catch{}
      }
      if (el.parentElement !== document.body) document.body.appendChild(el);
    }, 2600);
  }

  let bannerConvId = "";
  let bannerTimer = null;
  function showLiveBanner(convId, title, preview){
    const el = document.getElementById("live-banner");
    if (!el || !convId) return;
    bannerConvId = convId;
    document.getElementById("live-banner-title").textContent = "Новый ответ · " + (title || "Чат");
    document.getElementById("live-banner-sub").textContent = (preview || "Нажми, чтобы прочитать полностью").replace(/\s+/g, " ").slice(0, 110);
    el.classList.add("show");
    haptic("success");
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => el.classList.remove("show"), 7000);
  }
  function hideLiveBanner(){
    const el = document.getElementById("live-banner");
    if (el) el.classList.remove("show");
    clearTimeout(bannerTimer);
  }

  async function copyPlainText(txt){
    const clean = String(txt || "").trim();
    if (!clean) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(clean);
        return true;
      }
    } catch{}
    try {
      const ta = document.createElement("textarea");
      ta.value = clean;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      (document.querySelector("dialog[open]") || document.body).appendChild(ta);
      ta.select();
      try {return Boolean(document.execCommand("copy"));} finally {ta.remove();}
    } catch{
      return false;
    }
  }

  const ICON_SUN = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l1.41 1.41"/></svg>';
  const ICON_MOON = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>';

  function applyTheme(t){
    state.theme = t === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    const themeBtn = document.getElementById("btn-theme");
    if (themeBtn) {
      const nextLabel = state.theme === "dark" ? "Светлая тема" : "Тёмная тема";
      themeBtn.innerHTML = state.theme === "dark" ? ICON_SUN : ICON_MOON;
      themeBtn.title = nextLabel;
      themeBtn.setAttribute("aria-label", nextLabel);
    }
    if (inTelegram && tg) {
      try {
        const bg = state.theme === "light" ? "#F6F6F6" : "#0C0C0C";
        if (tgCan("7.10")) tg.setBottomBarColor?.(bg);
        if (tgCan("6.1") && typeof tg.setBackgroundColor === "function") tg.setBackgroundColor(bg);
        if (tgCan("6.9") && typeof tg.setHeaderColor === "function") tg.setHeaderColor(bg);
        else if (tgCan("6.1") && typeof tg.setHeaderColor === "function") tg.setHeaderColor("bg_color");
      } catch{}
    }
  }

  function syncTheme(){ applyTheme(currentTheme()); }
  sysDarkMq?.addEventListener?.("change",syncTheme,sig);
  function paintLocal(save=true){
    document.documentElement.dataset.compact=String(local.compact);
    setSwitch("sw-compact",local.compact);
    setSwitch("sw-haptic",local.haptics);
    setSegValue("theme-mode",local.theme);
    applyTheme(currentTheme());
    state.readerSize=local.readerSize;
    document.documentElement.style.setProperty("--reader-size",local.readerSize+"px");
    if (save) {
      try {localStorage.setItem(LOCAL_KEY,JSON.stringify(Panel.appearance(local)));}
      catch {showToast("Оформление сохранится до закрытия");}
    }
  }

  function applyReaderFontSize(sz){
    const clamped = Math.max(13, Math.min(24, sz));
    local.readerSize = clamped;
    paintLocal();
  }

  function b64UrlToBytes(str){
    const cleaned = String(str || "").trim().replace(/[^A-Za-z0-9\-_]/g, "");
    let s = cleaned.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decodeEncodedPayload(mode, rawVal){
    if (!rawVal || rawVal.length>2000000 || !/^[\w-]+={0,2}$/.test(rawVal)) return null;
    try {
      if (mode === "j") {
        const bytes = b64UrlToBytes(rawVal);
        return JSON.parse(new TextDecoder().decode(bytes));
      }
      if (mode === "d" && typeof DecompressionStream !== "undefined") {
        const bytes = b64UrlToBytes(rawVal);
        const ds = new DecompressionStream("deflate");
        const stream = new Blob([bytes]).stream().pipeThrough(ds);
        const reader=stream.getReader(), decoder=new TextDecoder();
        let size=0, json="";
        try {
          while(true){
            const part=await reader.read();
            if(part.done) break;
            size+=part.value.byteLength;
            if(size>4000000) return null;
            json+=decoder.decode(part.value,{stream:true});
          }
          return JSON.parse(json+decoder.decode());
        } finally {await reader.cancel().catch(()=>{});}
      }
    } catch{}
    return null;
  }

  // Keep only display fields on a same-tab reload. Never cache the launch URL, boot data or drafts.
  function displayCache(snap){
    const text = s => typeof s === "string" ? s.replace(/https?:\/\/\S+|\b(?:bearer|token|secret|password|api_key)\s*[:= ]\s*\S+/gi,"…") : "";
    const pick = (obj,keys) => Object.fromEntries(keys.map(k=>[k,text(obj[k])]));
    const settings=Object.fromEntries(Object.entries(snap.settings).filter(([k,v])=>{
      const control = {notify_mode:"set-notify",digest_mode:"set-digest",routing_mode:"set-routing",default_model:"set-model"}[k];
      return control && typeof v==="string" && Array.from(el(control).querySelectorAll("button")).some(b=>b.dataset.val===v);
    }));
    for (const k of ["away_only_desktop_alerts","quiet_mode","overnight_delivery_enabled","notify_important_errors","auto_send_generated_media","away_idle_minutes","auto_prune_max_messages","auto_continue_threshold"])
      if (typeof snap.settings[k]==="boolean" || Number.isFinite(snap.settings[k])) settings[k]=snap.settings[k];
    return {settings,projects:snap.projects.map(p=>pick(p,["key","label"])),
      conversations:snap.conversations.map(c=>({...pick(c,["id","short_id","project_key","project_label","title","status","elapsed","hint","reply_snippet","user_snippet","last_reply","last_user","priority"]),
        pinned:c.pinned===true,is_main:c.is_main===true})),
      work_status:snap.work_status && pick(snap.work_status,["plain","updated_label"])};
  }
  async function decodeUrlSnapshot(){
    if (state.data) return state.data;
    const entries=launch.splice(0);
    if (entries.length) {
      try {sessionStorage.removeItem(SNAP_CACHE_KEY);} catch{}
      for (const item of entries){
        try {
          const snap=Panel.payload(await decodeEncodedPayload(item.mode,item.value));
          try {sessionStorage.setItem(SNAP_CACHE_KEY,JSON.stringify(displayCache(snap)));} catch{}
          return snap;
        } catch{}
      }
      invalidSnapshot=true;
    } else {
      try {
        const nav=/** @type {PerformanceNavigationTiming} */ (performance.getEntriesByType("navigation")[0]);
        if(nav?.type==="reload") return Panel.payload(JSON.parse(sessionStorage.getItem(SNAP_CACHE_KEY)||"null"));
        sessionStorage.removeItem(SNAP_CACHE_KEY);
      } catch{}
    }
    return null;
  }

  function apiUrl(path){
    return apiOrigin ? apiOrigin + path : path;
  }

  function canCallLiveApi(){
    return Boolean(state.localToken || (state.initData && (boot.allowInitDataApi === true || Boolean(apiOrigin))));
  }

  function buildAuthHeaders(extra){
    const headers = Object.assign({}, extra || {});
    if (state.localToken) headers["X-Bridge-Token"] = state.localToken;
    else if ((boot.allowInitDataApi === true || Boolean(apiOrigin)) && state.initData) headers["X-Telegram-Init-Data"] = state.initData;
    if (apiOrigin) headers["X-Pinggy-No-Screen"] = "true";
    return headers;
  }

  const fetchPolicy = /** @type {RequestInit} */ ({mode: apiOrigin ? "cors" : "same-origin",redirect:"error",referrerPolicy:"no-referrer",cache:"no-store"});
  function updateConnection(){
    const denied=state.authDenied, offline=!navigator.onLine, live=canCallLiveApi();
    const message=denied?"Доступ истёк. Откройте панель из бота":offline?"Нет сети. Отправка приостановлена":
      invalidSnapshot?"Снимок повреждён. Обновите его в боте":live && disconnected?"Мост недоступен. Переподключение…":"";
    el("connection-message").textContent=message;
    el("connection-note").classList.toggle("hidden",!message);
    el("retry").hidden=denied||offline||(!live&&!inTelegram);
    const pill=el("live-pill");
    const flag=denied||offline||disconnected||invalidSnapshot?"err":live?state.sseConnected?"ok":"warn":"";
    const label=denied?"Нет доступа":offline?"Офлайн":disconnected?"Нет связи":invalidSnapshot?"Ошибка":live?state.sseConnected?"Live":"Синхр.":"Снимок";
    pill.innerHTML='<span class="dot sm '+flag+'"></span>'+label;
    updateSendEnabled();
  }
  function denyAccess(){
    state.authDenied=true;
    streamController?.abort();
    state.sseConnected=false;
    state.data=null;
    state.activeConvDetail=null;
    ++viewVersion;
    ++detailEpoch;
    closeAllDialogs(null);
    hideLiveBanner();
    clearPendingAttachments();
    revokeAllMediaBlobs();
    state.codeBlocks=[];state.msgRawTexts=[];state.readerRawText="";
    for(const id of ["thread-messages","thread-meta-pill","home-recent-box","tasks-list","projects-list-box","ws-body","reader-body","live-banner-title","live-banner-sub","home-status-line","sidebar-proj-pills"]) el(id).replaceChildren();
    el("chat-header-title").textContent="Antigravity";
    el("chat-header-sub").textContent="";
    el("compose-dest-pill").textContent="Нет доступа";
    updateConnection();
  }
  async function request(path,opts,media=false){
    if (!canCallLiveApi() || state.authDenied || !navigator.onLine) throw Error("Нет подключения");
    const ctrl=new AbortController();
    const stop=()=>ctrl.abort();
    const timer=setTimeout(stop,15000);
    ac.signal.addEventListener("abort",stop,{once:true});
    try{
      const resp=await fetch(apiUrl(path),{...opts,...fetchPolicy,signal:ctrl.signal,headers:buildAuthHeaders(media?{}:{"Content-Type":"application/json"})});
      if(resp.status===401 || resp.status===403){denyAccess(); throw Error("denied");}
      if(!resp.ok) throw Error("http");
      const data=media?await resp.blob():await resp.json();
      if(state.authDenied || ac.signal.aborted || (!media && (!Panel.record(data)||data.ok===false||data.error))) throw Error("invalid");
      return data;
    }catch{
      throw Error(state.authDenied?"Откройте панель из бота":opts?.method==="POST"?"Нет подтверждения. Проверьте результат перед повтором":"Нет ответа от моста");
    }finally{
      clearTimeout(timer);
      ac.signal.removeEventListener("abort",stop);
    }
  }
  async function apiFetch(path,opts={}){
    const data=await request(path,opts);
    if(path==="/api/state")return Panel.payload(data);
    return data;
  }

  async function fetchDetail(target, loadAll = false){
    const detail = await apiFetch("/api/conversation?id=" + encodeURIComponent(target) + (loadAll ? "&limit=all" : ""));
    const key = target.toLowerCase();
    const id = convKey(detail).toLowerCase();
    // Compact snapshots can refer to a full conversation by its eight-character prefix.
    if (id && id !== key && !(key.length === 8 && id.startsWith(key)) &&
        !(id.length === 8 && key.startsWith(id))) throw Error("Получен ответ для другого чата");
    return detail;
  }

  async function loadMediaBlobUrl(url){
    if (!Panel.media(url)) throw Error("Недопустимый адрес медиа");
    if (state.mediaBlobUrls.has(url)) {
      const cached = state.mediaBlobUrls.get(url);
      state.mediaBlobUrls.delete(url);
      state.mediaBlobUrls.set(url, cached);
      return cached;
    }
    const blob = await request(url,{},true);
    if (!/^image\/(?:jpeg|png|gif|webp|avif|bmp)$/i.test(blob.type) || blob.size>15*1024*1024) throw Error("Недопустимое изображение");
    if (!blob.size || ac.signal.aborted) throw new Error("Empty media");
    if (state.mediaBlobUrls.has(url)) return state.mediaBlobUrls.get(url);
    const objUrl = URL.createObjectURL(blob);
    state.mediaBlobUrls.set(url, objUrl);
    while (state.mediaBlobUrls.size > 32) {
      const oldestKey = state.mediaBlobUrls.keys().next().value;
      const oldestUrl = state.mediaBlobUrls.get(oldestKey);
      state.mediaBlobUrls.delete(oldestKey);
      try { URL.revokeObjectURL(oldestUrl); } catch{}
    }
    return objUrl;
  }

  function revokeAllMediaBlobs(){
    state.mediaBlobUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch{} });
    state.mediaBlobUrls.clear();
  }

  async function sendViaTelegramOrApi(payload){
    if (state.authDenied || !navigator.onLine) throw Error("Нет подключения");
    if (canCallLiveApi()) {
      return apiFetch("/api/dispatch", { method: "POST", body: JSON.stringify(payload) });
    }
    if (inTelegram && tg && !tg.initData && !tg.initDataUnsafe?.query_id && typeof tg.sendData === "function") {
      const encoded=Panel.command(payload);
      try {tg.sendData(encoded);} catch {throw Error("Telegram не принял сообщение");}
      return {ok:true,via:"sendData"};
    }
    if (inTelegram && tg && (tg.initData || tg.initDataUnsafe?.query_id)) {
      return Promise.reject(new Error("Режим снимка: отправь задачу через «✨ Панель App» внизу или прямо в чат бота"));
    }
    return Promise.reject(new Error("Откройте панель через «✨ Панель App» в боте"));
  }

  // ---- Safe Zero-Dependency Rich Markdown Renderer ----
  function formatInlineMd(rawText){
    let s = esc(String(rawText || "").replace(/\x00/g, ""));
    const stash = [];
    const restore = (/** @type {string} */ text) => text.replace(/\x00ST(\d+)\x00/g, (_, idx) => stash[Number(idx)]);
    const put = (/** @type {string} */ htmlFrag) => {
      const idx = stash.length;
      stash.push(restore(htmlFrag));
      return "\x00ST" + idx + "\x00";
    };
    s = s.replace(/`([^`\n]+)`/g, (_, inner) => put('<code class="inline-code">' + inner + '</code>'));
    // Markdown links [label](https://...)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s\x00]+)\)/g, (_, lbl, href) =>
      put('<a href="' + href + '" target="_blank" rel="noopener noreferrer" data-ext-link="' + href + '">' + lbl + '</a>')
    );
    // Internal file:/// or conversation:// links -> clean bold label
    s = s.replace(/\[([^\]]+)\]\((?:file|conversation|sidecar|customization):\/\/[^)\x00]+\)/g, (_, lbl) =>
      put("<strong>" + lbl + "</strong>")
    );
    // Bare https:// URLs
    s = s.replace(/(^|[\s(>])(https?:\/\/[^\s<)"'\x00]+)/g, (_, lead, url) =>
      lead + put('<a href="' + url + '" target="_blank" rel="noopener noreferrer" data-ext-link="' + url + '">' + url + '</a>')
    );
    s = s.replace(/\*\*\*([^*\n]+?)\*\*\*/g, (_, g1) => "<strong><em>" + g1 + "</em></strong>");
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, (_, g1) => "<strong>" + g1 + "</strong>");
    s = s.replace(/(^|[^\w_])__([^_\n]+?)__(?!\w)/g, (_, lead, g2) => lead + "<strong>" + g2 + "</strong>");
    s = s.replace(/~~([^~\n]+?)~~/g, (_, g1) => "<del>" + g1 + "</del>");
    s = s.replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\w)/g, (_, lead, g2) => lead + "<em>" + g2 + "</em>");
    s = s.replace(/(^|[^\w_])_([^_\n]+?)_(?!\w)/g, (_, lead, g2) => lead + "<em>" + g2 + "</em>");
    return restore(s);
  }

  /** @param {string} line */
  function isTableSepLine(line){
    const t = String(line || "").trim();
    return /^\|?[\s:-]+\|[\s:|-]*$/.test(t) && t.includes("-");
  }
  /** @param {string} line */
  function splitTableRow(line){
    return String(line || "").trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
  }
  /** @param {string[]} rawLines */
  function renderNestedList(rawLines){
    /** @type {Array<{indent:number,ordered:boolean,task:boolean|null,text:string}>} */
    const items = [];
    for (const ln of rawLines) {
      const m = ln.match(/^([ \t]*)(?:([-*•+])|(\d+[.)]))\s+(.*)$/);
      if (!m) {
        if (items.length) items[items.length - 1].text += "\n" + ln.trim();
        continue;
      }
      const indent = m[1].replace(/\t/g, "  ").length;
      const ordered = Boolean(m[3]);
      let body = m[4];
      /** @type {boolean|null} */
      let task = null;
      const tm = !ordered ? body.match(/^\[([ xX])\]\s+(.*)$/) : null;
      if (tm) {
        task = tm[1].toLowerCase() === "x";
        body = tm[2];
      }
      items.push({ indent, ordered, task, text: body });
    }
    if (!items.length) return "";
    let idx = 0;
    /** @param {number} baseIndent */
    function buildLevel(baseIndent){
      const first = items[idx];
      const tag = first.ordered ? "ol" : "ul";
      const allTasks = !first.ordered && items.slice(idx).every((it, k) => (k === 0 || it.indent >= baseIndent) ? (it.indent > baseIndent || it.task !== null) : true);
      let html = "<" + tag + (allTasks && first.task !== null ? ' class="task-list"' : "") + ">";
      while (idx < items.length) {
        const it = items[idx];
        if (it.indent < baseIndent) break;
        if (it.indent > baseIndent) {
          html += buildLevel(it.indent);
          continue;
        }
        if (it.ordered !== first.ordered && it.indent === baseIndent) break;
        idx++;
        let sub = "";
        if (idx < items.length && items[idx].indent > baseIndent) {
          sub = buildLevel(items[idx].indent);
        }
        const formatted = it.text.split("\n").map(formatInlineMd).join("<br>");
        if (it.task !== null) {
          html += '<li class="task-item' + (it.task ? " done" : "") + '">' +
            '<span class="task-box' + (it.task ? " checked" : "") + '" aria-hidden="true">' + (it.task ? "✓" : "") + '</span>' +
            '<span class="task-text">' + formatted + sub + '</span></li>';
        } else {
          html += "<li>" + formatted + sub + "</li>";
        }
      }
      return html + "</" + tag + ">";
    }
    let out = "";
    while (idx < items.length) out += buildLevel(items[idx].indent);
    return out;
  }

  /** @type {Record<string,string>} */
  const ALERT_META = {
    NOTE: "Заметка",
    TIP: "Совет",
    IMPORTANT: "Важно",
    WARNING: "Внимание",
    CAUTION: "Осторожно"
  };

  /**
   * @param {string} md
   * @param {string[]} codeSink
   * @returns {string}
   */
  function renderMarkdown(md, codeSink){
    const text = String(md || "").replace(/\x00/g, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!text) return "";
    /** @type {string[]} */
    const blocks = [];
    const rawLines = text.split("\n");
    /** @type {string[]} */
    const lines = [];
    let li = 0;
    while (li < rawLines.length) {
      const fm = rawLines[li].match(/^\s*(`{3,}|~{3,})([a-zA-Z0-9_+#.-]*)[ \t]*$/);
      if (fm) {
        const fenceChar = fm[1][0];
        const fenceLen = fm[1].length;
        const lang = fm[2] || "";
        const bodyLines = [];
        li++;
        const closeRe = new RegExp("^\\s*" + fenceChar + "{" + fenceLen + ",}\\s*$");
        while (li < rawLines.length && !closeRe.test(rawLines[li])) {
          bodyLines.push(rawLines[li]);
          li++;
        }
        if (li < rawLines.length) li++;
        const cleanBody = bodyLines.join("\n");
        const cIdx = codeSink.length;
        codeSink.push(cleanBody);
        const badge = (lang || "TEXT").toUpperCase();
        blocks.push(
          '<div class="code-card">' +
            '<div class="code-card-head"><span>' + esc(badge) + '</span>' +
            '<button type="button" class="code-copy-btn" data-copy-code="' + cIdx + '">Копировать</button></div>' +
            '<pre><code>' + esc(cleanBody) + '</code></pre>' +
          '</div>'
        );
        lines.push("\x00CB" + (blocks.length - 1) + "\x00");
        continue;
      }
      lines.push(rawLines[li]);
      li++;
    }

    const out = [];
    let i = 0;
    while (i < lines.length) {
      const raw = lines[i];
      const tr = raw.trim();
      if (!tr) { i++; continue; }

      const cbMatch = tr.match(/^\x00CB(\d+)\x00$/);
      if (cbMatch) {
        out.push(blocks[parseInt(cbMatch[1], 10)]);
        i++;
        continue;
      }
      if (/^[-─━_=*]{3,}$/.test(tr) && tr.replace(/\s+/g, "").length >= 3 && !tr.includes("|")) {
        out.push("<hr>");
        i++;
        continue;
      }
      const hm = tr.match(/^(#{1,6})\s+(.+)$/);
      if (hm) {
        const lvl = hm[1].length;
        out.push("<h" + lvl + ">" + formatInlineMd(hm[2]) + "</h" + lvl + ">");
        i++;
        continue;
      }
      // Markdown table (strict or pipe-light)
      if (tr.includes("|") && i + 1 < lines.length && isTableSepLine(lines[i + 1])) {
        const heads = splitTableRow(tr);
        i += 2;
        const bodyRows = [];
        while (i < lines.length) {
          const rowTr = lines[i].trim();
          if (!rowTr || !rowTr.includes("|") || /^\x00CB\d+\x00$/.test(rowTr)) break;
          bodyRows.push(splitTableRow(rowTr));
          i++;
        }
        let tbl = '<div class="table-wrap" tabindex="0" role="region" aria-label="Таблица"><table class="md-table"><thead><tr>' +
          heads.map(h => "<th>" + formatInlineMd(h) + "</th>").join("") +
          "</tr></thead><tbody>";
        bodyRows.forEach(r => {
          tbl += "<tr>" + heads.map((_, ci) => "<td>" + formatInlineMd(r[ci] || "") + "</td>").join("") + "</tr>";
        });
        tbl += "</tbody></table></div>";
        out.push(tbl);
        continue;
      }
      // Blockquote & GitHub Alerts (neutral monochrome cards — zero colored left border!)
      if (tr.startsWith(">")) {
        const qLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        const alertMatch = qLines.length ? qLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i) : null;
        if (alertMatch) {
          const kindKey = alertMatch[1].toUpperCase();
          const restFirst = (alertMatch[2] || "").trim();
          const bodyMd = [restFirst, ...qLines.slice(1)].filter(Boolean).join("\n");
          out.push(
            '<div class="md-callout">' +
              '<div class="md-callout-head">' + esc(ALERT_META[kindKey] || kindKey) + '</div>' +
              (bodyMd ? '<div class="md-callout-body">' + renderMarkdown(bodyMd, codeSink) + '</div>' : '') +
            '</div>'
          );
        } else {
          out.push('<div class="md-quote">' + renderMarkdown(qLines.join("\n"), codeSink) + '</div>');
        }
        continue;
      }
      // Unordered or ordered (including nested & task checklists)
      if (/^[-*•+]\s+/.test(tr) || /^\d+[.)]\s+/.test(tr)) {
        const listLines = [];
        while (i < lines.length) {
          const lRaw = lines[i];
          const lTr = lRaw.trim();
          if (!lTr) break;
          if (/^\s*(?:[-*•+]|\d+[.)])\s+/.test(lRaw)) {
            listLines.push(lRaw);
            i++;
          } else if (/^\s{2,}\S/.test(lRaw) && !/^\x00CB\d+\x00$/.test(lTr)) {
            listLines.push(lRaw);
            i++;
          } else {
            break;
          }
        }
        out.push(renderNestedList(listLines));
        continue;
      }
      // Paragraph
      const pLines = [tr];
      i++;
      while (i < lines.length) {
        const nxt = lines[i].trim();
        if (!nxt || /^\x00CB\d+\x00$/.test(nxt) || /^(#{1,6})\s+/.test(nxt) ||
            (/^[-─━_=*]{3,}$/.test(nxt) && !nxt.includes("|")) ||
            /^[-*•+]\s+/.test(nxt) || /^\d+[.)]\s+/.test(nxt) || nxt.startsWith(">") ||
            (nxt.includes("|") && i + 1 < lines.length && isTableSepLine(lines[i + 1]))) break;
        pLines.push(nxt);
        i++;
      }
      out.push("<p>" + pLines.map(formatInlineMd).join("<br>") + "</p>");
    }
    return out.join("");
  }

  function formatMsgTime(isoStr){
    if (!isoStr) return "";
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return "";
      return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    } catch{ return ""; }
  }

  function convKey(c){ return String((c && (c.id || c.short_id)) || ""); }
  function convSig(c){
    if (c && typeof c.last_reply_step === "number" && c.last_reply_step > 0) return "step:" + c.last_reply_step;
    return "hash:"+Panel.hash([c.status || "", c.hint || "", c.reply_snippet || ""].join("|"));
  }
  function isConvUnread(c){
    if (!c) return false;
    if (c.status === "waiting") return true;
    const k = convKey(c);
    if (!k) return false;
    const seenSig = state.seen[Panel.hash(k)];
    if (!seenSig) return false;
    return seenSig !== convSig(c);
  }
  function markConvSeen(c){
    if (!c) return;
    const k = convKey(c);
    if (!k) return;
    state.seen[Panel.hash(k)] = convSig(c);
    saveSeenMap(state.seen);
  }

  function statusDotClass(st){
    return {waiting:"warn",running:"ok",done:"ok",error:"err",idle:""}[Panel.status(st)];
  }
  function statusLabel(st){
    return {waiting:"Ждёт ответа",running:"В работе",done:"Готово",error:"Ошибка",idle:"Пауза"}[Panel.status(st)];
  }
  function findConv(cid){
    const convs=state.data?.conversations || [];
    const key=String(cid||"").toLowerCase();
    if(!key)return null;
    const exact=convs.find(c=>convKey(c).toLowerCase()===key);
    if(exact)return exact;
    const hits=convs.filter(c=>String(c.short_id||"").toLowerCase()===key || convKey(c).toLowerCase().startsWith(key));
    return hits.length===1 ? hits[0] : null;
  }

  function findProjectLabel(pkey){
    const projs = (state.data && state.data.projects) || [];
    const hit = projs.find(p => p.key === pkey);
    return hit ? hit.label : pkey;
  }

  // Dialog & Telegram BackButton management
  const sidebarDialog = dialog("drawer-dialog");
  const sheetProjects = dialog("sheet-projects");
  const sheetWork = dialog("sheet-work");
  const sheetSettings = dialog("sheet-settings");
  const sheetReader = dialog("sheet-reader");
  const lightboxDialog = dialog("lightbox-dialog");
  const actionDialog=dialog("confirm-action");
  const tabs=[sidebarDialog,sheetProjects,sheetWork,sheetSettings];
  const allDialogs=[...tabs,sheetReader,lightboxDialog,actionDialog];

  function anyDialogOpen(){ return allDialogs.some(d => d && d.open); }
  function syncBackButton(){
    if (!tgCan("6.1") || !tg.BackButton) return;
    try {
      if (anyDialogOpen() || state.activeConvId) tg.BackButton.show();
      else tg.BackButton.hide();
    } catch{}
  }
  function closeAllDialogs(except){
    allDialogs.forEach(d => {
      if (d && d !== except && d.open) {
        try { d.close(); } catch{}
      }
    });
    updateNavExpanded();
    syncBackButton();
    syncViewportHeight();
  }
  function openDialog(dlg){
    if (!dlg) return;
    if (document.activeElement instanceof HTMLTextAreaElement) {
      try { document.activeElement.blur(); } catch{}
    }
    closeAllDialogs(dlg);
    syncViewportHeight();
    if (!dlg.open) {
      if (typeof dlg.showModal === "function") dlg.showModal();
      else dlg.setAttribute("open", "");
    }
    updateNavExpanded();
    syncBackButton();
  }
  function updateNavExpanded(){
    /** @type {Array<[string,HTMLDialogElement]>} */
    const map = [
      ["nav-chats", sidebarDialog],
      ["nav-projects", sheetProjects],
      ["nav-work", sheetWork],
      ["nav-settings", sheetSettings]
    ];
    map.forEach(([id, dlg]) => {
      const btn = document.getElementById(id);
      if (btn) btn.setAttribute("aria-expanded", dlg && dlg.open ? "true" : "false");
    });
  }

  allDialogs.forEach(dlg => {
    if (!dlg) return;
    dlg.addEventListener("click", e => {
      if (e.target === dlg) { dlg.close(); updateNavExpanded(); syncBackButton(); syncViewportHeight(); }
    }, sig);
    dlg.addEventListener("close", () => {
      updateNavExpanded();
      syncBackButton();
      syncViewportHeight();
    }, sig);
  });

  elements(".sheet-drag-zone").forEach(zone => {
    const sheet = /** @type {HTMLElement} */ (zone.closest(".sheet"));
    let start = null;
    function resetDrag(){
      start = null;
      sheet.classList.remove("dragging");
      sheet.style.removeProperty("transform");
    }
    zone.addEventListener("touchstart", e => {
      resetDrag();
      if (e.touches.length === 1 && !closest(e,"button,input")) start = e.touches[0];
    }, {...sig, passive:true});
    zone.addEventListener("touchmove", e => {
      if (!start || e.touches.length !== 1) return resetDrag();
      const p = e.touches[0], dy = p.clientY - start.clientY;
      if (Math.abs(p.clientX - start.clientX) > 18 + Math.abs(dy)) return resetDrag();
      if (dy > 4 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        sheet.classList.add("dragging");
        sheet.style.transform = "translate3d(0," + Math.min(dy, 240) + "px,0)";
      }
    }, {...sig, passive:true});
    zone.addEventListener("touchend", e => {
      const p = e.changedTouches[0];
      const dismiss = start && p && p.clientY - start.clientY > Math.max(54, 1.4 * Math.abs(p.clientX - start.clientX));
      resetDrag();
      if (dismiss) { haptic("select"); zone.closest("dialog").close(); }
    }, {...sig, passive:true});
    zone.addEventListener("touchcancel", resetDrag, sig);
  });

  if (tgCan("6.1") && tg.BackButton && typeof tg.BackButton.onClick === "function") {
    tg.BackButton.onClick(() => {
      if (lightboxDialog && lightboxDialog.open) { lightboxDialog.close(); return; }
      if (sheetReader && sheetReader.open) { sheetReader.close(); return; }
      if (anyDialogOpen()) closeAllDialogs(null);
      else if (state.activeConvId) startNewChat("", false);
    });
  }

  // In-memory drafts never cross chat boundaries or leave the WebView.
  const drafts = new Map();
  /** @type {Array<{localId:string,id:string,name:string,size:number,kind:string,previewUrl:string,status:string}>} */
  const pendingAttachments = [];
  let attachSeq = 0;
  let viewVersion = 0, submitting = false;
  /** @param {number} bytes */
  function formatByteSize(bytes){
    const n = Number(bytes) || 0;
    if (n < 1024) return n + " Б";
    if (n < 1024 * 1024) return Math.round(n / 102.4) / 10 + " КБ";
    return Math.round(n / 104857.6) / 10 + " МБ";
  }
  /** @param {{previewUrl:string}|undefined} item */
  function revokeAttachPreview(item){
    if (item && item.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try { URL.revokeObjectURL(item.previewUrl); } catch{}
      item.previewUrl = "";
    }
  }
  function clearPendingAttachments(){
    while (pendingAttachments.length) revokeAttachPreview(pendingAttachments.pop());
    renderAttachStrip();
  }
  function renderAttachStrip(){
    const strip = document.getElementById("attach-strip");
    if (!strip) return;
    if (!pendingAttachments.length) {
      strip.replaceChildren();
      strip.classList.add("hidden");
      return;
    }
    strip.classList.remove("hidden");
    const fileSvg = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
    strip.innerHTML = pendingAttachments.map(a => {
      const thumb = a.previewUrl
        ? '<img class="attach-thumb" src="' + esc(a.previewUrl) + '" alt="' + esc(a.name) + '">'
        : '<span class="attach-ico">' + fileSvg + '</span>';
      const sub = a.status === "uploading" ? "Загрузка…" : formatByteSize(a.size);
      return '<div class="attach-chip' + (a.status === "uploading" ? " uploading" : "") + '">' +
        thumb +
        '<div class="attach-meta">' +
          '<span class="attach-name">' + esc(a.name) + '</span>' +
          '<span class="attach-size">' + esc(sub) + '</span>' +
        '</div>' +
        '<button type="button" class="attach-remove" data-remove-attach="' + esc(a.localId) + '" aria-label="Удалить вложение">✕</button>' +
      '</div>';
    }).join("");
  }
  function draftKey(){ return state.activeConvId ? "chat:"+state.activeConvId : "new:" + (state.composeProject || ""); }
  let scrollFrame = 0;
  let scrollSettleTimer = null;
  let userTouchedCanvas = false;
  function cancelPendingScroll(){
    if (scrollFrame) { cancelAnimationFrame(scrollFrame); scrollFrame = 0; }
    if (scrollSettleTimer) { clearTimeout(scrollSettleTimer); scrollSettleTimer = null; }
  }
  function changeTarget(nextKey){
    ++viewVersion;
    ++detailEpoch;
    cancelPendingScroll();
    userTouchedCanvas = false;
    state.pendingInitialScroll = false;
    if (speechRec) {
      const current=speechRec;
      speechRec=null;
      try {current.abort();}catch{}
      state.recording=false;
      el("btn-mic").classList.remove("recording");
    }
    state.autoFollowTriageId = "";
    const input = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
    if (input.value) drafts.set(draftKey(), input.value);
    else drafts.delete(draftKey());
    input.value = drafts.get(nextKey) || "";
    autoGrowInput();
  }
  function startNewChat(projectKey, autoFocus){
    const fromThread=!!state.activeConvId;
    changeTarget("new:" + (typeof projectKey === "string" ? projectKey : state.composeProject || ""));
    state.activeConvId = "";
    state.activeConvDetail = null;
    state.pendingNewReplyInActive = false;
    state.runningSinceTs = 0;
    if (typeof projectKey === "string") state.composeProject = projectKey;
    closeAllDialogs(null);
    render();
    if(fromThread)chatCanvas.scrollTop=autoFocus||projectKey?0:homePosition;
    if (autoFocus) {
      const isTouch = ("ontouchstart" in window) || (navigator.maxTouchPoints > 0);
      if (!isTouch) {
        const inp = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
        if (inp) inp.focus();
      }
    }
    if (projectKey) showToast("Проект: " + findProjectLabel(projectKey));
  }

  const chatCanvas = document.getElementById("chat-canvas");
  function isNearBottom(){
    return (chatCanvas.scrollHeight - chatCanvas.scrollTop - chatCanvas.clientHeight) < 140;
  }
  function computeLatestMessageScrollTop(){
    const msgsEl = document.getElementById("thread-messages");
    const maxTop = Math.max(0, chatCanvas.scrollHeight - chatCanvas.clientHeight);
    if (!msgsEl) return maxTop;
    const rows = msgsEl.querySelectorAll(".msg-row");
    if (!rows.length) return maxTop;
    const lastRow = rows[rows.length - 1];
    const canvasRect = chatCanvas.getBoundingClientRect();
    const rowRect = lastRow.getBoundingClientRect();
    const rowTop = (rowRect.top - canvasRect.top) + chatCanvas.scrollTop;
    return Math.min(maxTop, Math.max(0, Math.round(rowTop - 12)));
  }
  function applyLatestScroll(smooth){
    const targetTop = computeLatestMessageScrollTop();
    const useSmooth = Boolean(smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (useSmooth) {
      try { chatCanvas.scrollTo({ top: targetTop, behavior: "smooth" }); }
      catch{ chatCanvas.scrollTop = targetTop; }
    } else {
      chatCanvas.scrollTop = targetTop;
    }
    state.pendingNewReplyInActive = false;
    updateJumpButton();
  }
  function scrollToLatestMessage(smooth){
    const version = viewVersion;
    cancelPendingScroll();
    if (!state.activeConvId) return;
    if (!smooth) applyLatestScroll(false);
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (version !== viewVersion || !state.activeConvId || ac.signal.aborted) return;
      if (!smooth && userTouchedCanvas) return;
      applyLatestScroll(smooth);
      if (!smooth) {
        scrollSettleTimer = setTimeout(() => {
          scrollSettleTimer = null;
          if (version !== viewVersion || !state.activeConvId || ac.signal.aborted || userTouchedCanvas) return;
          applyLatestScroll(false);
          if (!canCallLiveApi() || state.activeConvDetail) state.pendingInitialScroll = false;
        }, 140);
      }
    });
  }
  function scrollCanvasToBottom(smooth){
    const version=viewVersion;
    cancelPendingScroll();
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if(version!==viewVersion || !state.activeConvId)return;
      try {
        chatCanvas.scrollTo({ top: chatCanvas.scrollHeight, behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
      } catch{
        chatCanvas.scrollTop = chatCanvas.scrollHeight;
      }
      state.pendingNewReplyInActive = false;
      updateJumpButton();
    });
  }
  function markUserCanvasScroll(){
    userTouchedCanvas = true;
    state.pendingInitialScroll = false;
    cancelPendingScroll();
  }
  chatCanvas.addEventListener("touchstart", markUserCanvasScroll, { passive: true, signal: ac.signal });
  chatCanvas.addEventListener("wheel", markUserCanvasScroll, { passive: true, signal: ac.signal });
  chatCanvas.addEventListener("pointerdown", markUserCanvasScroll, { passive: true, signal: ac.signal });
  function updateJumpButton(){
    const btn = document.getElementById("jump-bottom-btn");
    if (!btn) return;
    if (!state.activeConvId) { btn.classList.remove("show"); return; }
    const dist = chatCanvas.scrollHeight - chatCanvas.scrollTop - chatCanvas.clientHeight;
    const show = dist > 220 || state.pendingNewReplyInActive;
    btn.classList.toggle("show", show);
    btn.classList.toggle("has-new", state.pendingNewReplyInActive);
    btn.innerHTML = state.pendingNewReplyInActive ? "↓ Новый ответ" : "↓ Вниз";
  }

  chatCanvas.addEventListener("scroll", () => {
    document.getElementById("topbar").classList.toggle("scrolled", chatCanvas.scrollTop > 4);
    if (isNearBottom() && state.pendingNewReplyInActive) state.pendingNewReplyInActive = false;
    updateJumpButton();
  }, { passive: true, signal: ac.signal });

  document.getElementById("jump-bottom-btn").addEventListener("click", () => {
    haptic("select");
    if (state.pendingNewReplyInActive) scrollToLatestMessage(true);
    else scrollCanvasToBottom(true);
  }, sig);

  async function openConversation(cid, opts){
    const conv = findConv(cid);
    const targetId = conv ? convKey(conv) : String(cid || "").trim();
    if (!targetId) return;
    haptic("select");
    hideLiveBanner();
    const sameConv = state.activeConvId === targetId;
    if(!state.activeConvId)homePosition=chatCanvas.scrollTop;
    if (!sameConv) changeTarget("chat:"+targetId);
    const version = ++viewVersion, ticket=++detailEpoch;
    state.activeConvId = targetId;
    if (!sameConv) {
      state.activeConvDetail = null;
      state.pendingNewReplyInActive = false;
      state.runningSinceTs = conv && conv.status === "running" ? Date.now() : 0;
    }
    const wantInitialScroll = !sameConv || Boolean(opts && opts.forceScroll);
    if (wantInitialScroll) {
      userTouchedCanvas = false;
      state.pendingInitialScroll = true;
    }
    if (conv) markConvSeen(conv);
    closeAllDialogs(null);
    render();
    if (wantInitialScroll) scrollToLatestMessage(false);

    if (canCallLiveApi()) {
      try {
        const detail = await fetchDetail(targetId, state.loadedAllConvId === targetId);
        if (state.activeConvId === targetId && version === viewVersion && ticket===detailEpoch) {
          state.activeConvDetail = detail;
          if (detail.status === "running" && !state.runningSinceTs) state.runningSinceTs = Date.now();
          if (detail.status !== "running") state.runningSinceTs = 0;
          markConvSeen(detail);
          renderChatThread();
          renderTopHeader();
          renderSidebar();
          if (!userTouchedCanvas && (state.pendingInitialScroll || wantInitialScroll)) scrollToLatestMessage(false);
        }
      } catch(err){
        if (version === viewVersion && ticket===detailEpoch) showToast("Не удалось загрузить чат: " + err.message);
      }
    }
  }

  async function hydrateThreadMedia(container){
    const imgs = container.querySelectorAll("img[data-media-url]");
    const version = viewVersion;
    for (const img of imgs) {
      const url = img.dataset.mediaUrl;
      if (!img.isConnected) break;
      if (!url) continue;
      try {
        const blobUrl = await loadMediaBlobUrl(url);
        if (!img.isConnected) break;
        img.addEventListener("load", () => {
          if (version === viewVersion && state.activeConvId && !ac.signal.aborted && !userTouchedCanvas) {
            applyLatestScroll(false);
          }
        }, { once: true });
        img.src = blobUrl;
      } catch{
        const btn = img.closest(".media-thumb");
        if (btn) btn.classList.add("hidden");
      }
    }
  }

  const folderIcon='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18"/></svg>';
  const pinIcon='<svg class="pin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" role="img" aria-label="Закреплён"><path d="M14 3l7 7-3 1-4 4v5L4 10h5l4-4zM9 15l-6 6"/></svg>';
  const tone=key=>"tone-"+(Panel.hash(String(key||"general"))%7);
  function putHtml(node,html){
    if(node.renderKey===html)return;
    const active=document.activeElement;
    const prev=active instanceof HTMLElement && node.contains(active) ? active.dataset : null;
    node.innerHTML=html;
    node.renderKey=html;
    if(prev) {
      const key=["openConv","sbProj","filterProj","composeProj","homeFilter"].find(k=>prev[k]!==undefined);
      if(key) Array.from(node.querySelectorAll("button")).find(b=>b.dataset[key]===prev[key])?.focus({preventScroll:true});
    }
  }
  function cleanTitleText(raw, pinned){
    let t = String(raw || "").trim();
    if (pinned) t = t.replace(/\s*\[MAIN\]\s*/gi, " ").replace(/\s{2,}/g, " ").trim();
    return t;
  }
  function cleanPreviewText(raw){
    return String(raw || "").replace(/^[\s>#*\-•`]+/, "").replace(/[*`~]+/g, "").replace(/\s+/g, " ").trim();
  }
  function renderConvRowHtml(c, opts={}){
    const id=convKey(c);
    const active=state.activeConvId===id && !!id;
    const status=Panel.status(c.status);
    const p=Panel.priority(c.priority || c.priority_level);
    const priority=p?'<span class="rank '+p[0]+'">↑ '+p[1]+'</span>':"";
    const tag='<span class="folder-tag '+tone(c.project_key)+'">'+folderIcon+'<span>'+esc(c.project_label||"Общее")+'</span></span>';
    const preview=cleanPreviewText(c.hint || c.reply_snippet || c.user_snippet || "");
    const unread=!opts.preview && !active && isConvUnread(c) && status!=="waiting";
    const isPinned=Boolean(c.pinned||c.is_main);
    const displayTitle=cleanTitleText(c.title||c.short_id||"Чат",isPinned)||c.short_id||"Чат";
    const start=opts.preview?'<div class="chat-row">':'<button type="button" class="chat-row'+(active?' active-row':'')+'" data-open-conv="'+esc(id)+'" aria-current="'+active+'">';
    return start+'<span class="row-main"><span class="row-top">'+
      (isPinned?pinIcon:"")+'<span class="row-title">'+esc(displayTitle)+'</span>'+
      (unread?'<span class="unread-dot" role="img" aria-label="Новый ответ"></span>':'')+
      '<span class="row-time">'+esc(c.elapsed)+'</span></span>'+
      (preview?'<span class="row-sub">'+esc(preview)+'</span>':'')+
      '<span class="row-meta">'+tag+priority+'<span class="status-tag '+status+'"><span class="dot sm '+statusDotClass(status)+'"></span>'+statusLabel(status)+'</span></span></span>'+
      (opts.preview?'</div>':'</button>');
  }

  function renderTopHeader(){
    const d = state.data || {};
    const titleEl = document.getElementById("chat-header-title");
    const subEl = document.getElementById("chat-header-sub");

    const convs = d.conversations || [];
    const runN = convs.filter(c => c.status === "running").length;
    const waitN = convs.filter(c => c.status === "waiting").length;
    const unreadN = convs.filter(c => isConvUnread(c)).length;

    const topDot = document.getElementById("sidebar-badge-dot");
    if (topDot) {
      topDot.classList.toggle("hidden", runN === 0 && waitN === 0 && unreadN === 0);
      topDot.classList.toggle("warn", waitN > 0);
    }

    const navBadge = document.getElementById("nav-chats-badge");
    if (navBadge) {
      const badgeCount = unreadN > 0 ? unreadN : (runN + waitN);
      navBadge.textContent = String(badgeCount);
      navBadge.classList.toggle("hidden", badgeCount === 0);
    }

    updateConnection();

    if (state.activeConvId) {
      const conv = findConv(state.activeConvId) || state.activeConvDetail;
      titleEl.textContent = (conv && conv.title) || "Чат";
      const parts = [conv && conv.project_label, conv && statusLabel(conv.status)].filter(Boolean);
      subEl.textContent = parts.join(" · ") || (d.machine || "Antigravity");
    } else {
      titleEl.textContent = state.composeProject ? findProjectLabel(state.composeProject) : "Antigravity";
      subEl.textContent = (d.machine ? d.machine + " · " : "") + (state.composeProject ? "Новый чат" : (d.machine ? "Авто" : "Автовыбор"));
    }
  }

  function renderHomeView(){
    const rows=state.data?.conversations || [];
    const filters=[["all","Все"],["running","В работе"],["waiting","Ждут"],["error","Ошибки"]];
    const statusLine=el("home-status-line");
    statusLine.classList.toggle("hidden",!rows.length);
    putHtml(statusLine,filters.map(([k,label])=>{
      const n=k==="all"?rows.length:rows.filter(c=>c.status===k).length;
      return '<button class="home-filter '+k+'" data-home-filter="'+k+'" aria-pressed="'+(homeFilter===k)+'">'+label+' <span>'+n+'</span></button>';
    }).join(""));
    const selected=rows.filter(c=>homeFilter==="all" || c.status===homeFilter);
    const bucket=c=>c.pinned||c.is_main?0:isConvUnread(c)||c.status==="error"?1:c.status==="running"?2:3;
    selected.sort((a,b)=>bucket(a)-bucket(b));
    el("home-section-title").textContent=homeFilter==="all"?"Последние чаты":"Результаты";
    const box=el("home-recent-box");
    if(selected.length){
      putHtml(box,selected.map(c=>renderConvRowHtml(c)).join(""));
    }else if(rows.length){
      putHtml(box,'<div class="empty">С этим статусом чатов нет<button class="btn" data-home-filter="all">Показать все</button></div>');
    }else{
      const message=invalidSnapshot?"Не удалось прочитать снимок":canCallLiveApi()||inTelegram?"Пока нет чатов":"Откройте панель в Telegram";
      const tip=canCallLiveApi()||inTelegram?"Начните задачу или обновите список.":"Запустите мини-приложение с клавиатуры бота, чтобы загрузить переписку.";
      const action=inTelegram||canCallLiveApi()?'<button class="btn primary" data-quick-action="refresh_app">Обновить чаты</button>':'';
      putHtml(box,'<div class="empty"><strong>'+message+'</strong><span>'+tip+'</span>'+action+'</div>');
    }
  }

  function renderChatThread(){
    const conv = findConv(state.activeConvId);
    const det = state.activeConvDetail;
    const merged = {...conv, ...det};
    const metaEl = document.getElementById("thread-meta-pill");
    const msgsEl = document.getElementById("thread-messages");
    if (!merged.id && !merged.short_id) {
      msgsEl.replaceChildren();
      msgsEl.renderKey = "";
      msgsEl.dataset.convId = "";
      msgsEl.dataset.hasDetail = "0";
      metaEl.textContent = "Загружаем чат…";
      return;
    }

    const totalTurns = Number.isSafeInteger(det?.total_turns) ? det.total_turns : 0;
    metaEl.innerHTML =
      '<span class="dot ' + statusDotClass(merged.status) + '"></span>' +
      '<span>' + esc(merged.project_label || "Общее") + ' · ' + esc(statusLabel(merged.status)) +
      (merged.elapsed ? ' · ' + esc(merged.elapsed) : '') +
      (totalTurns > 0 ? ' · ' + totalTurns + ' сообщ.' : '') + '</span>';

    const key = JSON.stringify([state.activeConvId, Boolean(det), merged.status, merged.last_reply, merged.last_user, merged.hint,
      merged.user_snippet, merged.reply_snippet, merged.recent_user_turns,
      merged.turns, merged.total_turns, merged.dispatched_children, merged.live_activity, merged.pending_ui_question]);
    if (msgsEl.renderKey === key) return;
    state.codeBlocks = [];
    state.msgRawTexts = [];

    const turns = [];
    if (det && Array.isArray(det.turns) && det.turns.length) {
      det.turns.forEach(t => {
        const atts = Array.isArray(t?.attachments) ? t.attachments : [];
        if (t && (t.text || t.media?.length || atts.length)) turns.push({
          role: t.role === "user" ? "user" : "assistant",
          text: String(t.text || ""),
          created_at: t.created_at || "",
          media: Array.isArray(t.media) ? t.media.filter(m=>m && Panel.media(m.url)) : [],
          attachments: atts
        });
      });
    } else {
      const uTxt = (det && det.recent_user_turns && det.recent_user_turns[0]) || merged.last_user || merged.user_snippet || "";
      const aTxt = (det && det.last_reply) || merged.last_reply || merged.reply_snippet || merged.hint || "";
      if (uTxt) turns.push({ role: "user", text: uTxt, created_at: "", media: [], attachments: [] });
      if (aTxt) turns.push({ role: "assistant", text: aTxt, created_at: "", media: [], attachments: [] });
    }

    const hiddenOlderCount = (det && totalTurns > turns.length) ? (totalTurns - turns.length) : 0;
    let html = "";
    if (hiddenOlderCount > 0 && canCallLiveApi()) {
      html += '<div class="load-more-wrap">' +
        '<button type="button" class="load-more-btn" id="btn-load-older" data-load-older="1">Показать более ранние сообщения (ещё ' + hiddenOlderCount + ')</button>' +
      '</div>';
    }
    const children = (det && Array.isArray(det.dispatched_children) && det.dispatched_children.length)
      ? det.dispatched_children
      : (conv && Array.isArray(conv.dispatched_children) ? conv.dispatched_children : []);
    if (children.length) {
      html += '<div class="dispatch-card"><div class="dispatch-card-label">Передано в работу</div>';
      children.filter(Panel.record).forEach(ch => {
        html += '<button type="button" class="dispatch-child-btn" data-open-conv="' + esc(ch.id || ch.short_id) + '">' +
          '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500">' + esc(ch.title || ch.short_id) + '</span>' +
          '<span class="row-tag">' + esc(ch.project || "Открыть") + ' →</span>' +
        '</button>';
      });
      html += '</div>';
    }

    if (!turns.length) {
      if (canCallLiveApi() && !det) {
        html += '<div class="typing-row"><span class="dot ok pulse"></span>Загружаю полную переписку…</div>';
      } else {
        html += '<div class="empty"><div>Сообщений пока нет</div>' +
          (!canCallLiveApi() ? '<button type="button" class="btn sm" data-show-conv="' + esc(convKey(merged)) + '">Показать полный в TG</button>' : '') +
          '</div>';
      }
    } else {
      const clipIco = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>';
      const imgIco = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>';
      turns.forEach((t, idx) => {
        const isLastAssistant = (t.role === "assistant" && idx === turns.length - 1);
        const timeStr = formatMsgTime(t.created_at);
        html += '<div class="msg-row ' + t.role + '">';
        if (t.role === "user") {
          let uInner = "";
          if (t.attachments && t.attachments.length) {
            uInner += '<div class="user-attach-list">' +
              t.attachments.map(a => '<span class="user-attach-chip">' + (a.kind === "image" ? imgIco : clipIco) + '<span>' + esc(a.name || "Вложение") + '</span></span>').join("") +
            '</div>';
          }
          if (t.text.trim()) uInner += '<div>' + esc(t.text) + '</div>';
          html += '<div class="bubble-user">' + uInner + '</div>';
          if (timeStr) html += '<div class="msg-time">' + esc(timeStr) + '</div>';
        } else {
          const msgIdx = state.msgRawTexts.length;
          state.msgRawTexts.push(t.text);
          html += '<div class="prose-assistant">' + renderMarkdown(t.text, state.codeBlocks) + '</div>';
          if (t.media && t.media.length && canCallLiveApi()) {
            html += '<div class="media-grid">';
            t.media.forEach(m => {
              html += '<button type="button" class="media-thumb" data-lightbox-url="' + esc(m.url) + '" data-lightbox-cap="' + esc(m.caption || m.name || "") + '">' +
                '<img data-media-url="' + esc(m.url) + '" alt="' + esc(m.caption || m.name || "Медиа") + '" loading="lazy">' +
                '<span class="media-thumb-cap">' + esc(m.caption || m.name || "") + '</span>' +
              '</button>';
            });
            html += '</div>';
          }
          html += '<div class="msg-actions">';
          html += '<button type="button" class="action-chip" data-copy-msg="' + msgIdx + '">Копировать</button>';
          if (t.text.length > 260) {
            html += '<button type="button" class="action-chip" data-open-reader="' + msgIdx + '">На весь экран</button>';
          }
          if (!canCallLiveApi() && isLastAssistant) {
            html += '<button type="button" class="action-chip" data-show-conv="' + esc(convKey(merged)) + '">Полный в TG</button>';
          }
          if (isLastAssistant && merged.status === "waiting") {
            html += '<button type="button" class="action-chip primary" data-confirm-reply="Да, подтверждаю, продолжай.">Подтвердить</button>';
            html += '<button type="button" class="action-chip" data-confirm-reply="Нет, отмена, не выполняй это действие.">Отмена</button>';
          }
          if (timeStr) html += '<span class="msg-time" style="margin-left:auto">' + esc(timeStr) + '</span>';
          html += '</div>';
        }
        html += '</div>';
      });
    }

    if (merged.status === "running") {
      const actText = (det && det.live_activity) || "Агент работает…";
      const elapsedSec = state.runningSinceTs ? Math.max(0, Math.floor((Date.now() - state.runningSinceTs) / 1000)) : 0;
      html += '<div class="typing-row" id="live-typing-row"><span class="dot ok pulse"></span><span>' + esc(actText) + '</span>' +
        (elapsedSec > 0 ? '<span class="typing-sub" id="live-typing-sec">· ' + elapsedSec + 'с</span>' : '<span class="typing-sub" id="live-typing-sec"></span>') +
      '</div>';
    }
    const prevScrollTop = chatCanvas.scrollTop;
    const wasFullForThisConv = msgsEl.dataset.convId === state.activeConvId && msgsEl.dataset.hasDetail === "1";
    const hasFullDetail = Boolean(det && Array.isArray(det.turns) && det.turns.length);
    msgsEl.innerHTML = html;
    msgsEl.renderKey = key;
    msgsEl.dataset.convId = state.activeConvId || "";
    msgsEl.dataset.hasDetail = hasFullDetail ? "1" : "0";
    if (canCallLiveApi()) hydrateThreadMedia(msgsEl);
    if (state.pendingInitialScroll || (!wasFullForThisConv && hasFullDetail)) {
      if (!userTouchedCanvas) scrollToLatestMessage(false);
    } else if (wasFullForThisConv && prevScrollTop > 0 && Math.abs(chatCanvas.scrollTop - prevScrollTop) > 4) {
      chatCanvas.scrollTop = prevScrollTop;
    }
    updateJumpButton();
  }

  function renderSidebar(){
    const d = state.data || {};
    const convs = d.conversations || [];
    const projects = d.projects || [];

    const stCounts = {
      unread: convs.filter(c => isConvUnread(c)).length,
      running: convs.filter(c => Panel.status(c.status) === "running").length,
      waiting: convs.filter(c => Panel.status(c.status) === "waiting").length,
      error: convs.filter(c => Panel.status(c.status) === "error").length
    };
    const stLabels = {all:"Все",unread:"Новые",running:"В работе",waiting:"Ждут",done:"Готово",error:"Ошибки"};
    elements("[data-sb-filter]").forEach(b => {
      const fk = b.dataset.sbFilter || "all";
      b.setAttribute("aria-pressed", fk === state.sidebarFilter ? "true" : "false");
      const cnt = stCounts[fk] || 0;
      const next = esc(stLabels[fk] || b.textContent) + (cnt > 0 ? ' <span class="pill-cnt">' + cnt + '</span>' : "");
      if (b.innerHTML !== next) b.innerHTML = next;
    });

    const counts = Object.create(null);
    convs.forEach(c => {
      const k = c.project_key || "general";
      counts[k] = (counts[k] || 0) + 1;
    });
    const projBar = document.getElementById("sidebar-proj-pills");
    const activeProjects = projects.filter(p => (counts[p.key] || 0) > 0 || p.key === state.sidebarProject);
    const onlyGeneric = activeProjects.length <= 1 && (!activeProjects.length || activeProjects[0].key === "general") && state.sidebarProject === "all";
    projBar.classList.toggle("hidden", onlyGeneric);
    putHtml(projBar,
      '<button type="button" class="pill" data-sb-proj="all" aria-pressed="' + (state.sidebarProject === "all" ? "true" : "false") + '">Все папки</button>' +
      activeProjects.map(p =>
        '<button type="button" class="pill" data-sb-proj="' + esc(p.key) + '" aria-pressed="' + (state.sidebarProject === p.key ? "true" : "false") + '">' +
        '<span class="folder-swatch '+tone(p.key)+'"></span><span class="pill-label">'+esc(p.label)+'</span>'+ (counts[p.key] ? ' · ' + counts[p.key] : '') + '</button>'
      ).join(""));

    const projNewBtn = document.getElementById("sidebar-new-in-proj");
    if (state.sidebarProject !== "all") {
      projNewBtn.classList.remove("hidden");
      projNewBtn.textContent = "＋ Новый чат в «" + findProjectLabel(state.sidebarProject) + "»";
    } else {
      projNewBtn.classList.add("hidden");
    }

    const filtered=convs.filter(c=>Panel.matches(c,state.search,state.sidebarFilter,state.sidebarProject,isConvUnread(c)));
    el("matches").textContent="Найдено чатов — "+filtered.length;
    const listEl = document.getElementById("tasks-list");
    if (!filtered.length) {
      if (!convs.length) {
        listEl.renderKey=""; listEl.innerHTML =
          '<div class="empty"><div>Чаты не загружены</div>' +
          '<button type="button" class="btn primary sm" data-quick-action="refresh_app">Обновить</button></div>';
      } else {
        listEl.renderKey=""; listEl.innerHTML = '<div class="empty">Нет подходящих чатов<button class="btn" id="clear-filters">Сбросить фильтры</button></div>';
      }
      return;
    }

    const pinned = [];
    const active = [];
    const history = [];
    filtered.forEach(c => {
      if (c.pinned || c.is_main) pinned.push(c);
      else if (c.status === "running" || c.status === "waiting" || isConvUnread(c)) active.push(c);
      else history.push(c);
    });


    let html = "";
    if (pinned.length) {
      html += '<div class="drawer-group"><div class="drawer-group-title"><span>Закреплённые</span><span>' + pinned.length + '</span></div>' +
        '<div class="list-box">' + pinned.map(c => renderConvRowHtml(c)).join("") + '</div></div>';
    }
    if (active.length) {
      html += '<div class="drawer-group"><div class="drawer-group-title"><span>В работе и новые</span><span>' + active.length + '</span></div>' +
        '<div class="list-box">' + active.map(c => renderConvRowHtml(c)).join("") + '</div></div>';
    }
    if (history.length) {
      html += '<div class="drawer-group"><div class="drawer-group-title"><span>История</span><span>' + history.length + '</span></div>' +
        '<div class="list-box">' + history.map(c => renderConvRowHtml(c)).join("") + '</div></div>';
    }
    putHtml(listEl,html);
  }

  function renderProjectsSheet(){
    const d = state.data || {};
    const convs = d.conversations || [];
    const projects = d.projects || [];
    const counts = Object.create(null);
    convs.forEach(c => {
      const k = c.project_key || "general";
      counts[k] = (counts[k] || 0) + 1;
    });
    const folderSvg = '<svg class="proj-ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
    const query=Panel.normalize(field("project-search").value);
    const sorted = projects.filter(p=>Panel.normalize(p.label+" "+p.key).includes(query)).sort((a, b) => (counts[b.key] || 0) - (counts[a.key] || 0));
    const box = document.getElementById("projects-list-box");
    putHtml(box,sorted.map(p => {
      const n = counts[p.key] || 0;
      return '<div class="proj-row">' +
        '<button type="button" class="proj-main" data-filter-proj="' + esc(p.key) + '">' +
          '<span class="proj-tint '+tone(p.key)+'">'+folderSvg+'</span>'+
          '<span class="proj-name">' + esc(p.label) + '</span>' +
        '</button>' +
        '<span class="muted">' + n + '</span>' +
        '<button type="button" class="pill" data-compose-proj="' + esc(p.key) + '" aria-label="Новый чат · ' + esc(p.label) + '">＋ Чат</button>' +
      '</div>';
    }).join("") || '<div class="empty">Нет проектов</div>');
  }

  function renderWorkStatus(ws){
    const hasWs = Boolean(ws && ws.plain);
    document.getElementById("ws-empty").classList.toggle("hidden", hasWs);
    document.getElementById("ws-content").classList.toggle("hidden", !hasWs);
    const navDot = document.getElementById("nav-work-dot");
    if (navDot) navDot.classList.toggle("hidden", !hasWs);
    el("btn-copy-ws").classList.toggle("hidden",!hasWs);
    if (!hasWs) return;
    document.getElementById("ws-meta").textContent = [ws.updated_label, ws.machine].filter(Boolean).join(" · ") || "Актуальный статус";
    document.getElementById("ws-body").textContent = ws.plain;
  }

  function renderComposerTarget(){
    const pill = document.getElementById("compose-dest-pill");
    const clearBtn = document.getElementById("compose-dest-clear");
    const input = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
    const folderIco = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
    if (state.activeConvId) {
      const conv = findConv(state.activeConvId) || state.activeConvDetail;
      const chatIco = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
      pill.innerHTML = chatIco + '<span>' + esc((conv && conv.title) || "Чат") + '</span>';
      clearBtn.classList.remove("hidden");
      input.placeholder = "Ответить в этот чат…";
    } else if (state.composeProject) {
      pill.innerHTML = folderIco + '<span>' + esc(findProjectLabel(state.composeProject)) + '</span>';
      clearBtn.classList.remove("hidden");
      input.placeholder = "Задача в «" + findProjectLabel(state.composeProject) + "»…";
    } else {
      pill.innerHTML = folderIco + '<span>Проект: Авто</span>';
      clearBtn.classList.add("hidden");
      input.placeholder = "Написать задачу Antigravity…";
    }
  }

  function setSegValue(id, val){
    const el = document.getElementById(id);
    if (!el) return;
    el.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", b.dataset.val === val ? "true" : "false"));
  }
  function setSwitch(id, checked){
    const el = document.getElementById(id);
    if (el) el.setAttribute("aria-checked", checked ? "true" : "false");
  }
  function getSegValue(id){
    const active = /** @type {HTMLButtonElement} */ (document.querySelector("#" + id + ' button[aria-pressed="true"]'));
    return active ? active.dataset.val : "";
  }
  function getSwitch(id){
    const el = document.getElementById(id);
    return Boolean(el && el.getAttribute("aria-checked") === "true");
  }
  function setPair(rangeId, numId, val){
    const r = field(rangeId);
    const n = field(numId);
    if (r) r.value = String(val);
    if (n) n.value = String(val);
  }

  function syncPresetButtons(presetKey){
    const active = String(presetKey || "");
    elements("[data-preset]").forEach(b => {
      b.setAttribute("aria-pressed", active && b.dataset.preset === active ? "true" : "false");
    });
  }

  function hydrateSettingsControls(st){
    syncPresetButtons(st.preset || "");
    setSegValue("set-notify", st.notify_mode || "muted");
    setSegValue("set-digest", st.digest_mode || "brief");
    setSegValue("set-routing", st.routing_mode || "triage");
    setSegValue("set-model", st.default_model || "pro");
    setSwitch("sw-away", st.away_only_desktop_alerts !== false);
    setSwitch("sw-quiet", Boolean(st.quiet_mode));
    setSwitch("sw-overnight", Boolean(st.overnight_delivery_enabled));
    setSwitch("sw-errors", st.notify_important_errors !== false);
    setSwitch("sw-media", st.auto_send_generated_media !== false);
    setPair("rng-away", "num-away", st.away_idle_minutes != null ? st.away_idle_minutes : 10);
    setPair("rng-prune", "num-prune", st.auto_prune_max_messages != null ? st.auto_prune_max_messages : 16);
    setPair("rng-thresh", "num-thresh", st.auto_continue_threshold != null ? st.auto_continue_threshold : 2.4);
  }

  function collectSettingsPatch(){
    const prune = parseInt(field("num-prune").value, 10);
    const thresh = parseFloat(field("num-thresh").value);
    const awayMin = parseInt(field("num-away").value, 10);
    return {
      notify_mode: getSegValue("set-notify") || "muted",
      digest_mode: getSegValue("set-digest") || "brief",
      routing_mode: getSegValue("set-routing") || "triage",
      default_model: getSegValue("set-model") || "pro",
      away_only_desktop_alerts: getSwitch("sw-away"),
      away_idle_minutes: Number.isFinite(awayMin) ? awayMin : 10,
      quiet_mode: getSwitch("sw-quiet"),
      overnight_delivery_enabled: getSwitch("sw-overnight"),
      notify_important_errors: getSwitch("sw-errors"),
      auto_send_generated_media: getSwitch("sw-media"),
      auto_prune_max_messages: Number.isFinite(prune) ? prune : 16,
      auto_continue_threshold: Number.isFinite(thresh) ? thresh : 2.4
    };
  }

  function render(){
    const d = state.data;
    if(state.authDenied){updateConnection();return;}
    if (d) {
      const vf = document.getElementById("ver-footer");
      if (vf) vf.textContent = "v" + (d.version || state.version) + " · " + (d.machine || "Bridge");
    }
    renderTopHeader();
    renderComposerTarget();

    const homeEl = document.getElementById("home-view");
    const threadEl = document.getElementById("thread-view");
    const inThread = Boolean(state.activeConvId);
    homeEl.classList.toggle("hidden", inThread);
    threadEl.classList.toggle("hidden", !inThread);

    if (d) {
      if (inThread) renderChatThread();
      else renderHomeView();
      renderSidebar();
      renderProjectsSheet();
      renderWorkStatus(d.work_status || null);
      if (!state.settingsDirty) hydrateSettingsControls(d.settings || {});
    }
    updateSendEnabled();
    syncBackButton();
  }

  let refreshInFlight = false, refreshQueued = false;
  async function refreshState(silent){
    if(ac.signal.aborted || state.authDenied || (canCallLiveApi() && !navigator.onLine))return;
    if (refreshInFlight) { refreshQueued = true; return; }
    if (canCallLiveApi()) {
      refreshInFlight = true;
      try {
        const writesAtStart=settingsVersion;
        const nextData = await apiFetch("/api/state");
        if (state.authDenied || ac.signal.aborted) return;
        disconnected=false;
        if(writesAtStart!==settingsVersion && state.data)nextData.settings=state.data.settings;
        const hadBaseline = Object.keys(state.seen).length > 0;
        if (!hadBaseline && Array.isArray(nextData.conversations)) {
          nextData.conversations.forEach(c => {
            const k = convKey(c);
            if (k) state.seen[Panel.hash(k)] = convSig(c);
          });
          saveSeenMap(state.seen);
        }
        state.data = nextData;
        state.mode = "live";

        if (!state.deepLinkApplied && initialConvParam) {
          state.deepLinkApplied = true;
          const match = findConv(initialConvParam);
          if (match) {
            await openConversation(convKey(match), { forceScroll: true });
            return;
          }
        }

        if (state.activeConvId) {
          const wasNearBottom = isNearBottom();
          const prevStep = (state.activeConvDetail && state.activeConvDetail.last_reply_step) || 0;
          const prevTurnsLen = (state.activeConvDetail && Array.isArray(state.activeConvDetail.turns)) ? state.activeConvDetail.turns.length : 0;
          try {
            const version = viewVersion,ticket=++detailEpoch;
            const nextDet = await fetchDetail(state.activeConvId, state.loadedAllConvId === state.activeConvId);
            if (version !== viewVersion || ticket!==detailEpoch) return;
            state.activeConvDetail = nextDet;
            if (nextDet.status === "running" && !state.runningSinceTs) state.runningSinceTs = Date.now();
            if (nextDet.status !== "running") state.runningSinceTs = 0;
            markConvSeen(nextDet);

            // Auto-follow single dispatched target chat if user just sent a triage message from Mini App
            if (state.autoFollowTriageId && state.autoFollowTriageId === state.activeConvId &&
                Array.isArray(nextDet.dispatched_children) && nextDet.dispatched_children.length === 1) {
              const targetChild = nextDet.dispatched_children[0];
              state.autoFollowTriageId = "";
                showToast("Передано в «" + (targetChild.title || "чат") + "»");
              await openConversation(targetChild.id || targetChild.short_id, { forceScroll: true });
              return;
            }

            const newReplyArrived = (nextDet.last_reply_step > prevStep && prevStep > 0) ||
              (Array.isArray(nextDet.turns) && nextDet.turns.length > prevTurnsLen && prevTurnsLen > 0);
            render();
            if (newReplyArrived) {
              haptic("success");
              if (wasNearBottom) scrollToLatestMessage(true);
              else { state.pendingNewReplyInActive = true; updateJumpButton(); }
            }
          } catch{
            render();
          }
        } else {
          render();
        }
        if (!silent) showToast("Обновлено");
        return;
      } catch{
        disconnected=true;
        updateConnection();
        if (!silent && !ac.signal.aborted) showToast("Обновить не удалось");
        return;
      } finally {
        refreshInFlight = false;
        if (refreshQueued && !ac.signal.aborted && !state.authDenied) {
          refreshQueued = false;
          queueMicrotask(() => refreshState(true));
        }
      }
    }

    const snap = await decodeUrlSnapshot();
    if (snap) {
      state.data = snap;
      if (Object.keys(state.seen).length === 0) {
        (snap.conversations || []).forEach(c => {
          const k = convKey(c);
          if (k) state.seen[Panel.hash(k)] = convSig(c);
        });
        saveSeenMap(state.seen);
      }
    } else if (!state.data) {
      state.data = {
        version: state.version,
        machine: "Antigravity",
        settings: { preset: "passive", notify_mode: "muted", digest_mode: "brief", routing_mode: "triage", default_model: "pro", away_only_desktop_alerts: true, away_idle_minutes: 10 },
        projects: [
          {key:"developer",label:"Developer"},
          {key:"creative",label:"Creative-Radar"},
          {key:"agents",label:"Agent-Architect"},
          {key:"weave",label:"Weave-Studio"},
          {key:"video",label:"Seedance-Prompts"},
          {key:"image",label:"Image-Prompt-Director"},
          {key:"audio",label:"Audio-Prompt-Director"},
          {key:"inbox",label:"Inbox-Status"},
          {key:"timings",label:"Project-Timings"},
          {key:"research",label:"Research-for-Agents"},
          {key:"general",label:"Общее"}
        ],
        conversations: []
      };
    }
    if(!state.deepLinkApplied && initialConvParam && findConv(initialConvParam)){
      state.deepLinkApplied=true;
      await openConversation(convKey(findConv(initialConvParam)),{forceScroll:true});
      return;
    }
    render();
  }

  // ---- Real-Time Server-Sent Events via authenticated fetch ReadableStream ----
  let sseRunning = false;
  function sleepAbortable(ms){
    return new Promise(resolve => {
      if (ac.signal.aborted) { resolve(); return; }
      const onAbort = () => { clearTimeout(tm); resolve(); };
      const tm = setTimeout(() => { ac.signal.removeEventListener("abort", onAbort); resolve(); }, ms);
      ac.signal.addEventListener("abort", onAbort, { once: true });
    });
  }
  async function connectLiveStream(){
    if (!canCallLiveApi() || sseRunning || !navigator.onLine || state.authDenied) return;
    sseRunning = true;
    let retryMs = 1500;
    while (!ac.signal.aborted && !state.authDenied && navigator.onLine) {
      let reader = null;
      try {
        streamController=new AbortController();
        const resp = await fetch(apiUrl("/api/events"), {
          ...fetchPolicy,
          headers: buildAuthHeaders({"Accept": "text/event-stream"}),
          signal: streamController.signal
        });
        if (resp.status === 401 || resp.status === 403) {
          state.sseConnected = false;
          denyAccess();
          break;
        }
        if (!resp.ok || !resp.body || !resp.headers.get("content-type")?.includes("text/event-stream")) throw new Error("SSE " + resp.status);
        state.sseConnected = true;
        renderTopHeader();

        reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (!ac.signal.aborted && !state.authDenied && navigator.onLine) {
          const { value, done } = await reader.read();
          if (done) break;
          retryMs = 1500;
          buf += decoder.decode(value, { stream: true });
          if (buf.length > 524288) {
            buf = buf.slice(-65536);
          }
          const frames = buf.split(/\r?\n\r?\n/);
          buf = frames.pop() || "";
          for (const frame of frames) {
            const dataLine = frame.split(/\r?\n/).find(l => l.startsWith("data:"));
            if (!dataLine) continue;
            try {
              const evt = JSON.parse(dataLine.slice(5).trim());
              if (state.authDenied || ac.signal.aborted) break;
              if (evt && evt.type === "reply" && evt.conv_id && evt.conv_id !== state.activeConvId) {
                showLiveBanner(evt.conv_id, evt.title, evt.preview);
              }
              if (evt && evt.type === "triage_dispatched" && state.autoFollowTriageId &&
                  evt.triage_conv_id === state.autoFollowTriageId && Array.isArray(evt.children) && evt.children.length === 1) {
                state.autoFollowTriageId = "";
                const ch = evt.children[0];
                showToast("Передано в «" + (ch.title || "чат") + "»");
                const version=viewVersion;
                await refreshState(true);
                if (version!==viewVersion || state.authDenied) continue;
                await openConversation(ch.id || ch.short_id, { forceScroll: true });
                continue;
              }
              refreshState(true);
            } catch{}
          }
        }
      } catch{
        state.sseConnected = false;
        renderTopHeader();
      } finally {
        state.sseConnected = false;
        renderTopHeader();
        if (reader) {
          try { await reader.cancel(); } catch{}
        }
      }
      if (ac.signal.aborted || state.authDenied || !navigator.onLine) break;
      await sleepAbortable(retryMs);
      retryMs = Math.min(12000, retryMs * 1.6);
    }
    sseRunning = false;
  }

  function autoGrowInput(){
    const el = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(132, Math.max(24, el.scrollHeight)) + "px";
    updateSendEnabled();
  }
  function updateSendEnabled(){
    const el = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
    const btn = /** @type {HTMLButtonElement} */ (document.getElementById("btn-send"));
    const hasReadyAttach = pendingAttachments.some(a => a.status === "ready");
    const hasUploading = pendingAttachments.some(a => a.status === "uploading");
    if (btn && el) btn.disabled = submitting || hasUploading || (!el.value.trim() && !hasReadyAttach) || !navigator.onLine || state.authDenied;
  }

  /** @param {File} file */
  async function uploadAttachmentFile(file){
    if (!file || state.authDenied) return;
    if (!canCallLiveApi()) {
      showToast("Вложения работают в живом режиме — отправь файл прямо в чат бота");
      return;
    }
    if (!navigator.onLine) {
      showToast("Нет сети");
      return;
    }
    if (pendingAttachments.length >= 5) {
      showToast("Максимум 5 файлов за сообщение");
      return;
    }
    if (!file.size) {
      showToast("Пустой файл не прикреплён");
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast("Файл больше 15 МБ");
      return;
    }
    const isImg = Boolean((file.type && file.type.startsWith("image/")) || /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name || ""));
    const fallbackName = isImg ? ("screenshot-" + new Date().toISOString().slice(11, 19).replace(/:/g, "") + ".png") : "file.bin";
    const localId = "att_" + (++attachSeq);
    const previewUrl = (isImg && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") ? URL.createObjectURL(file) : "";
    const item = { localId, id: "", name: file.name || fallbackName, size: file.size, kind: isImg ? "image" : "file", previewUrl, status: "uploading" };
    pendingAttachments.push(item);
    renderAttachStrip();
    updateSendEnabled();
    try {
      const headers = buildAuthHeaders({
        "Content-Type": file.type || "application/octet-stream",
        "X-Filename": encodeURIComponent(item.name)
      });
      const resp = await fetch(apiUrl("/api/upload"), { ...fetchPolicy, method: "POST", headers, body: file, signal: ac.signal });
      if (resp.status === 401 || resp.status === 403) { denyAccess(); throw Error("Откройте панель из бота"); }
      const data = await resp.json().catch(() => null);
      if (state.authDenied) throw Error("Откройте панель из бота");
      if (!resp.ok || !Panel.record(data) || !data.ok || typeof data.id !== "string" || !data.id) {
        throw Error("Не удалось загрузить файл");
      }
      if (!pendingAttachments.includes(item)) return;
      item.id = data.id;
      if (typeof data.name === "string" && data.name) item.name = data.name;
      if (typeof data.kind === "string" && data.kind) item.kind = data.kind;
      item.status = "ready";
      haptic("select");
      renderAttachStrip();
    } catch(err){
      const idx = pendingAttachments.indexOf(item);
      if (idx !== -1) pendingAttachments.splice(idx, 1);
      revokeAttachPreview(item);
      renderAttachStrip();
      if (!ac.signal.aborted) showToast(err instanceof Error ? err.message : "Ошибка загрузки файла");
    } finally {
      updateSendEnabled();
    }
  }

  /** @param {FileList|File[]|null} fileList */
  function handleIncomingFiles(fileList){
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    if (!canCallLiveApi()) {
      showToast("Вложения работают в живом режиме — отправь файл прямо в чат бота");
      return;
    }
    const freeSlots = Math.max(0, 5 - pendingAttachments.length);
    if (!freeSlots) {
      showToast("Максимум 5 файлов за сообщение");
      return;
    }
    if (files.length > freeSlots) showToast("Добавлены первые " + freeSlots + " из " + files.length);
    files.slice(0, freeSlots).forEach(f => uploadAttachmentFile(f));
  }

  async function submitComposer(overrideText){
    const input = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
    const prompt = String(overrideText != null ? overrideText : input.value).trim();
    const attached = overrideText == null ? pendingAttachments.filter(a => a.status === "ready" && a.id) : [];
    const uploading = overrideText == null && pendingAttachments.some(a => a.status === "uploading");
    if (uploading || (!prompt && !attached.length) || submitting || state.authDenied) return;
    const key = draftKey(), original = input.value;
    /** @type {Record<string,unknown>} */
    let payload;
    if (state.activeConvId) {
      payload = { action: "followup", conv_id: state.activeConvId, prompt };
    } else if (state.composeProject) {
      payload = { action: "new_task", project: state.composeProject, prompt };
    } else {
      payload = { action: "triage", prompt };
    }
    if (attached.length) payload.attachments = attached.map(a => a.id);

    haptic("impact");
    submitting = true;
    input.closest(".composer-pill").setAttribute("aria-busy", "true");
    updateSendEnabled();
    try {
      const res = await sendViaTelegramOrApi(payload);
      if (overrideText == null) {
        if (drafts.get(key) === original) drafts.delete(key);
        if (key === draftKey() && input.value === original) { input.value = ""; autoGrowInput(); }
        if (attached.length) {
          const sentIds = new Set(attached.map(a => a.localId));
          for (let i = pendingAttachments.length - 1; i >= 0; i--) {
            if (sentIds.has(pendingAttachments[i].localId)) {
              revokeAttachPreview(pendingAttachments[i]);
              pendingAttachments.splice(i, 1);
            }
          }
          renderAttachStrip();
        }
      }
      showToast("Отправлено");
      if (canCallLiveApi()) {
        if (key === draftKey() && !state.activeConvId && res && res.conv_id) {
          await openConversation(res.conv_id, { forceScroll: true });
          if (payload.action === "triage" && state.activeConvId === res.conv_id) state.autoFollowTriageId = res.conv_id;
        }
        refreshState(true);
      }
    } catch(err){
      showToast(err instanceof Error ? err.message : "Ошибка отправки");
    } finally {
      submitting = false;
      input.closest(".composer-pill").removeAttribute("aria-busy");
      updateSendEnabled();
    }
  }

  let speechRec = null;
  function toggleVoiceDictation(){
    const btn = document.getElementById("btn-mic");
    const input = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      input.focus();
      showToast("Нажми микрофон на клавиатуре телефона");
      return;
    }
    if (state.recording && speechRec) {
      try { speechRec.stop(); } catch{}
      state.recording = false;
      btn.classList.remove("recording");
      return;
    }
    try {
      speechRec = new SR();
      const session=speechRec;
      speechRec.lang = "ru-RU";
      speechRec.interimResults = true;
      speechRec.continuous = false;
      const baseText = input.value.trim();
      speechRec.onstart = () => {
        if(session!==speechRec)return;
        state.recording = true;
        btn.classList.add("recording");
        haptic("impact");
        showToast("Слушаю…");
      };
      speechRec.onresult = ev => {
        if(session!==speechRec)return;
        let transcript = "";
        for (let i = 0; i < ev.results.length; i++) transcript += ev.results[i][0].transcript;
        input.value = (baseText ? baseText + " " : "") + transcript.trim();
        autoGrowInput();
      };
      speechRec.onerror = () => {
        if(session!==speechRec)return;
        state.recording = false;
        btn.classList.remove("recording");
        input.focus();
        showToast("Нажми микрофон на клавиатуре телефона");
      };
      speechRec.onend = () => {
        if(session!==speechRec)return;
        state.recording = false;
        btn.classList.remove("recording");
      };
      speechRec.start();
    } catch{
      state.recording = false;
      btn.classList.remove("recording");
      input.focus();
      showToast("Нажми микрофон на клавиатуре телефона");
    }
  }

  // Swipe gestures for sidebar drawer
  let touchStartX = 0, touchStartY = 0, touchCanOpen = false, touchInSidebar = false;
  let pull=false, pullReady=false, swipeTab=-1, swipeGallery=false;
  function resetPull(){
    pull=pullReady=swipeGallery=false;
    swipeTab=-1;
    el("pull-hint").classList.add("hidden");
    chatCanvas.style.removeProperty("transform");
    chatCanvas.classList.remove("pulling");
  }
  document.addEventListener("touchcancel",resetPull,sig);
  document.addEventListener("touchmove",e=>{
    if(!pull || e.touches.length!==1)return;
    const dx=e.touches[0].clientX-touchStartX,dy=e.touches[0].clientY-touchStartY;
    if(dy<-3 || chatCanvas.scrollTop>0 || Math.abs(dx)>Math.abs(dy)+8){resetPull();return;}
    if(dy<5)return;
    if(e.cancelable)e.preventDefault();
    const ready=dy>=78;
    if(ready&&!pullReady)haptic("select");
    pullReady=ready;
    const hint=el("pull-hint");
    hint.classList.remove("hidden");
    hint.textContent=ready?"Отпустите для обновления":"Потяните вниз";
    if(!reduced()){
      chatCanvas.classList.add("pulling");
      chatCanvas.style.transform="translate3d(0,"+Math.min(62,dy*.48)+"px,0)";
    }
  },{...sig,passive:false});
  function resetSwipe(){ touchCanOpen = touchInSidebar = false; }
  document.addEventListener("touchcancel", resetSwipe, sig);
  document.addEventListener("touchstart", e => {
    resetSwipe();resetPull();
    if (!e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    const inHScroll = Boolean(closest(e,".h-scroll,.table-wrap,pre,input,textarea,select,video,.media-thumb,[contenteditable]"));
    if(inHScroll || window.getSelection()?.isCollapsed===false)return;
    pull=!anyDialogOpen() && !!closest(e,"#chat-canvas") && chatCanvas.scrollTop<=0 && !refreshInFlight;
    if(closest(e,".sheet-body")&&!closest(e,".setting-ctrl"))swipeTab=tabs.findIndex(d=>d.open);
    swipeGallery=lightboxDialog.open && !!closest(e,".lightbox-stage:not(.zoomed)");
    touchCanOpen = !anyDialogOpen() && !inHScroll && touchStartX >= 8 && touchStartX <= (window.innerWidth * 0.55);
    touchInSidebar = Boolean(sidebarDialog && sidebarDialog.open && !inHScroll);
  }, { passive: true, signal: ac.signal });

  document.addEventListener("touchend", e => {
    if (!e.changedTouches || !e.changedTouches.length) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;
    const shouldRefresh=pullReady && dy>=78 && dy>Math.abs(dx)*1.6 && chatCanvas.scrollTop<=0 && !anyDialogOpen();
    const tab=swipeTab,mediaSwipe=swipeGallery;
    resetPull();
    if(shouldRefresh){resetSwipe();refreshPanel();return;}
    if (Math.abs(dx) < 58 || Math.abs(dx) < Math.abs(dy) * 1.65) {
      touchCanOpen = false;
      touchInSidebar = false;
      return;
    }
    if(mediaSwipe && lightboxDialog.open){showMedia(mediaIndex+(dx<0?1:-1));}
    else if(tab>0 && tabs[tab].open && tabs[tab+(dx<0?1:-1)]){
      haptic("select");openDialog(tabs[tab+(dx<0?1:-1)]);
    }else if (touchCanOpen && dx > 58) {
      haptic("select");
      openDialog(sidebarDialog);
    } else if (touchInSidebar && dx < -58) {
      haptic("select");
      closeAllDialogs(null);
    }
    touchCanOpen = false;
    touchInSidebar = false;
  }, { passive: true, signal: ac.signal });

  // Live banner actions
  document.getElementById("live-banner-body").addEventListener("click", () => {
    if (bannerConvId) openConversation(bannerConvId, { forceScroll: true });
  }, sig);
  document.getElementById("live-banner-open").addEventListener("click", () => {
    if (bannerConvId) openConversation(bannerConvId, { forceScroll: true });
  }, sig);

  // Navigation & controls
  document.getElementById("btn-sidebar").addEventListener("click", () => { haptic("select"); openDialog(sidebarDialog); }, sig);
  document.getElementById("nav-chats").addEventListener("click", () => { haptic("select"); openDialog(sidebarDialog); }, sig);
  document.getElementById("nav-projects").addEventListener("click", () => { haptic("select"); openDialog(sheetProjects); }, sig);
  document.getElementById("nav-work").addEventListener("click", () => { haptic("select"); openDialog(sheetWork); }, sig);
  document.getElementById("nav-settings").addEventListener("click", () => { haptic("select"); openDialog(sheetSettings); }, sig);
  document.getElementById("top-center-btn").addEventListener("click", () => {
    haptic("select");
    if (state.activeConvId) openDialog(sidebarDialog);
    else openDialog(sheetProjects);
  }, sig);

  document.getElementById("btn-new-chat").addEventListener("click", () => { haptic("select"); startNewChat("", false); }, sig);
  document.getElementById("sidebar-new-chat").addEventListener("click", () => { haptic("select"); startNewChat("", false); }, sig);
  document.getElementById("sidebar-new-in-proj").addEventListener("click", () => {
    haptic("select");
    startNewChat(state.sidebarProject === "all" ? "" : state.sidebarProject, false);
  }, sig);
  document.getElementById("sidebar-close").addEventListener("click", () => closeAllDialogs(null), sig);
  document.getElementById("projects-close").addEventListener("click", () => closeAllDialogs(null), sig);
  document.getElementById("work-close").addEventListener("click", () => closeAllDialogs(null), sig);
  document.getElementById("settings-close").addEventListener("click", () => closeAllDialogs(null), sig);
  document.getElementById("reader-close").addEventListener("click", () => closeAllDialogs(null), sig);
  let gallery = [], mediaIndex = 0, mediaRequest = 0;
  const fullImage = /** @type {HTMLImageElement} */ (document.getElementById("lightbox-img"));
  async function showMedia(index){
    if (!gallery.length) return;
    const seq = ++mediaRequest;
    mediaIndex = (index + gallery.length) % gallery.length;
    const item = gallery[mediaIndex].dataset;
    const cap = document.getElementById("lightbox-cap");
    cap.textContent = (mediaIndex+1) + "/" + gallery.length + " · " + (item.lightboxCap || "Изображение");
    fullImage.parentElement.classList.remove("zoomed");
    fullImage.parentElement.scrollTo(0,0);
    fullImage.setAttribute("aria-pressed","false");
    fullImage.removeAttribute("src");
    fullImage.alt = "Загрузка…";
    for (const id of ["media-prev","media-next"]) document.getElementById(id).hidden = gallery.length < 2;
    try {
      const url = await loadMediaBlobUrl(item.lightboxUrl);
      if (seq === mediaRequest && lightboxDialog.open) {
        fullImage.src = url;
        fullImage.alt = item.lightboxCap || "Предпросмотр";
      }
    } catch { if (seq === mediaRequest) fullImage.alt = "Не удалось открыть изображение"; }
  }
  lightboxDialog.addEventListener("close", () => { ++mediaRequest; gallery = []; fullImage.removeAttribute("src"); }, sig);
  fullImage.addEventListener("click", () => {
    const stage=fullImage.parentElement;
    const zoom=stage.classList.toggle("zoomed");
    fullImage.setAttribute("aria-pressed",String(zoom));
    if(zoom)stage.scrollTo((stage.scrollWidth-stage.clientWidth)/2,(stage.scrollHeight-stage.clientHeight)/2);
  }, sig);
  fullImage.addEventListener("keydown",e=>{
    if(e.code==="Space"||e.code==="Enter"){e.preventDefault();fullImage.click();}
  },sig);
  document.getElementById("media-prev").addEventListener("click", () => showMedia(mediaIndex-1), sig);
  document.getElementById("media-next").addEventListener("click", () => showMedia(mediaIndex+1), sig);
  lightboxDialog.addEventListener("keydown", e => {
    if (e.code === "ArrowRight") showMedia(mediaIndex+1);
    if (e.code === "ArrowLeft") showMedia(mediaIndex-1);
  }, sig);
  document.getElementById("lightbox-close").addEventListener("click", () => lightboxDialog.close(), sig);

  document.getElementById("reader-font-dec").addEventListener("click", () => { haptic("select"); applyReaderFontSize(state.readerSize - 1); }, sig);
  document.getElementById("reader-font-inc").addEventListener("click", () => { haptic("select"); applyReaderFontSize(state.readerSize + 1); }, sig);
  document.getElementById("reader-copy-btn").addEventListener("click", async () => {
    const ok = await copyPlainText(state.readerRawText);
    haptic("select");
    showToast(ok ? "Скопировано целиком" : "Не удалось скопировать");
  }, sig);

  document.getElementById("compose-dest-pill").addEventListener("click", () => {
    haptic("select");
    if (state.activeConvId) openDialog(sidebarDialog);
    else openDialog(sheetProjects);
  }, sig);
  document.getElementById("compose-dest-clear").addEventListener("click", () => {
    haptic("select");
    startNewChat("", false);
  }, sig);

  let manualBusy=false;
  async function refreshPanel(){
    if(manualBusy || state.authDenied || !navigator.onLine){
      updateConnection();return;
    }
    haptic("select");
    manualBusy=true;
    el("btn-refresh").setAttribute("aria-busy","true");
    try {
      if(canCallLiveApi()){
        await refreshState(false);
        connectLiveStream();
      } else if(inTelegram) {
        if(field("chat-input").value || drafts.size || state.settingsDirty){
          if(!window.confirm("Обновление закроет панель. Несохранённые черновики будут потеряны. Продолжить?"))return;
        }
        await sendViaTelegramOrApi({action:"refresh_app"});
        showToast("Запрошен новый снимок");
      } else {
        showToast("Обновите снимок в Telegram");
      }
    } catch {showToast("Откройте панель с клавиатуры бота");}
    finally {manualBusy=false;el("btn-refresh").removeAttribute("aria-busy");}
  }
  el("btn-refresh").addEventListener("click",refreshPanel,sig);
  el("retry").addEventListener("click",refreshPanel,sig);
  window.addEventListener("offline",()=>{
    streamController?.abort();
    state.sseConnected=false;
    updateConnection();
  },sig);
  window.addEventListener("online",()=>{
    updateConnection();
    if(canCallLiveApi()&&!state.authDenied){refreshState(true);connectLiveStream();}
  },sig);
  el("btn-theme").addEventListener("click",()=>{
    local.theme=state.theme==="dark"?"light":"dark";
    paintLocal();haptic("select");
  },sig);
  el("theme-mode").addEventListener("click",e=>{
    const mode=closest(e,"[data-val]")?.dataset.val;
    if(!mode)return;
    local.theme=mode;paintLocal();haptic("select");
  },sig);
  el("sw-compact").addEventListener("click",()=>{local.compact=!local.compact;paintLocal();haptic("select");},sig);
  el("sw-haptic").addEventListener("click",()=>{local.haptics=!local.haptics;paintLocal();haptic("select");},sig);
  el("reset-local").addEventListener("click",()=>{local={...localDefaults};paintLocal();haptic("select");},sig);
  function openSearch(){openDialog(sidebarDialog);field("search-input").focus({preventScroll:true});}
  el("focus-search").addEventListener("click",openSearch,sig);
  el("project-search").addEventListener("input",()=>{renderProjectsSheet();sheetProjects.querySelector(".sheet-body").scrollTop=0;},sig);
  function changedFilters(){
    el("tasks-list").scrollTop=0;
    renderSidebar();
    for(const bar of elements(".drawer-filters .h-scroll")){
      const selected=bar.querySelector('[aria-pressed="true"]');
      if(selected)selected.scrollIntoView({block:"nearest",inline:"nearest",behavior:reduced()?"auto":"smooth"});
    }
  }

  document.getElementById("btn-mic").addEventListener("click", toggleVoiceDictation, sig);
  document.getElementById("btn-send").addEventListener("click", () => submitComposer(), sig);
  const attachBtnEl = document.getElementById("btn-attach");
  const fileInputEl = field("file-input");
  const composerPillEl = document.getElementById("composer-pill");
  if (attachBtnEl && fileInputEl) {
    fileInputEl.addEventListener("click", e => {
      if (state.authDenied) { e.preventDefault(); return; }
      haptic("select");
      if (!canCallLiveApi()) {
        e.preventDefault();
        showToast("Вложения работают в живом режиме — отправь файл прямо в чат бота");
      }
    }, sig);
    fileInputEl.addEventListener("change", () => {
      if (fileInputEl.files && fileInputEl.files.length) handleIncomingFiles(fileInputEl.files);
      fileInputEl.value = "";
    }, sig);
  }
  document.addEventListener("paste", e => {
    if (state.authDenied || anyDialogOpen()) return;
    const cd = e.clipboardData;
    if (!cd) return;
    /** @type {File[]} */
    const files = [];
    if (cd.items && cd.items.length) {
      for (let i = 0; i < cd.items.length; i++) {
        if (cd.items[i].kind === "file") {
          const f = cd.items[i].getAsFile();
          if (f) files.push(f);
        }
      }
    } else if (cd.files && cd.files.length) {
      for (let i = 0; i < cd.files.length; i++) files.push(cd.files[i]);
    }
    if (!files.length) return;
    e.preventDefault();
    handleIncomingFiles(files);
  }, sig);
  if (composerPillEl) {
    let dragDepth = 0;
    composerPillEl.addEventListener("dragenter", e => {
      if (state.authDenied || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
      dragDepth++;
      composerPillEl.classList.add("drop-active");
    }, sig);
    composerPillEl.addEventListener("dragover", e => {
      if (state.authDenied || !e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }, sig);
    composerPillEl.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) composerPillEl.classList.remove("drop-active");
    }, sig);
    composerPillEl.addEventListener("drop", e => {
      dragDepth = 0;
      composerPillEl.classList.remove("drop-active");
      if (state.authDenied || !e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault();
      handleIncomingFiles(e.dataTransfer.files);
    }, sig);
  }

  const chatInput = /** @type {HTMLTextAreaElement} */ (document.getElementById("chat-input"));
  chatInput.addEventListener("input", autoGrowInput, sig);
  chatInput.addEventListener("focus", () => { setTimeout(syncViewportHeight, 120); }, sig);
  chatInput.addEventListener("blur", () => { setTimeout(syncViewportHeight, 120); }, sig);
  chatInput.addEventListener("keydown", e => {
    const isTouch = ("ontouchstart" in window) || (navigator.maxTouchPoints > 0);
    if ((e.code === "Enter" || e.code === "NumpadEnter" || (!e.code && e.key==="Enter")) && !e.repeat && !e.isComposing && e.keyCode !== 229 && !e.shiftKey && (!isTouch || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submitComposer();
    }
  }, sig);

  field("search-input").addEventListener("input", () => {
    state.search = field("search-input").value;
    changedFilters();
  }, sig);

  document.getElementById("btn-copy-ws").addEventListener("click", async () => {
    const ws = state.data && state.data.work_status;
    if (!ws || !ws.plain) { showToast("Нет статуса для копирования"); return; }
    const ok = await copyPlainText(ws.plain);
    haptic("impact");
    showToast(ok ? "Статус скопирован" : "Не удалось скопировать");
  }, sig);

  let readerBlocks=[];
  // Delegated interactions
  document.addEventListener("click", async e => {
    const extLink = closest(e,"[data-ext-link]");
    if (extLink && !Panel.safeLink(extLink.dataset.extLink)){ e.preventDefault();return; }
    if (extLink && inTelegram && tg && typeof tg.openLink === "function") {
      e.preventDefault();
      try { tg.openLink(extLink.dataset.extLink); } catch{ window.open(extLink.dataset.extLink, "_blank", "noopener"); }
      return;
    }

    const removeAttBtn = closest(e,"[data-remove-attach]");
    if (removeAttBtn) {
      const lid = removeAttBtn.dataset.removeAttach;
      const idx = pendingAttachments.findIndex(a => a.localId === lid);
      if (idx !== -1) {
        revokeAttachPreview(pendingAttachments[idx]);
        pendingAttachments.splice(idx, 1);
        renderAttachStrip();
        updateSendEnabled();
        haptic("select");
      }
      return;
    }

    const loadOlderBtn = /** @type {HTMLButtonElement|null} */ (closest(e,"[data-load-older]"));
    if (loadOlderBtn && state.activeConvId && canCallLiveApi()) {
      const targetId = state.activeConvId;
      const version = viewVersion;
      const ticket = ++detailEpoch;
      state.pendingInitialScroll = false;
      userTouchedCanvas = true;
      cancelPendingScroll();
      loadOlderBtn.disabled = true;
      loadOlderBtn.textContent = "Загружаю всю историю…";
      const prevHeight = chatCanvas.scrollHeight;
      const prevTop = chatCanvas.scrollTop;
      try {
        const detail = await fetchDetail(targetId, true);
        if (state.activeConvId === targetId && version === viewVersion && ticket === detailEpoch) {
          state.loadedAllConvId = targetId;
          state.activeConvDetail = detail;
          renderChatThread();
          const delta = chatCanvas.scrollHeight - prevHeight;
          if (delta > 0) chatCanvas.scrollTop = prevTop + delta;
        }
      } catch(err){
        if (version === viewVersion && ticket === detailEpoch) {
          loadOlderBtn.disabled = false;
          showToast("Не удалось загрузить историю: " + (err instanceof Error ? err.message : "ошибка"));
        }
      }
      return;
    }

    const openConvBtn = closest(e,"[data-open-conv]");
    if (openConvBtn) { openConversation(openConvBtn.dataset.openConv, { forceScroll: true }); return; }

    const copyCodeBtn = closest(e,"[data-copy-code]");
    if (copyCodeBtn) {
      const idx = parseInt(copyCodeBtn.dataset.copyCode, 10);
      const ok = await copyPlainText((sheetReader.open?readerBlocks:state.codeBlocks)[idx] || "");
      haptic("select");
      showToast(ok ? "Блок скопирован" : "Не удалось скопировать");
      return;
    }

    const copyMsgBtn = closest(e,"[data-copy-msg]");
    if (copyMsgBtn) {
      const idx = parseInt(copyMsgBtn.dataset.copyMsg, 10);
      const ok = await copyPlainText(state.msgRawTexts[idx] || "");
      haptic("select");
      showToast(ok ? "Сообщение скопировано" : "Не удалось скопировать");
      return;
    }

    const openReaderBtn = closest(e,"[data-open-reader]");
    if (openReaderBtn) {
      const idx = parseInt(openReaderBtn.dataset.openReader, 10);
      const raw = state.msgRawTexts[idx] || "";
      state.readerRawText = raw;
      const body = document.getElementById("reader-body");
      readerBlocks=[];
      body.scrollTop=0;
      body.innerHTML = '<div class="prose-assistant reader-content">' + renderMarkdown(raw, readerBlocks) + '</div>';
      const conv = findConv(state.activeConvId) || state.activeConvDetail;
      document.getElementById("sheet-reader-title").textContent = (conv && conv.title) || "Полное сообщение";
      haptic("select");
      openDialog(sheetReader);
      return;
    }

    const lbBtn = closest(e,"[data-lightbox-url]");
    if (lbBtn) {
      gallery = Array.from(elements("#thread-messages [data-lightbox-url]"));
      openDialog(lightboxDialog);
      showMedia(gallery.indexOf(lbBtn));
      return;
    }

    const home=closest(e,"[data-home-filter]");
    if(home){homeFilter=home.dataset.homeFilter;renderHomeView();chatCanvas.scrollTop=0;haptic("select");return;}
    if(closest(e,"#clear-filters")){
      state.sidebarProject=state.sidebarFilter="all";
      state.search=field("search-input").value="";
      changedFilters();return;
    }
    const sbFilter = closest(e,"[data-sb-filter]");
    if (sbFilter) {
      haptic("select");
      state.sidebarFilter = sbFilter.dataset.sbFilter;
      changedFilters();
      return;
    }
    const sbProj = closest(e,"[data-sb-proj]");
    if (sbProj) {
      haptic("select");
      state.sidebarProject = sbProj.dataset.sbProj;
      changedFilters();
      return;
    }
    const openSbFilter = closest(e,"[data-open-sidebar-filter]");
    if (openSbFilter) {
      haptic("select");
      state.sidebarFilter = openSbFilter.dataset.openSidebarFilter;
      state.sidebarProject = "all";
      state.search=field("search-input").value="";
      openDialog(sidebarDialog);
      changedFilters();
      return;
    }
    const compProj = closest(e,"[data-compose-proj]");
    if (compProj) {
      haptic("select");
      startNewChat(compProj.dataset.composeProj, false);
      return;
    }
    const filtProj = closest(e,"[data-filter-proj]");
    if (filtProj) {
      haptic("select");
      state.search = field("search-input").value = "";
      state.sidebarProject = filtProj.dataset.filterProj;
      state.sidebarFilter = "all";
      openDialog(sidebarDialog);
      changedFilters();
      return;
    }
    const openSheetBtn = closest(e,"[data-open-sheet]");
    if (openSheetBtn) {
      haptic("select");
      const target = openSheetBtn.dataset.openSheet;
      if (target === "work") openDialog(sheetWork);
      else if (target === "projects") openDialog(sheetProjects);
      else if (target === "settings") openDialog(sheetSettings);
      else if (target === "chats") openDialog(sidebarDialog);
      return;
    }
    const showConvBtn = closest(e,"[data-show-conv]");
    if (showConvBtn) {
      try {
        await sendViaTelegramOrApi({ action: "show_conv", conv_id: showConvBtn.dataset.showConv });
        showToast("Отправлено в Telegram");
      } catch(err){ showToast(err.message); }
      return;
    }
    const confirmBtn = closest(e,"[data-confirm-reply]");
    if (confirmBtn) { submitComposer(confirmBtn.dataset.confirmReply); return; }

    const qaBtn = closest(e,"[data-quick-action]");
    if (qaBtn) {
      const action = qaBtn.dataset.quickAction;
      if(action==="refresh_app"){await refreshPanel();return;}
      if(action==="clear_chat" || action==="reload"){
        el("confirm-title").textContent=action==="clear_chat"?"Очистить чат в Telegram?":"Перезапустить мост?";
        el("accept-action").onclick=async()=>{
          el("accept-action").onclick=null;
          actionDialog.close();
          try{await sendViaTelegramOrApi({action});showToast("Запрос отправлен");}catch{showToast("Не удалось выполнить действие");}
        };
        el("cancel-action").onclick=()=>actionDialog.close();
        actionDialog.showModal();
        return;
      }
      haptic("impact");
      try {
        await sendViaTelegramOrApi({ action });
        showToast(action === "clear_chat" ? "Очистка запущена" : "Выполнено");
      } catch(err){ showToast(err.message); }
      return;
    }
  }, sig);

  // Settings bindings
  function bindSeg(id){
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", e => {
      const btn = closest(e,"button[data-val]");
      if (!btn) return;
      haptic("select");
      setSegValue(id, btn.dataset.val);
      state.settingsDirty = true;
      if (!canCallLiveApi()) syncPresetButtons("");
      autoApplyIfLive();
    }, sig);
  }
  ["set-notify","set-digest","set-routing","set-model"].forEach(bindSeg);

  ["sw-away","sw-quiet","sw-overnight","sw-errors","sw-media"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", () => {
      haptic("select");
      setSwitch(id, !getSwitch(id));
      state.settingsDirty = true;
      if (!canCallLiveApi()) syncPresetButtons("");
      autoApplyIfLive();
    }, sig);
  });

  function bindRangeNum(rangeId, numId, defVal){
    const r = field(rangeId);
    const n = field(numId);
    if (!r || !n) return;
    r.addEventListener("input", () => { n.value = r.value; state.settingsDirty = true; if (!canCallLiveApi()) syncPresetButtons(""); }, sig);
    r.addEventListener("change", () => autoApplyIfLive(), sig);
    n.addEventListener("input",()=>{
      state.settingsDirty=true;
      if(n.value!==""&&n.validity.valid)r.value=n.value;
    },sig);
    function resetNumber(){
      r.value = String(defVal);
      n.value = String(defVal);
      state.settingsDirty = true;
      if (!canCallLiveApi()) syncPresetButtons("");
      showToast("Сброс: " + defVal);
      autoApplyIfLive();
    }
    r.addEventListener("dblclick",resetNumber,sig);
    document.querySelector('[data-reset-number="'+rangeId.slice(4)+'"]').addEventListener("click",resetNumber,sig);
    n.addEventListener("wheel", e => {
      if (document.activeElement === n) e.preventDefault();
    }, { passive: false, signal: ac.signal });
    n.required=true;
    n.addEventListener("change",()=>{
      if(!n.reportValidity())return;
      r.value=n.value;
      state.settingsDirty=true;syncPresetButtons("");autoApplyIfLive();
    },sig);
  }
  bindRangeNum("rng-away", "num-away", 10);
  bindRangeNum("rng-prune", "num-prune", 16);
  bindRangeNum("rng-thresh", "num-thresh", 2.4);

  elements("[data-preset]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const preset = btn.dataset.preset;
      haptic("impact");
      try {
        state.settingsDirty=true;
        const version = ++settingsVersion;
        const apply = () => sendViaTelegramOrApi({ action: "set_preset", preset });
        settingsQueue = settingsQueue.then(apply, apply);
        await settingsQueue;
        if (version !== settingsVersion) return;
        ++settingsVersion; // Ignore polls started while the preset was in flight.
        state.settingsDirty = false;
        importedDraft=false;
        el("settings-note").textContent="";
        syncPresetButtons(preset);
        showToast("Пресет применён");
        if (canCallLiveApi()) refreshState(true);
      } catch(err){ showToast(err.message); }
    }, sig);
  });

  /** @type {Promise<unknown>} */
  let settingsQueue = Promise.resolve();
  let settingsVersion = 0;
  function validControls(){
    const invalid=sheetSettings.querySelector("input:invalid");
    if (invalid instanceof HTMLInputElement){
      const section=invalid.closest("details");
      if(section)section.open=true;
      invalid.focus();invalid.reportValidity();return false;
    }
    return true;
  }
  async function autoApplyIfLive(explicit=false){
    if (!canCallLiveApi() || (!explicit && importedDraft) || !validControls()) return;
    try {
      const version = ++settingsVersion, patch = Panel.patch(collectSettingsPatch());
      const save = () => apiFetch("/api/settings", { method:"POST", body: JSON.stringify({patch}) });
      settingsQueue = settingsQueue.then(save, save);
      const res = /** @type {{settings?: Record<string,unknown>}} */ (await settingsQueue);
      if (version !== settingsVersion) return;
      ++settingsVersion; // Invalidate pre-commit reads, including those started after enqueue.
      if (state.data && res.settings) {
        state.data.settings = res.settings;
        syncPresetButtons(res.settings.preset || "");
      }
      state.settingsDirty = false;
      importedDraft=false;
      el("settings-note").textContent="";
      showToast("Сохранено");
    } catch(err){ showToast(err.message); }
  }

  document.getElementById("btn-apply-tg-settings").addEventListener("click", async () => {
    if (!validControls()) return;
    const patch = Panel.patch(collectSettingsPatch());
    haptic("impact");
    try {
      if (canCallLiveApi()) {
        await autoApplyIfLive(true);
      } else {
        await sendViaTelegramOrApi({ action: "apply_settings", patch });
        state.settingsDirty = false;
        importedDraft=false;el("settings-note").textContent="";
        showToast("Настройки отправлены");
      }
    } catch(err){ showToast(err.message); }
  }, sig);

  const transfer=/** @type {HTMLTextAreaElement} */(el("transfer-text"));
  function closeTransfer(){el("transfer-box").hidden=true;transfer.value="";}
  sheetSettings.addEventListener("close",closeTransfer,sig);
  el("cancel-import").onclick=closeTransfer;
  function manualTransfer(json=""){
    el("transfer-box").hidden=false;
    el("transfer-note").textContent=json?"Выделите и скопируйте настройки":"Вставьте JSON настроек";
    el("apply-import").hidden=!!json;
    transfer.readOnly=!!json;
    transfer.value=json;
    transfer.focus();
    if(json)transfer.select();
    transfer.scrollIntoView({block:"center"});
  }
  function importText(raw){
    let result;
    try{result=Panel.decode(raw);}catch{return false;}
    ++settingsVersion;
    if(result.appearance){local=result.appearance;paintLocal();}
    hydrateSettingsControls(result.settings);
    importedDraft=state.settingsDirty=true;
    el("settings-note").textContent="Проверьте параметры агента и нажмите «Применить»";
    closeTransfer();
    haptic("success");showToast("Настройки загружены");
    return true;
  }
  el("btn-copy-json").onclick=async()=>{
    if(!validControls())return;
    const snapshot=Panel.encode(collectSettingsPatch(),local);
    if(await copyPlainText(snapshot)){showToast("Настройки скопированы");haptic("success");}
    else if(sheetSettings.open)manualTransfer(snapshot);
  };
  el("btn-import-json").onclick=async()=>{
    let text="";
    try{text=await navigator.clipboard.readText();}catch{}
    if(!sheetSettings.open)return;
    if(!text||!importText(text)){
      manualTransfer();
      if(text)el("transfer-note").textContent="Неверный формат. Вставьте JSON из панели";
    }
  };
  el("apply-import").onclick=()=>{
    if(!importText(transfer.value))el("transfer-note").textContent="Проверьте версию и значения JSON";
  };

  document.addEventListener("keydown",e=>{
    if(e.isComposing || e.keyCode===229 || e.repeat || e.defaultPrevented || actionDialog.open)return;
    const mod=e.ctrlKey||e.metaKey;
    if(mod && !e.altKey && e.code==="KeyK"){e.preventDefault();openSearch();}
    else if(mod && e.shiftKey && e.code==="KeyO"){e.preventDefault();startNewChat("",true);}
    else if(mod && e.code==="Comma"){e.preventDefault();openDialog(sheetSettings);}
    else if(e.altKey && !mod && /^Digit[1-4]$/.test(e.code)){
      e.preventDefault();openDialog(tabs[Number(e.code.slice(-1))-1]);
    }else if(e.code==="Escape" && !anyDialogOpen() && state.activeConvId){
      e.preventDefault();startNewChat("",false);
    }
  },sig);

  // Live working elapsed ticker + safety fallback poll (SSE handles instant push)
  let pollTimer = null;
  let tickTimer = null;
  if (canCallLiveApi()) {
    connectLiveStream();
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible" && !state.authDenied) refreshState(true);
    }, 3500);
    tickTimer = setInterval(() => {
      const secEl = document.getElementById("live-typing-sec");
      if (secEl && state.runningSinceTs > 0) {
        const s = Math.max(1, Math.floor((Date.now() - state.runningSinceTs) / 1000));
        secEl.textContent = "· " + s + "с";
      }
    }, 1000);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && canCallLiveApi()) refreshState(true);
  }, sig);

  window.addEventListener("pageshow", e => {
    if (e.persisted && canCallLiveApi()) { connectLiveStream(); refreshState(true); }
  }, sig);
  window.addEventListener("pagehide", e => {
    if (e.persisted) return;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    clearTimeout(toastTimer);
    clearTimeout(bannerTimer);
    cancelPendingScroll();
    streamController?.abort();
    clearPendingAttachments();
    revokeAllMediaBlobs();
    ac.abort();
  });

  if (inTelegram && tg) {
    try {
      tg.ready();
      if (typeof tg.expand === "function") tg.expand();
      if (tgCan("7.7") && typeof tg.disableVerticalSwipes === "function") tg.disableVerticalSwipes();
    } catch{}
  }
  if (inTelegram && tg.onEvent) {
    tg.onEvent("themeChanged", syncTheme);
    ac.signal.addEventListener("abort", () => tg.offEvent?.("themeChanged", syncTheme), {once:true});
  }
  el("appearance-preview").innerHTML=renderConvRowHtml({title:"Монтаж ролика",hint:"Собираю финальную версию",project_label:"Студия",project_key:"studio",elapsed:"2 мин",status:"running"},{preview:true});
  paintLocal(false);
  updateConnection();
  syncViewportHeight();
  refreshState(true);

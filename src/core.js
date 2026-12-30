/* Shared, deterministic validation. Used by the WebView and by Node tests. */
const Panel = (() => {
  const values = {
    notify_mode: ['muted', 'done_only', 'all'],
    digest_mode: ['brief', 'balanced', 'detailed'],
    routing_mode: ['triage', 'auto', 'strict', 'new'],
    default_model: ['pro', 'flash', 'flash_lite']
  };
  const flags = ['away_only_desktop_alerts', 'quiet_mode', 'overnight_delivery_enabled',
    'notify_important_errors', 'auto_send_generated_media'];
  const ranges = {away_idle_minutes: [1,120], auto_prune_max_messages:[0,200], auto_continue_threshold:[1.2,5]};
  const fields = [...Object.keys(values), ...flags, ...Object.keys(ranges)];
  const record = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const own = (v,k) => Object.prototype.hasOwnProperty.call(v,k);
  function exact(data, keys) {
    if (!record(data) || Object.keys(data).length !== keys.length || !keys.every(k => own(data,k))) throw Error('schema');
  }
  function patch(data) {
    exact(data, fields);
    for (const [k,allowed] of Object.entries(values)) if (!allowed.includes(data[k])) throw Error('enum');
    for (const k of flags) if (typeof data[k] !== 'boolean') throw Error('flag');
    for (const [k,[min,max]] of Object.entries(ranges)) {
      const n = data[k];
      if (!Number.isFinite(n) || n < min || n > max || (k !== 'auto_continue_threshold' && !Number.isInteger(n))) throw Error('number');
    }
    return Object.fromEntries(fields.map(k => [k, data[k]]));
  }
  function appearance(data) {
    exact(data,['theme','compact','haptics','readerSize']);
    if (!['system','dark','light'].includes(data.theme) || typeof data.compact !== 'boolean' ||
        typeof data.haptics !== 'boolean' || !Number.isInteger(data.readerSize) || data.readerSize<13 || data.readerSize>24) throw Error('appearance');
    return {theme:data.theme, compact:data.compact, haptics:data.haptics, readerSize:data.readerSize};
  }
  function encode(settings,local) {
    return JSON.stringify({format:'agy-panel',version:1,appearance:appearance(local),settings:patch(settings)},null,2);
  }
  function decode(raw) {
    if (typeof raw !== 'string' || raw.length>8192) throw Error('size');
    const data = JSON.parse(raw);
    if (record(data) && !own(data,'format')) return {settings:patch(data),appearance:null};
    exact(data,['format','version','appearance','settings']);
    if (data.format !== 'agy-panel' || data.version !== 1) throw Error('version');
    return {settings:patch(data.settings),appearance:appearance(data.appearance)};
  }
  function status(s) {
    switch (String(s || '').toLowerCase()) {
      case 'error': case 'failed': case 'failure': return 'error';
      case 'running': case 'working': return 'running';
      case 'waiting': case 'pending': return 'waiting';
      case '': case 'done': case 'complete': case 'completed': case 'success': return 'done';
      default: return 'idle';
    }
  }
  function priority(v) {
    const rank = String(v || '').toLowerCase();
    if (['urgent','critical','p0'].includes(rank)) return ['urgent','Срочно'];
    if (['high','p1'].includes(rank)) return ['high','Высокий'];
    if (['normal','medium','p2'].includes(rank)) return ['normal','Средний'];
    if (['low','p3'].includes(rank)) return ['low','Низкий'];
    return null;
  }
  function hash(s) {
    let n=2166136261;
    for (let i=0;i<s.length;i++) n=Math.imul(n^s.charCodeAt(i),16777619);
    return n>>>0;
  }
  function normalize(s) {return String(s||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').trim();}
  function matches(c,query,filter,project,unread) {
    if (project!=='all' && (c.project_key||'general')!==project) return false;
    if (filter==='unread' ? !unread : filter!=='all' && status(c.status)!==filter) return false;
    const hay=normalize([c.title,c.project_label,c.project_key,c.hint,c.user_snippet,c.reply_snippet,c.short_id,c.id].join(' '));
    return normalize(query).split(/\s+/).every(word=>hay.includes(word));
  }
  function theme(mode,scheme,bg,systemDark) {
    if (mode==='light'||mode==='dark') return mode;
    if (scheme==='light'||scheme==='dark') return scheme;
    if (/^#[0-9a-f]{6}$/i.test(bg)) {
      const n=parseInt(bg.slice(1),16);
      return (n>>16)*.299 + ((n>>8)&255)*.587 + (n&255)*.114 <128 ? 'dark':'light';
    }
    return systemDark?'dark':'light';
  }
  function media(url) {
    return typeof url==='string' && /^\/api\/media\?id=[\w-]{1,256}$/.test(url);
  }
  function apiOrigin(raw) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 200 || /[\u0000-\u001f\s]/.test(trimmed)) return '';
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search || u.hash) return '';
      if (u.pathname && u.pathname !== '/') return '';
      const host = u.hostname.toLowerCase();
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:trycloudflare\.com|free\.pinggy\.net|free\.pinggy\.link|pinggy-free\.link)$/.test(host)) {
        return u.origin;
      }
      return '';
    } catch { return ''; }
  }
  function cleanAddress(url) {
    const u = new URL(url);
    const fragment = new URLSearchParams(u.hash.slice(1));
    for (const params of [u.searchParams,fragment]) {
      for (const k of Array.from(params.keys())) {
        if (/^(?:api|d|j|t|tgWebAppData|token|initData|localToken|access_token|api_key|secret|auth|hash|signature)$/i.test(k)) params.delete(k);
      }
    }
    u.hash=fragment.toString();
    return u.pathname+u.search+u.hash;
  }
  function safeLink(raw) {
    try {
      const u=new URL(raw);
      return /^https?:$/.test(u.protocol) && !u.username && !u.password && !/[\u0000-\u001f]/.test(raw);
    } catch {return false;}
  }
  function command(payload) {
    const text=JSON.stringify(payload);
    if (new TextEncoder().encode(text).length>3900) throw Error('Запрос превышает 3900 байт');
    return text;
  }
  function payload(data) {
    if (!record(data) || !Array.isArray(data.conversations)) throw Error('Некорректный снимок');
    const projects=(Array.isArray(data.projects)?data.projects:[]).filter(p=>record(p)&&typeof p.key==='string'&&p.key)
      .map(p=>({key:p.key,label:typeof p.label==='string'?p.label:p.key}));
    const conversations=data.conversations.filter(c=>record(c)&&typeof (c.id||c.short_id)==='string'&&(c.id||c.short_id)).map(c=>{
      const key=typeof c.project_key==='string'&&c.project_key?c.project_key:'general';
      const known=projects.find(p=>p.key===key);
      const label=String(c.project_label||known?.label||(key==='general'?'Общее':key));
      if (!known) projects.push({key,label});
      return {...c,project_key:key,project_label:label,status:status(c.status)};
    });
    return {version:data.version,machine:data.machine,rev:Number.isSafeInteger(data.rev)?data.rev:null,conversations,projects,
      settings:record(data.settings)?data.settings:{},work_status:record(data.work_status)?data.work_status:null};
  }
  return {normalize,patch,appearance,encode,decode,theme,hash,status,priority,matches,media,apiOrigin,cleanAddress,safeLink,command,payload,record};
})();
module.exports=Panel;

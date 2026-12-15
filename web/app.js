/* Reel Web – Training und Sammlung, Daten in der Dropbox (App-Ordner).
   Die Mac-App lädt Videos, schreibt Vorschaubilder (.jpg), Infos (.json) und reel-index.json.
   Diese Seite liest das, bearbeitet Tags/Notizen, merkt Links in /warteliste und speichert Trainings in trainings.json. */
{
const APP_KEY = window.REEL_APP_KEY || '';
const REDIRECT = location.origin + location.pathname;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ls = { get(k, d){ try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch{ return d; } },
             set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch{} }, del(k){ try{ localStorage.removeItem(k); }catch{} } };
const IC = {
  back:'<svg class="ico" viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  x:'<svg class="ico" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  play:'<svg class="ico" viewBox="0 0 24 24" style="fill:currentColor;stroke:none"><path d="M7 4.5v15l12-7.5z"/></svg>',
  next:'<svg class="ico" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  loop:'<svg class="ico" viewBox="0 0 24 24"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>',
  pause:'<svg class="ico" viewBox="0 0 24 24" style="fill:currentColor;stroke:none"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  list:'<svg class="ico" viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h7"/></svg>',
  plus:'<svg class="ico" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  pen:'<svg class="ico" viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>',
  star:'<svg class="ico" viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
  film:'<svg class="ico" viewBox="0 0 24 24" style="width:30%;height:30%;color:var(--text-3)"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M10 9.5v5l4-2.5z"/></svg>',
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
function ago(iso){
  if(!iso) return '';
  const days = Math.round((new Date(today()+'T12:00') - new Date(iso.slice(0,10)+'T12:00')) / 864e5);
  return days <= 0 ? 'heute' : days === 1 ? 'gestern' : days < 14 ? `vor ${days} Tagen` : days < 60 ? `vor ${Math.round(days/7)} Wochen` : `vor ${Math.round(days/30)} Monaten`;
}
let islT;
// Meldung oben; mit act = {label, fn} erscheint ein Knopf, z. B. «Rückgängig»
function island(t, err, act){ $('#islandText').textContent = t; $('#island .dot').style.background = err ? 'var(--bad)' : 'var(--good)';
  const b = $('#islandAct'); b.hidden = !act; b.textContent = act?.label || '';
  b.onclick = act ? () => { $('#island').classList.remove('show'); clearTimeout(islT); act.fn(); } : null;
  $('#island').classList.add('show'); clearTimeout(islT); islT = setTimeout(() => $('#island').classList.remove('show'), act ? 5000 : err ? 4500 : 1900); }
// Ohne diesen Listener zeigt Safari auf dem iPhone :active nicht – Knöpfe gäben beim Drücken keine Rückmeldung
document.addEventListener('touchstart', () => {}, {passive:true});
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

/* ═══════════ Dropbox ═══════════ */
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const headerJson = o => JSON.stringify(o).replace(/[\u007f-￿]/g, c => '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4));
let auth = ls.get('reel.auth', null);

async function login(){
  const add = new URLSearchParams(location.search).get('add'); if(add) try{ sessionStorage.setItem('reel.add', add); }catch{}
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  try{ sessionStorage.setItem('reel.verifier', verifier); }catch{}
  const p = new URLSearchParams({client_id:APP_KEY, response_type:'code', code_challenge:challenge, code_challenge_method:'S256', token_access_type:'offline', redirect_uri:REDIRECT});
  location.href = 'https://www.dropbox.com/oauth2/authorize?' + p;
}
async function tokenRequest(params){
  const r = await fetch('https://api.dropboxapi.com/oauth2/token', {method:'POST', body:new URLSearchParams({client_id:APP_KEY, ...params})});
  if(!r.ok) throw new Error('Anmeldung fehlgeschlagen (' + r.status + ')');
  return r.json();
}
async function finishLogin(code){
  let verifier = ''; try{ verifier = sessionStorage.getItem('reel.verifier') || ''; }catch{}
  const j = await tokenRequest({grant_type:'authorization_code', code, code_verifier:verifier, redirect_uri:REDIRECT});
  auth = {refresh:j.refresh_token, access:j.access_token, exp:Date.now() + (j.expires_in - 60) * 1000};
  ls.set('reel.auth', auth);
}
async function token(force){
  if(!auth) throw new Error('nicht angemeldet');
  if(force || !auth.access || Date.now() > auth.exp){
    const j = await tokenRequest({grant_type:'refresh_token', refresh_token:auth.refresh});
    auth = {...auth, access:j.access_token, exp:Date.now() + (j.expires_in - 60) * 1000}; ls.set('reel.auth', auth);
  }
  return auth.access;
}
function logout(){ auth = null; ls.del('reel.auth'); ls.del('reel.cache'); location.reload(); }

class DbxError extends Error { constructor(status, body){ super(body?.error_summary || 'Dropbox ' + status); this.status = status; this.body = body; } }
async function call(url, opts, retry = true){
  const r = await fetch(url, {...opts, headers:{Authorization:'Bearer ' + await token(), ...opts.headers}});
  if(r.status === 401 && retry){ await token(true); return call(url, opts, false); }
  if(r.status === 429 && retry){ await new Promise(res => setTimeout(res, 1500)); return call(url, opts, false); }
  if(!r.ok){ let b = null; try{ b = await r.json(); }catch{} throw new DbxError(r.status, b); }
  return r;
}
const rpc = async (ep, body) => (await call('https://api.dropboxapi.com/2/' + ep, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})).json();
async function download(path){
  const r = await call('https://content.dropboxapi.com/2/files/download', {method:'POST', headers:{'Dropbox-API-Arg':headerJson({path})}});
  return {text:await r.text(), meta:JSON.parse(r.headers.get('Dropbox-API-Result') || '{}')};
}
async function upload(path, text, rev){
  const r = await call('https://content.dropboxapi.com/2/files/upload', {method:'POST',
    headers:{'Content-Type':'application/octet-stream', 'Dropbox-API-Arg':headerJson({path, mode:rev ? {'.tag':'update', update:rev} : 'overwrite', autorename:false, mute:true})},
    body:new Blob([text], {type:'application/octet-stream'})});
  const meta = await r.json();
  // Sicherheitsnetz: Dropbox meldet die gespeicherte Grösse zurück
  if(text.length && meta.size === 0) throw new Error('Datei kam leer bei Dropbox an');
  return meta;
}
async function listFolder(path){
  let out = [], j;
  try{ j = await rpc('files/list_folder', {path, limit:2000}); }
  catch(e){ if(e.body?.error_summary?.startsWith('path/not_found')) return []; throw e; }
  out.push(...j.entries);
  while(j.has_more){ j = await rpc('files/list_folder/continue', {cursor:j.cursor}); out.push(...j.entries); }
  return out.filter(e => e['.tag'] === 'file');
}
const links = new Map();
async function tempLink(name){
  const c = links.get(name); if(c && c.exp > Date.now()) return c.url;
  const j = await rpc('files/get_temporary_link', {path:'/videos/' + name});
  links.set(name, {url:j.link, exp:Date.now() + 3.5 * 3600e3}); return j.link;
}

/* Ton: einmal stumm geschaltet bleibt stumm, bis du ihn wieder einschaltest */
let soundOff = ls.get('reel.muted', false);
function setupVideo(vid, src){
  vid.muted = soundOff;
  vid.addEventListener('volumechange', () => { if(vid.dataset.auto) return; soundOff = vid.muted; ls.set('reel.muted', soundOff); });
  vid.src = src;
  const p = vid.play?.();
  // ohne Antippen erlaubt iOS kein Abspielen mit Ton – dann stumm starten, ohne die Einstellung zu ändern
  if(p) p.catch(() => { if(!vid.muted){ vid.dataset.auto = '1'; vid.muted = true; vid.play().catch(() => {}); setTimeout(() => delete vid.dataset.auto, 0); } });
}

/* ═══════════ Daten ═══════════ */
let videos = [], byName = new Map(), indexBuilt = null, files = new Map();
let queue = [], trainings = [], trRev = null, trDirty = new Set(), trDeleted = new Set();
const thumbs = new Map(Object.entries(ls.get('reel.thumbs', {})));
const V = name => byName.get(name);

function titleOf(m){
  for(const l of (m.caption || '').split('\n')){ const t = l.trim(); if(t && !t.startsWith('#')) return t.length > 90 ? t.slice(0, 90) + '…' : t; }
  return m.uploader ? 'Video von @' + m.uploader : 'Video';
}
function cleanTags(tags){
  const out = [], seen = new Set();
  (tags || []).forEach(t => { t = String(t).replace(/,/g,' ').split(/\s+/).filter(Boolean).join(' ').slice(0, 40); if(!t) return;
    t = t[0].toUpperCase() + t.slice(1); if(!seen.has(t.toLowerCase())){ seen.add(t.toLowerCase()); out.push(t); } });
  return out;
}
function setVideos(list){ videos = list; byName = new Map(list.map(v => [v.name, v])); }

async function loadAll(){
  const cache = ls.get('reel.cache', null);
  if(cache){ setVideos(cache.videos); trainings = cache.trainings || []; indexBuilt = cache.built; render(); }
  $('#sync').textContent = 'Lädt …';
  const [rootEntries, entries, idx, tr, q] = await Promise.all([
    listFolder(''), listFolder('/videos'),
    download('/reel-index.json').then(r => JSON.parse(r.text)).catch(() => null),
    download('/trainings.json').catch(e => { if(e.status === 409) return null; throw e; }),
    loadQueue(),
  ]);
  if(!rootEntries.length){ // leerer App-Ordner: eine Datei anlegen, damit der Ordner in der Dropbox sichtbar wird
    try{ await upload('/LIESMICH.txt', 'Dieser Ordner gehört zu Reel.\nWähle ihn in der Mac-App unter «Ordner wählen …» als Ablage aus.\nDie Videos liegen im Unterordner «videos», Trainings in trainings.json.\n'); }catch{} }
  files = new Map(entries.map(e => [e.name, e]));
  indexBuilt = idx?.built || null;
  const built = indexBuilt ? Date.parse(indexBuilt) : 0;
  const list = (idx?.videos || []).filter(v => files.has(v.name)).map(v => ({...v, tags:cleanTags(v.tags)}));
  // Infos, die nach dem Index geändert wurden (z. B. auf einem anderen Gerät), direkt nachladen
  const stale = list.filter(v => { const j = files.get(v.name.replace(/\.[^.]+$/, '.json')); return j && Date.parse(j.server_modified) > built + 1000; });
  await Promise.all(stale.map(async v => { try{ Object.assign(v, metaToVideo(v.name, JSON.parse((await download('/videos/' + v.name.replace(/\.[^.]+$/, '.json'))).text))); }catch{} }));
  setVideos(list);
  if(tr){ let d = {}; try{ d = tr.text.trim() ? JSON.parse(tr.text) : {}; }catch{ island('trainings.json ist beschädigt – es wird beim nächsten Speichern neu geschrieben', true); }
    trRev = tr.meta.rev;
    if(d.trainings) trainings = d.trainings;
    else if(trainings.length){ trainings.forEach(t => trDirty.add(t.id)); setTimeout(saveTrainings, 500); } // leere Datei: Stand vom Gerät neu hochladen
  } else { trainings = []; trRev = null; }
  queue = q;
  ls.set('reel.cache', {videos, trainings, built:indexBuilt});
  render(); loadThumbs(); if($('#inwrap')){ drawQueue(); drawInbox(); }
  $('#sync').textContent = indexBuilt ? 'Mac zuletzt ' + ago(indexBuilt) : 'Noch keine Videos vom Mac';
}
function metaToVideo(name, m){
  return {title:m.title || titleOf(m), index:m.index, uploader:m.uploader || '', uploader_name:m.uploader_name || '', url:m.url || '', caption:m.caption || '',
    note:m.note || '', added:m.added || '', duration:m.duration, tags:cleanTags(m.tags), sections:m.sections || [], fav:!!m.fav};
}
/* Abschnitte: ein Video mit mehreren Übungen – jede Übung ist ein Zeitbereich */
/* Favoriten: «★» ist im Filter ein besonderer Eintrag neben den Tags */
const FAV = '__fav';
const hasTag = (v, t) => t === FAV ? !!v.fav : v.tags.includes(t);
const tagCountsFav = () => { const n = videos.filter(v => v.fav).length; return n ? [[FAV, n], ...tagCounts()] : tagCounts(); };
// Sofort umschalten, im Hintergrund speichern; schlägt das fehl, wieder zurück
function toggleFav(v, show){
  v.fav = !v.fav; show(); navigator.vibrate?.(10);
  saveMeta(v, {fav:v.fav}).catch(e => { v.fav = !v.fav; show(); island('Favorit nicht gespeichert: ' + e.message, true); });
}
const secsOf = v => (v?.sections || []).filter(s => !s.skip);
const secOf = (name, id) => id ? (V(name)?.sections || []).find(s => s.id === id && !s.skip) : null;
const keyOf = (name, id) => id ? name + '#' + id : name;
const splitKey = k => { const i = k.indexOf('#'); return i < 0 ? [k, null] : [k.slice(0, i), k.slice(i + 1)]; };
/* «Video» oder dessen Übungen einzeln – so landen sie im Training */
const expand = name => { const ss = secsOf(V(name)); return ss.length ? ss.map(s => keyOf(name, s.id)) : [name]; };
// Gewicht: zuletzt verwendetes für dieselbe Übung übernehmen
const lastKg = (v, s) => { let kg = 0; trainings.forEach(t => t.ex.forEach(e => { if(e.v === v && (e.s || null) === (s || null) && e.kg) kg = e.kg; })); return kg; };
const exFromKey = k => { const [v, s] = splitKey(k), kg = lastKg(v, s); return {v, ...(s ? {s} : {}), ...presetFor(v), ...(kg ? {kg} : {})}; };
async function loadQueue(){
  const es = await listFolder('/warteliste');
  return (await Promise.all(es.map(async e => { try{ return {...JSON.parse((await download(e.path_lower)).text), file:e.path_lower, rev:e.rev}; }
    catch{ return {url:e.name, status:'fehler', detail:'Eintrag ist leer oder beschädigt – bitte entfernen und neu merken', file:e.path_lower, rev:e.rev, broken:true}; } })))
    .filter(Boolean).sort((a, b) => (b.added || '').localeCompare(a.added || ''));
}

/* Vorschaubilder: 25 pro Anfrage, im Browser zwischengespeichert */
async function loadThumbs(){
  const want = [];
  videos.forEach(v => { if(v.thumb) want.push({k:v.name, f:v.thumb}); Object.entries(v.sthumbs || {}).forEach(([id, f]) => want.push({k:keyOf(v.name, id), f})); });
  const need = want.filter(x => files.has(x.f) && thumbs.get(x.k)?.rev !== files.get(x.f).rev);
  for(let i = 0; i < need.length; i += 25){
    const part = need.slice(i, i + 25);
    try{
      const r = await call('https://content.dropboxapi.com/2/files/get_thumbnail_batch', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({entries:part.map(x => ({path:'/videos/' + x.f, format:'jpeg', size:'w256h256', mode:'fitone_bestfit'}))})});
      const j = await r.json();
      j.entries.forEach((e, k) => { if(e['.tag'] === 'success') thumbs.set(part[k].k, {rev:files.get(part[k].f).rev, src:'data:image/jpeg;base64,' + e.thumbnail}); });
      document.querySelectorAll('[data-th]').forEach(el => { const t = thumbs.get(el.dataset.th), img = el.querySelector('img');
        if(t && (!img || img.dataset.fb)){ img?.remove(); el.insertAdjacentHTML('afterbegin', `<img src="${t.src}" alt="">`); } });
    }catch(e){ console.warn('Vorschaubilder', e); }
  }
  const keep = {}; let size = 0;
  for(const x of want){ const t = thumbs.get(x.k); if(t && size < 3e6){ keep[x.k] = t; size += t.src.length; } }
  ls.set('reel.thumbs', keep);
}
// Abschnitt ohne eigenes Bild: Bild des ganzen Videos, bis Reel auf dem Mac eines erstellt hat
const thumb = (name, extra = '') => { const t = thumbs.get(name), fb = !t && thumbs.get(splitKey(name)[0]);
  return `<div class="thumb" data-th="${esc(name)}">${t ? `<img src="${t.src}" alt="">` : fb ? `<img src="${fb.src}" alt="" data-fb="1">` : IC.film}${extra}</div>`; };
const secLen = s => `<span class="len">${Math.max(1, Math.round(s.end - s.start))} s</span>`;

/* Video-Infos speichern (.json neben dem Video) */
async function saveMeta(v, patch){
  const path = '/videos/' + v.name.replace(/\.[^.]+$/, '.json');
  let m = {}; try{ m = JSON.parse((await download(path)).text); }catch{}
  Object.assign(m, patch); Object.assign(v, patch, patch.tags ? {tags:cleanTags(patch.tags)} : {});
  if('title' in patch && !patch.title){ delete m.title; v.title = titleOf({...m, uploader:v.uploader}); }   // leer = wieder Titel aus der Caption
  await upload(path, JSON.stringify(m, null, 2));
  ls.set('reel.cache', {videos, trainings, built:indexBuilt});
}

/* Trainings speichern, bei gleichzeitiger Änderung auf einem anderen Gerät zusammenführen */
let trT = null, trSaving = null;
function trChanged(id){ trDirty.add(id); ls.set('reel.cache', {videos, trainings, built:indexBuilt}); clearTimeout(trT); trT = setTimeout(saveTrainings, 900); }
async function saveTrainings(){
  if(trSaving) return trSaving.then(saveTrainings);
  trSaving = (async () => {
    for(let attempt = 0; attempt < 3; attempt++){
      try{
        const r = await upload('/trainings.json', JSON.stringify({version:1, trainings}, null, 1), trRev);
        trRev = r.rev; trDirty.clear(); trDeleted.clear(); return;
      }catch(e){
        if(e.status !== 409) { island('Nicht gespeichert: ' + e.message, true); return; }
        const remote = await download('/trainings.json').catch(() => null);
        const mine = new Map(trainings.map(t => [t.id, t]));
        const merged = (remote ? JSON.parse(remote.text).trainings || [] : []).filter(t => !trDeleted.has(t.id)).map(t => trDirty.has(t.id) && mine.has(t.id) ? mine.get(t.id) : t);
        trainings.forEach(t => { if(trDirty.has(t.id) && !merged.some(x => x.id === t.id)) merged.push(t); });
        trainings = merged; trRev = remote?.meta.rev || null;
      }
    }
  })();
  try{ await trSaving; } finally{ trSaving = null; }
}

/* ═══════════ Ansichten ═══════════ */
let openEx = -1;
let view = 'training', openT = null, q = '';
const tagFs = new Set();
function go(v){ if(v !== 'training') document.body.classList.remove('tdetail'); if(v !== 'sammlung' && selMode){ selMode = false; picked.clear(); document.body.classList.remove('selecting'); } view = v; $('#v-training').hidden = v !== 'training'; $('#v-sammlung').hidden = v !== 'sammlung';
  document.querySelectorAll('.dock-item').forEach(b => b.dataset.go === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  render(); scrollTo(0, 0); }
function render(){ if(!auth) return; view === 'training' ? drawT() : drawS(); updateBadge(); }
$('#dock').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if(!b) return; if(b.dataset.go === 'training') openT = null; go(b.dataset.go); });

function sheet(title, body, extra = ''){
  $('#sheetContent').innerHTML = `<div class="sh-head"><h2>${esc(title)}</h2>${extra}<button class="icon-btn press" data-close aria-label="Schliessen">${IC.x}</button></div><div class="sh-body">${body}</div>`;
  $('#sheet').classList.add('open'); $('#scrim').classList.add('open'); document.body.style.overflow = 'hidden';
}
function closeSheet(){ $('#sheet').classList.remove('open'); $('#scrim').classList.remove('open'); document.body.style.overflow = '';
  const vid = $('#sheet video'); if(vid){ vid.pause(); } }
/* Blatt ziehen: folgt dem Finger 1:1, nach oben mit Widerstand. Beim Loslassen übernimmt eine Feder das Tempo des Fingers;
   ob es schliesst, entscheidet die hochgerechnete Endposition. Ein Blatt in Bewegung lässt sich jederzeit wieder greifen. */
(() => {
  const sh = $('#sheet'), scrim = $('#scrim'); let st = null, anim = 0, dyNow = 0;
  const draggable = () => getComputedStyle($('.grab')).display !== 'none';
  const scroller = el => { for(; el && el !== sh; el = el.parentElement){ if(el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el; } return null; };
  const rubber = (x, d) => (x * d * .55) / (d + .55 * Math.abs(x));
  const project = v => (v / 1000) * .998 / (1 - .998);
  const setDy = y => { dyNow = y; sh.style.setProperty('--dy', y + 'px'); scrim.style.opacity = Math.max(0, Math.min(1, 1 - y / sh.offsetHeight)); };
  const grabStyle = on => { sh.classList.toggle('drag', on); scrim.classList.toggle('drag', on); };
  const settle = () => { grabStyle(false); scrim.style.opacity = ''; sh.style.removeProperty('--dy'); dyNow = 0; };
  const finishClose = () => { cancelAnimationFrame(anim); anim = 0; grabStyle(true); closeSheet();
    requestAnimationFrame(() => requestAnimationFrame(() => { grabStyle(false); scrim.style.opacity = ''; sh.style.removeProperty('--dy'); dyNow = 0; })); };
  function spring(to, v, damping, response, done){
    cancelAnimationFrame(anim); let x = dyNow, last = performance.now();
    const k = (2 * Math.PI / response) ** 2, c = 4 * Math.PI * damping / response;
    const step = now => { const dt = Math.min(.032, (now - last) / 1000); last = now;
      v += (-k * (x - to) - c * v) * dt; x += v * dt; setDy(x);
      if(Math.abs(x - to) < .5 && Math.abs(v) < 8){ setDy(to); anim = 0; done(); return; }
      anim = requestAnimationFrame(step); };
    anim = requestAnimationFrame(step);
  }
  // Wo steht das Blatt gerade, gemessen an der offenen Position? (für Greifen mitten im Schliessen)
  const liveDy = () => { const ty = new DOMMatrix(getComputedStyle(sh).transform).m42;
    return ty - (document.documentElement.classList.contains('fit') ? -sh.offsetHeight : 0); };
  sh.addEventListener('touchstart', e => {
    if(e.touches.length > 1 || !draggable() || e.target.closest('input,textarea,.chips,.ctl')) return;
    const t = e.touches[0]; let caught = false;
    if(anim){ cancelAnimationFrame(anim); anim = 0; caught = true; }
    else if(!sh.classList.contains('open')){
      if(getComputedStyle(sh).visibility === 'hidden') return;
      const dy = liveDy(); if(!(dy > 0 && dy < sh.offsetHeight * .95)) return;
      grabStyle(true); setDy(dy); sh.classList.add('open'); scrim.classList.add('open'); document.body.style.overflow = 'hidden'; caught = true;
    }
    st = {y0:t.clientY - dyNow, x:t.clientX, y:t.clientY, grab:!!e.target.closest('.grab'), sc:scroller(e.target), dir:caught ? 'move' : null, hist:[{y:dyNow, t:performance.now()}]};
  }, {passive:true});
  sh.addEventListener('touchmove', e => {
    if(!st) return; const t = e.touches[0], dy = t.clientY - st.y, dx = t.clientX - st.x;
    if(!st.dir){ if(Math.abs(dy) < 8 && Math.abs(dx) < 8) return;
      const free = st.grab || !st.sc;
      st.dir = Math.abs(dy) > Math.abs(dx) && (dy > 0 ? free || st.sc.scrollTop <= 0 : free) ? 'move' : 'none';
      if(st.dir === 'move'){ grabStyle(true); st.y0 = t.clientY - dyNow; } }
    if(st.dir !== 'move') return;
    e.preventDefault();
    const raw = t.clientY - st.y0; setDy(raw < 0 ? rubber(raw, sh.offsetHeight) : raw);
    const now = performance.now(); st.hist.push({y:dyNow, t:now}); while(st.hist.length > 2 && now - st.hist[0].t > 100) st.hist.shift();
  }, {passive:false});
  const end = () => {
    if(!st) return; const s = st; st = null;
    if(s.dir !== 'move'){ if(dyNow){ spring(0, 0, 1, .3, settle); } return; }
    const a = s.hist[0], b = s.hist[s.hist.length - 1], v = b.t > a.t ? (b.y - a.y) / ((b.t - a.t) / 1000) : 0;
    const h = sh.offsetHeight, close = dyNow > 0 && dyNow + project(v) > h * .5;
    if(reduceMotion.matches){ close ? finishClose() : settle(); return; }
    if(close) spring(h + 24, Math.max(v, 0), 1, .3, finishClose);
    else spring(0, v, Math.abs(v) > 300 ? .8 : 1, .3, settle);   // nach einem Wurf leicht federn, sonst ruhig
  };
  sh.addEventListener('touchend', end); sh.addEventListener('touchcancel', end);
})();
$('#scrim').onclick = closeSheet; $('#sheet').addEventListener('click', e => { if(e.target.closest('[data-close]')) closeSheet(); });

/* ─── Training ─── */
const mins = t => Math.max(1, Math.round(t.ex.reduce((s, e) => s + e.sets * ((e.mode === 'zeit' ? e.val : e.val * 4) + e.rest), 0) / 60));
const amount = e => e.mode === 'zeit' ? (e.val >= 60 && e.val % 60 === 0 ? `${e.val/60} min` : `${e.val} s`) : `${e.val} Wdh.`;
const kgTxt = kg => String(kg).replace('.', ',') + ' kg';
const KG = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, 40, 44, 48];   // übliche Kettlebell- und Hantelgewichte
const kgStep = (kg, d) => { kg = kg || 0;
  if(d > 0) return KG.find(x => x > kg) ?? kg + 4;
  const lower = [...KG].reverse().find(x => x < kg); return kg > 48 ? kg - 4 : lower ?? 0; };
const exTitle = e => e.v ? (secOf(e.v, e.s)?.name || V(e.v)?.title || 'Video fehlt') : (e.name || 'Übung');
const exThumb = e => e.v ? thumb(secOf(e.v, e.s) ? keyOf(e.v, e.s) : e.v) : `<div class="thumb letter">${esc((e.name || 'Ü').trim().charAt(0).toUpperCase())}</div>`;
const lastOf = t => (t.log || []).at(-1)?.date;

function drawT(){
  $('#tview').classList.toggle('detail', !!openT);
  document.body.classList.toggle('tdetail', !!openT && view === 'training');
  if(!openT){
    $('#tview').innerHTML = `<header class="head"><div class="t"><div class="sub">${trainings.length ? trainings.length + ' Training' + (trainings.length > 1 ? 's' : '') : 'Noch keine Trainings'}</div><h1>Training</h1></div></header>
    ${trainings.map((t, i) => `<div class="card tcard" style="animation-delay:${i*40}ms">
      <div class="top"><button data-open="${t.id}"><div class="nm">${esc(t.name)}</div><div class="muted">${t.ex.length} Übung${t.ex.length === 1 ? '' : 'en'} · etwa ${mins(t)} min</div></button>
        <button class="pill pill-white press" data-start="${t.id}" ${t.ex.length ? '' : 'disabled style="opacity:.35"'}>${IC.play}Starten</button></div>
      ${t.ex.length ? `<button class="thumbs" data-open="${t.id}" aria-label="${esc(t.name)} bearbeiten">${t.ex.slice(0, 4).map((e, j) => j === 3 && t.ex.length > 4 ? `<div class="thumb more">+${t.ex.length - 3}</div>` : exThumb(e)).join('')}</button>` : ''}
      ${lastOf(t) ? `<div class="last">Zuletzt ${ago(lastOf(t))} · ${(t.log || []).length}× gemacht</div>` : ''}
    </div>`).join('')}
    <button class="newt press" id="newt">+ Neues Training</button>`;
    $('#tview').onclick = e => {
      const o = e.target.closest('[data-open]'), s = e.target.closest('[data-start]');
      if(s){ startWork(trainings.find(t => t.id === s.dataset.start)); return; }
      if(o){ openT = o.dataset.open; openEx = -1; drawT(); scrollTo(0, 0); return; }
      if(e.target.closest('#newt')){ const t = {id:crypto.randomUUID().slice(0, 8), name:'Neues Training', ex:[], log:[]}; trainings.push(t); trChanged(t.id); openT = t.id; drawT(); }
    };
    return;
  }
  const t = trainings.find(x => x.id === openT); if(!t){ openT = null; return drawT(); }
  $('#tview').innerHTML = `<button class="s-back press" id="tback">${IC.back}Trainings</button>
    <div class="head" style="flex-direction:column;align-items:stretch;gap:2px"><div class="sub" style="padding:0 4px">${t.ex.length} Übungen · etwa ${mins(t)} min</div>
      <input class="tname" id="tname" value="${esc(t.name)}" aria-label="Name des Trainings"></div>
    ${t.ex.map((e, i) => { const v = e.v ? V(e.v) : null, open = openEx === i;
      const title = e.v ? (v ? esc(exTitle(e) || 'Übung ohne Namen') : '<span style="color:var(--bad)">Video fehlt</span>') : esc(e.name || 'Übung ohne Namen');
      const sum = `${e.sets} × ${amount(e)}${e.kg ? ` · ${kgTxt(e.kg)}` : ''}${e.rest ? ` · ${e.rest} s Pause` : ''}`;
      return `<div class="card ex ${open ? 'open' : ''}" data-i="${i}">
      ${exThumb(e)}
      <button class="exmain" data-toggle aria-expanded="${open}"><span class="nm" ${e.v && !v ? '' : 'data-rename'}>${title}</span><span class="sum">${esc(sum)}</span></button>
      <div class="exwrap"><div><div class="exedit">
        <div class="steps">
          <div class="step"><button data-k="sets" data-d="-1" aria-label="Weniger Sätze">−</button><span>${e.sets}<small>×</small></span><button data-k="sets" data-d="1" aria-label="Mehr Sätze">+</button></div>
          <div class="step"><button data-k="val" data-d="-1" aria-label="Weniger">−</button><span>${e.val}<small>${e.mode === 'zeit' ? 's' : 'Wdh.'}</small></span><button data-k="val" data-d="1" aria-label="Mehr">+</button></div>
          <div class="step"><button data-k="rest" data-d="-1" aria-label="Kürzere Pause">−</button><span>${e.rest}<small>s Pause</small></span><button data-k="rest" data-d="1" aria-label="Längere Pause">+</button></div>
          <div class="step kg"><button data-k="kg" data-d="-1" aria-label="Weniger Gewicht" ${e.kg ? '' : 'disabled'}>−</button><label><input class="kgin" data-kg="${i}" value="${e.kg ? String(e.kg).replace('.', ',') : ''}" placeholder="–" inputmode="decimal" enterkeyhint="done" aria-label="Gewicht in kg"><small>kg</small></label><button data-k="kg" data-d="1" aria-label="Mehr Gewicht">+</button></div>
        </div>
        <div class="exbar"><div class="unit"><button data-mode="wdh" aria-pressed="${e.mode === 'wdh'}">Wdh.</button><button data-mode="zeit" aria-pressed="${e.mode === 'zeit'}">Zeit</button></div>
          ${v ? `<button class="favbtn ${v.fav ? 'on' : ''}" data-fav aria-pressed="${v.fav}" aria-label="Favorit">${IC.star}</button>` : ''}
          <button class="exdel" data-m="x">Entfernen</button></div></div></div></div>
    </div>`; }).join('') || '<div class="card empty">Noch keine Übungen.<br>Füg welche aus deiner Sammlung hinzu.</div>'}
    <div class="addrow"><button class="newt press" id="addex">+ Aus der Sammlung</button><button class="newt press" id="addfree">+ Ohne Video</button></div>
    <button class="newt press" id="tdel" style="border-color:transparent;color:var(--text-3)">Training löschen</button>
    ${t.ex.length ? `<div class="startbar"><button class="pill pill-white press startbtn" id="start">${IC.play}<span id="startlbl">${startLbl(t)}</span></button></div>` : ''}`;
  $('#tname').oninput = e => { t.name = e.target.value; trChanged(t.id); };
  document.querySelectorAll('.kgin').forEach(inp => {
    inp.onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); inp.blur(); } };
    inp.onchange = () => { const ex = t.ex[+inp.dataset.kg], n = Math.round(parseFloat(inp.value.replace(',', '.')) * 2) / 2;
      if(n > 0 && n < 500) ex.kg = n; else delete ex.kg; trChanged(t.id); const y = scrollY; drawT(); scrollTo(0, y); }; });
  $('#tview').onclick = e => {
    if(e.target.closest('#tback')){ openT = null; drawT(); return; }
    if(e.target.closest('#start')){ startWork(t, openEx); return; }
    if(e.target.closest('#addex')){ pickExercises(t); return; }
    if(e.target.closest('#addfree')){ freeExercise(t); return; }
    if(e.target.closest('#tdel')){ confirmSheet(`«${t.name}» löschen?`, 'Das Training verschwindet auf allen Geräten. Die Videos bleiben.', 'Löschen', () => {
      trainings = trainings.filter(x => x !== t); trDeleted.add(t.id); trDirty.delete(t.id); clearTimeout(trT); trT = setTimeout(saveTrainings, 100); openT = null; drawT(); }); return; }
    const row = e.target.closest('.ex'); if(!row) return; const i = +row.dataset.i, ex = t.ex[i];
    if(e.target.closest('[data-rename]') && openEx === i){ renameEx(t, row, ex); return; }
    if(e.target.closest('[data-fav]')){ const v = V(ex.v); if(v) toggleFav(v, () => { const b = row.querySelector('[data-fav]'); if(b){ b.classList.toggle('on', v.fav); b.setAttribute('aria-pressed', v.fav); } }); return; }
    if(dragJustEnded){ dragJustEnded = false; return; }
    if(e.target.closest('[data-toggle]') || e.target.closest('.ex > .thumb')){ openEx = openEx === i ? -1 : i;
      // ohne Neuzeichnen umschalten, damit Auf- und Zuklappen weich animiert
      document.querySelectorAll('#tview .ex').forEach(c => { const on = +c.dataset.i === openEx; c.classList.toggle('open', on); c.querySelector('[data-toggle]').setAttribute('aria-expanded', on); });
      if($('#startlbl')) $('#startlbl').textContent = startLbl(t);
      return; }
    const st = e.target.closest('[data-k]'), md = e.target.closest('[data-mode]'), mv = e.target.closest('[data-m]');
    if(st && st.dataset.k === 'kg'){ const kg = kgStep(ex.kg, +st.dataset.d); if(kg) ex.kg = kg; else delete ex.kg; }
    else if(st){ const k = st.dataset.k, d = +st.dataset.d, step = k === 'sets' ? 1 : k === 'rest' ? 15 : ex.mode === 'zeit' ? 5 : 1; ex[k] = Math.max(k === 'rest' ? 0 : 1, ex[k] + d * step); }
    else if(md){ if(ex.mode !== md.dataset.mode){ ex.mode = md.dataset.mode; ex.val = ex.mode === 'zeit' ? 30 : 10; } }
    else if(mv){ if(mv.dataset.m === 'x'){ const [gone] = t.ex.splice(i, 1); openEx = -1;
        island(`«${exTitle(gone) || 'Übung'}» entfernt`, false, {label:'Rückgängig', fn:() => {
          t.ex.splice(Math.min(i, t.ex.length), 0, gone); trChanged(t.id); if(openT === t.id){ const y = scrollY; drawT(); scrollTo(0, y); } }}); }
      else { const j = i + +mv.dataset.m; if(j < 0 || j >= t.ex.length) return; [t.ex[i], t.ex[j]] = [t.ex[j], t.ex[i]]; if(openEx === i) openEx = j; else if(openEx === j) openEx = i; } }
    else return;
    trChanged(t.id); const y = scrollY; drawT(); scrollTo(0, y);
  };
  exDrag(t);
}
/* Übungen verschieben: lange auf den Kopf einer Karte drücken (Touch) bzw. mit der Maus ziehen.
   Die Karte hebt sich, folgt dem Finger 1:1, die anderen weichen aus; beim Loslassen gleitet sie an ihren Platz. */
let dragJustEnded = false, exDragging = false;
document.addEventListener('touchmove', e => { if(exDragging) e.preventDefault(); }, {passive:false});   // während des Ziehens nicht scrollen
function exDrag(t){
  const list = () => [...document.querySelectorAll('#tview .ex')];
  let pend = null, D = null;
  const head = el => el.closest('.ex') && !el.closest('.exwrap, .ex > .thumb, input, textarea, button:not(.exmain)');
  $('#tview').onpointerdown = e => {
    if(e.button > 0 || !head(e.target) || t.ex.length < 2) return;
    const row = e.target.closest('.ex');
    pend = {row, x:e.clientX, y:e.clientY, id:e.pointerId, touch:e.pointerType !== 'mouse'};
    if(pend.touch) pend.timer = setTimeout(() => lift(e.clientY), 380);
  };
  function lift(y){
    if(!pend) return; const p = pend; pend = null;
    const rows = list(), i = rows.indexOf(p.row), rects = rows.map(r => r.getBoundingClientRect());
    const gap = rows[1] ? rects[1].top - rects[0].bottom : 8;
    D = {i, to:i, rows, tops:rects.map(r => r.top + scrollY), hs:rects.map(r => r.height), gap, y0:y + scrollY, y, row:p.row};
    exDragging = true; try{ p.row.setPointerCapture(p.id); }catch{}
    p.row.classList.add('lifted'); document.body.classList.add('exdragging');
    rows.forEach(r => { if(r !== p.row) r.classList.add('shifting'); });
    navigator.vibrate?.(12); tick();
  }
  function place(){
    const dy = D.y + scrollY - D.y0, mid = D.tops[D.i] + dy + D.hs[D.i] / 2;
    let to = D.i;
    D.rows.forEach((r, k) => { const c = D.tops[k] + D.hs[k] / 2; if(k > D.i && mid > c) to = Math.max(to, k); if(k < D.i && mid < c) to = Math.min(to, k); });
    if(to !== D.to){ D.to = to; navigator.vibrate?.(6); }
    const sh = D.hs[D.i] + D.gap;
    D.rows.forEach((r, k) => { if(k === D.i) return;
      const off = D.i < k && k <= to ? -sh : to <= k && k < D.i ? sh : 0; r.style.transform = off ? `translateY(${off}px)` : ''; });
    D.row.style.transform = `translateY(${dy}px) scale(1.02)`;
  }
  // am Bildschirmrand weiterscrollen
  function tick(){ if(!D) return; const edge = 90, v = D.y < edge ? -(edge - D.y) / 6 : D.y > innerHeight - edge - 60 ? (D.y - innerHeight + edge + 60) / 6 : 0;
    if(v) scrollBy(0, v); place(); requestAnimationFrame(tick); }
  const move = e => {
    if(pend && e.pointerId === pend.id){ const d = Math.hypot(e.clientX - pend.x, e.clientY - pend.y);
      if(pend.touch){ if(d > 8){ clearTimeout(pend.timer); pend = null; } }   // Finger bewegt sich: das ist Scrollen
      else if(d > 6) lift(pend.y);
      return; }
    if(D){ D.y = e.clientY; }
  };
  const up = () => {
    if(pend){ clearTimeout(pend.timer); pend = null; }
    if(!D) return; const d = D; D = null; exDragging = false; dragJustEnded = true; setTimeout(() => { dragJustEnded = false; }, 350);
    const sh = d.hs[d.i] + d.gap;
    // Ziel: Platz der Karte, an deren Stelle sie rückt
    const target = d.to > d.i ? d.tops[d.to] + d.hs[d.to] - d.hs[d.i] : d.tops[d.to];
    d.row.classList.remove('lifted'); d.row.classList.add('dropping');
    d.row.style.transform = `translateY(${target - d.tops[d.i]}px)`;
    const finish = () => { document.body.classList.remove('exdragging');
      if(d.to !== d.i){ const [m] = t.ex.splice(d.i, 1); t.ex.splice(d.to, 0, m);
        if(openEx === d.i) openEx = d.to; else if(openEx > d.i && openEx <= d.to) openEx--; else if(openEx < d.i && openEx >= d.to) openEx++;
        trChanged(t.id); }
      const y = scrollY; drawT(); scrollTo(0, y); };
    reduceMotion.matches ? finish() : setTimeout(finish, 320);
  };
  $('#tview').onpointermove = move; $('#tview').onpointerup = up; $('#tview').onpointercancel = up;
  // Tastatur: Alt + Pfeil verschiebt die fokussierte Übung
  $('#tview').onkeydown = e => { if(!e.altKey || !/^Arrow(Up|Down)$/.test(e.key)) return; const row = e.target.closest('.ex'); if(!row) return;
    e.preventDefault(); const i = +row.dataset.i, j = i + (e.key === 'ArrowUp' ? -1 : 1); if(j < 0 || j >= t.ex.length) return;
    [t.ex[i], t.ex[j]] = [t.ex[j], t.ex[i]]; if(openEx === i) openEx = j; else if(openEx === j) openEx = i; trChanged(t.id); drawT();
    document.querySelector(`#tview .ex[data-i="${j}"] .exmain`)?.focus(); };
}
/* Übung umbenennen: bei aufgeklappter Übung macht ein Tipp auf den Titel ihn zum Eingabefeld.
   Video-Übungen: Name gilt fürs Video bzw. den Abschnitt, also überall gleich. */
function renameEx(t, row, ex){
  // Gleiche Schrift und Zeilenhöhe wie der Titel, damit beim Umschalten nichts springt
  const main = row.querySelector('.exmain'), sum = main.querySelector('.sum').outerHTML;
  const top = main.querySelector('.nm').getBoundingClientRect().top - main.getBoundingClientRect().top;
  const box = document.createElement('div'); box.className = 'exmain editing';
  box.innerHTML = `<textarea class="exname" rows="1" placeholder="${ex.v && !secOf(ex.v, ex.s) ? 'Leer = Titel aus der Caption' : 'Name der Übung'}" aria-label="Name der Übung" enterkeyhint="done" autocomplete="off" spellcheck="false"></textarea>${sum}`;
  const inp = box.querySelector('textarea'); inp.value = ex.v ? exTitle(ex) : ex.name || '';
  // Erste Zeile bleibt, wo sie war; das Feld wächst nach unten und zeigt den ganzen Text
  box.style.justifyContent = 'flex-start'; box.style.paddingTop = top + 'px';
  main.replaceWith(box);
  const fit = () => { inp.style.height = '0'; inp.style.height = inp.scrollHeight + 'px'; };
  fit(); inp.oninput = fit; inp.focus({preventScroll:true}); inp.select();
  let done = false;
  const redraw = () => { const y = scrollY; drawT(); scrollTo(0, y); };
  const commit = async () => { if(done) return; done = true; const val = inp.value.trim();
    try{
      if(!ex.v){ if(val){ ex.name = val; trChanged(t.id); } }
      else { const v = V(ex.v);
        if(secOf(ex.v, ex.s)) await saveMeta(v, {sections:v.sections.map(x => x.id === ex.s ? {...x, name:val} : x)});
        else if(val !== v.title) await saveMeta(v, {title:val}); }
    }catch(err){ island('Name nicht gesichert: ' + err.message, true); }
    redraw(); };
  inp.onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); inp.blur(); } else if(e.key === 'Escape'){ e.stopPropagation(); done = true; redraw(); } };
  inp.onblur = commit;
}
// Aufgeklappte Übung: Training ab dort starten
const startLbl = t => openEx > 0 && openEx < t.ex.length ? `Ab Übung ${openEx + 1} starten` : 'Training starten';
function freeExercise(t){
  sheet('Übung ohne Video', `<input class="note" id="fname" style="min-height:0;height:48px" placeholder="z. B. Liegestütz, Seilspringen" autocomplete="off" enterkeyhint="done">
    <div class="opts2"><button class="chip on" data-m="wdh">Wiederholungen</button><button class="chip" data-m="zeit">Zeit</button></div>
    <button class="pill pill-white big press" id="fok">Hinzufügen</button>`);
  let mode = 'wdh';
  $('.opts2').onclick = e => { const b = e.target.closest('.chip'); if(!b) return; mode = b.dataset.m; $('.opts2').querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === b)); };
  const add = () => { const name = $('#fname').value.trim(); if(!name){ $('#fname').focus(); return; }
    t.ex.push({name, sets:3, mode, val:mode === 'zeit' ? 30 : 10, rest:60}); trChanged(t.id); closeSheet(); drawT(); island(`«${name}» hinzugefügt`); };
  $('#fok').onclick = add; $('#fname').onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); add(); } };
  setTimeout(() => $('#fname')?.focus(), 350);
}
function confirmSheet(title, text, label, fn){
  sheet(title, `<p class="muted" style="margin:0">${esc(text)}</p><button class="pill big press" id="cyes" style="background:var(--bad);color:#fff">${esc(label)}</button>`);
  $('#cyes').onclick = () => { closeSheet(); fn(); };
}
function pickExercises(t){
  const sel = new Set(), pf = new Set();
  const tags = tagCountsFav();
  let pq = '';
  const match = v => [...pf].every(g => hasTag(v, g)) && (!pq || [v.title, v.note, v.uploader, v.caption, v.tags.join(' '), secsOf(v).map(x => x.name).join(' ')].join(' ').toLowerCase().includes(pq));
  // Videos mit Abschnitten erscheinen hier als einzelne Übungen
  const items = () => videos.filter(match).flatMap(v => { const ss = secsOf(v);
    if(!ss.length) return [{k:v.name, t:v.title, extra:''}];
    const hit = pq ? ss.filter(x => (x.name || '').toLowerCase().includes(pq)) : [];   // Suche trifft eine Übung: nur diese zeigen
    return (hit.length ? hit : ss).map(x => ({k:keyOf(v.name, x.id), t:x.name || v.title, extra:secLen(x)})); });
  const draw = () => { const vs = videos.filter(match), base = videos.filter(v => !pq || match({...v, fav:true, tags:[...pf, ...v.tags]}));
    $('#pchips').innerHTML = tagChips(tags, pf, base.length, vs);
    const list = items(); $('#pempty').hidden = list.length > 0; $('#pick').innerHTML = list.map(x => `<button data-v="${esc(x.k)}" class="${sel.has(x.k) ? 'on' : ''}">${thumb(x.k, x.extra)}<span>${esc(x.t)}</span></button>`).join(''); };
  sheet('Übungen wählen', `<div class="pickhead"><input class="searchbox" id="psearch" type="search" placeholder="Suchen" aria-label="Übungen suchen" autocomplete="off">
    <div class="chips" id="pchips"></div></div>
    <div class="pick" id="pick"></div><p class="muted" id="pempty" hidden style="margin:0;text-align:center">Nichts gefunden.</p>
    <div class="pickfoot"><button class="pill pill-white big press" id="pickok" disabled>Hinzufügen</button></div>`);
  $('#psearch').oninput = e => { pq = e.target.value.trim().toLowerCase(); draw(); };
  draw();
  $('#pchips').onclick = e => { const b = e.target.closest('.chip'); if(!b) return; const g = b.dataset.t;
    if(!g) pf.clear(); else pf.has(g) ? pf.delete(g) : pf.add(g); draw(); };
  $('#pick').onclick = e => { const b = e.target.closest('button'); if(!b) return; const n = b.dataset.v; sel.has(n) ? sel.delete(n) : sel.add(n); b.classList.toggle('on', sel.has(n));
    const ok = $('#pickok'); ok.disabled = !sel.size; ok.textContent = sel.size ? `${sel.size} hinzufügen` : 'Hinzufügen'; };
  $('#pickok').onclick = () => { sel.forEach(k => t.ex.push(exFromKey(k))); trChanged(t.id); closeSheet(); drawT(); island(`${sel.size} Übung${sel.size > 1 ? 'en' : ''} hinzugefügt`); };
}

/* ─── Infos aus der Caption ─── */
const capCache = new Map();
const capOf = v => { if(!v) return Caption.parse(''); const k = v.name + '|' + (v.caption || '').length; if(!capCache.has(k)) capCache.set(k, Caption.parse(v.caption)); return capCache.get(k); };
function presetFor(name){ const p = capOf(V(name)); return Caption.useful(p) ? Caption.preset(p) : {sets:3, mode:'wdh', val:10, rest:60}; }
/* Karussell: mehrere Videos aus demselben Post – die Übungsliste gehört der Reihe nach zu ihnen */
function carouselExercise(v){
  if(!v?.url) return '';
  const group = videos.filter(x => x.url === v.url).sort((a, b) => (a.index ?? 99) - (b.index ?? 99) || a.name.localeCompare(b.name));
  const ex = capOf(v).exercises;
  if(group.length < 2 || ex.length < group.length) return '';
  return ex[group.indexOf(v)] || '';
}
function tagHintsFor(v){ return Caption.tagHints(capOf(v), tagCounts().map(x => x[0])).filter(t => !v.tags.includes(t)); }

/* Ein oder mehrere Videos zu einem Training hinzufügen – bestehendes oder neues */
function addToTraining(names, done){
  sheet(names.length > 1 ? `${names.length} Videos zu welchem Training?` : 'Zu welchem Training?',
    trainings.map(t => `<button class="opt press" data-t="${t.id}"><div><strong>${esc(t.name)}</strong><span>${t.ex.length} Übungen</span></div></button>`).join('') +
    `<form class="newtr" id="newtr"><input class="note" id="newtrname" style="min-height:0;height:48px" placeholder="Neues Training, z. B. Kraft A" autocomplete="off" enterkeyhint="done">
      <button class="pill pill-white press" type="submit" id="newtrok" disabled>Erstellen</button></form>`);
  const keys = names.flatMap(expand);
  const finish = t => { keys.forEach(k => t.ex.push(exFromKey(k))); trChanged(t.id); closeSheet();
    island(`${keys.length > names.length ? keys.length + ' Übungen' : names.length > 1 ? names.length + ' Videos' : 'Video'} zu «${t.name}» hinzugefügt`); done && done(t); };
  $('#sheetContent .sh-body').onclick = e => { const b = e.target.closest('[data-t]'); if(b) finish(trainings.find(x => x.id === b.dataset.t)); };
  $('#newtrname').oninput = e => { $('#newtrok').disabled = !e.target.value.trim(); };
  $('#newtr').onsubmit = e => { e.preventDefault(); const name = $('#newtrname').value.trim(); if(!name) return;
    const t = {id:crypto.randomUUID().slice(0, 8), name, ex:[], log:[]}; trainings.push(t); finish(t); };
}

/* ─── Sammlung ─── */
function tagCounts(){ const n = {}; videos.forEach(v => v.tags.forEach(t => n[t] = (n[t] || 0) + 1)); return Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); }
function drawS(){
  const tags = tagCountsFav(); [...tagFs].forEach(t => { if(!tags.some(x => x[0] === t)) tagFs.delete(t); });
  $('#sSub').textContent = `${videos.length} Videos`;
  const base = videos.filter(v => !q || [v.title, v.note, v.uploader, v.caption, v.tags.join(' ')].join(' ').toLowerCase().includes(q));
  const list = base.filter(v => [...tagFs].every(t => hasTag(v, t)));
  $('#chips').innerHTML = tagChips(tags, tagFs, base.length, list);
  if(tagFs.size || q) $('#sSub').textContent = `${list.length} von ${videos.length} Videos`;
  $('#selbtn').textContent = selMode ? 'Fertig' : 'Auswählen';
  document.body.classList.toggle('selecting', selMode);
  $('#grid').innerHTML = list.map((v, i) => `<button class="vb press ${picked.has(v.name) ? 'picked' : ''}" data-v="${esc(v.name)}" style="animation-delay:${selMode ? 0 : Math.min(i, 12) * 25}ms">
    ${thumb(v.name, (v.fav ? `<span class="favb" aria-label="Favorit">${IC.star}</span>` : '') + (secsOf(v).length > 1 ? `<span class="nex">${secsOf(v).length} Übungen</span>` : '') + (v.duration ? `<span class="len">${Math.floor(v.duration / 60)}:${String(Math.round(v.duration % 60)).padStart(2, '0')}</span>` : ''))}
    <div class="m"><span>${esc(v.title)}</span><span class="tg">${esc(v.tags.join(', ') || 'ohne Tags')}</span><span class="a">@${esc(v.uploader)}</span></div></button>`).join('')
    || `<div class="card empty" style="grid-column:1/-1">${videos.length ? 'Nichts gefunden.' : 'Noch keine Videos. Tippe unten auf + und merk dir einen Link – Reel auf dem Mac lädt ihn.'}</div>`;
  updateBadge(); drawSelBar();
}
let selMode = false; const picked = new Set();
function drawSelBar(){
  const bar = $('#selbar'); bar.hidden = !selMode || view !== 'sammlung';
  $('#selcount').textContent = picked.size ? `${picked.size} ausgewählt` : 'Videos antippen';
  $('#seladd').disabled = !picked.size;
}
function setSel(on){ selMode = on; if(!on) picked.clear(); drawS(); }
$('#selbtn').onclick = () => setSel(!selMode);
$('#selcancel').onclick = () => setSel(false);
$('#seladd').onclick = () => addToTraining([...picked], t => { setSel(false); openT = t.id; go('training'); });
$('#chips').addEventListener('click', e => { const b = e.target.closest('.chip'); if(!b) return; const t = b.dataset.t;
  if(!t) tagFs.clear(); else tagFs.has(t) ? tagFs.delete(t) : tagFs.add(t); drawS(); });
/* Tag-Filter: gewählte Tags gelten zusammen (Kraft + Kettlebell = beides).
   Die übrigen Tags zeigen, wie viele Videos übrig blieben – Tags ohne Treffer verschwinden. */
function tagChips(tags, sel, total, list){
  return `<button class="chip press ${sel.size ? '' : 'on'}" data-t="">Alle <span class="c">${total}</span></button>` +
    tags.map(([t]) => { const on = sel.has(t), n = on ? list.length : list.filter(v => hasTag(v, t)).length;
      return on || n ? `<button class="chip press ${on ? 'on' : ''} ${t === FAV ? 'favchip' : ''}" data-t="${esc(t)}" aria-pressed="${on}">${t === FAV ? IC.star + 'Favoriten' : esc(t)}${on ? '' : ` <span class="c">${n}</span>`}</button>` : ''; }).join('');
}
$('#search').addEventListener('input', e => { q = e.target.value.trim().toLowerCase(); drawS(); });
$('#grid').addEventListener('click', e => { const b = e.target.closest('.vb'); if(!b) return;
  if(!selMode){ openVideo(b.dataset.v); return; }
  const n = b.dataset.v; picked.has(n) ? picked.delete(n) : picked.add(n); b.classList.toggle('picked', picked.has(n)); drawSelBar(); });

/* ─── Erfassen: Link merken, Warteliste, Eingang (Videos ohne Tags) ─── */
const inbox = () => videos.filter(v => !v.tags.length);
function updateBadge(){ const n = queue.length + inbox().length; const b = $('#badge'); b.textContent = n; b.hidden = !n; }

/* Tag-Vorschläge zum letzten Wort nach dem Komma */
function tagSuggest(inp, box){
  const parts = () => inp.value.split(',');
  const show = () => {
    const ps = parts(), cur = ps.at(-1).trim().toLowerCase(), done = new Set(ps.slice(0, -1).map(x => x.trim().toLowerCase()));
    const opts = tagCounts().map(x => x[0]).filter(t => !done.has(t.toLowerCase()) && (!cur || t.toLowerCase().includes(cur)) && t.toLowerCase() !== cur).slice(0, 12);
    box.hidden = !opts.length || document.activeElement !== inp;
    box.innerHTML = opts.map(t => { const i = cur ? t.toLowerCase().indexOf(cur) : -1;
      const lbl = i < 0 ? esc(t) : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + cur.length)) + '</mark>' + esc(t.slice(i + cur.length));
      return `<button type="button" class="chip press" data-t="${esc(t)}">${lbl}</button>`; }).join('');
  };
  const pick = t => { const ps = parts(); ps[ps.length - 1] = (ps.length > 1 ? ' ' : '') + t; inp.value = ps.join(',') + ', '; inp.focus(); show(); };
  inp.addEventListener('input', show); inp.addEventListener('focus', show);
  inp.addEventListener('blur', () => setTimeout(() => { if(document.activeElement !== inp) box.hidden = true; }, 150));
  inp.addEventListener('keydown', e => { if((e.key === 'Tab' || e.key === 'Enter') && !box.hidden && parts().at(-1).trim()){ const f = box.querySelector('.chip'); if(f){ e.preventDefault(); pick(f.dataset.t); } } });
  box.addEventListener('pointerdown', e => { const b = e.target.closest('.chip'); if(b){ e.preventDefault(); pick(b.dataset.t); } });
}

function openCapture(prefill = ''){
  sheet('Erfassen', `<form class="linkbox" id="addform">
      <div class="r"><svg class="ico" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>
        <input id="addurl" placeholder="Instagram-Link einfügen" aria-label="Instagram-Link" inputmode="url" autocomplete="off" value="${esc(prefill)}">
        ${navigator.clipboard?.readText && !matchMedia('(hover: none) and (pointer: coarse)').matches ? `<button class="pill pill-dark press" type="button" id="paste" ${prefill ? 'hidden' : ''}>Einsetzen</button>` : ''}
        <button class="pill pill-white press" type="submit">Merken</button></div>
      <div class="r tags"><svg class="ico" viewBox="0 0 24 24"><path d="M20 12 12 20l-9-9V4h7z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>
        <input id="addtags" placeholder="Tags, mit Komma getrennt (optional)" aria-label="Tags" autocomplete="off" autocapitalize="words" enterkeyhint="done"></div>
      <div class="tsugg" id="tsugg" hidden></div>
    </form>
    <div id="qwrap"></div><div id="inwrap"></div>`);
  drawQueue(); drawInbox();
  tagSuggest($('#addtags'), $('#tsugg'));
  $('#addform').onsubmit = submitLinks;
  const syncMerk = () => { const v = $('#addurl').value; if($('#paste')) $('#paste').hidden = !!v.trim();
    $('#addform button[type=submit]').disabled = !/https?:\/\/\S+/.test(v); };
  $('#addurl').oninput = syncMerk; syncMerk();
  if($('#paste')) $('#paste').onclick = async () => { try{ const t = await navigator.clipboard.readText(); const u = t.match(/https?:\/\/\S+/)?.[0];
    if(u){ $('#addurl').value = u; syncMerk(); $('#addtags').focus(); } else island('In der Zwischenablage ist kein Link', true); }catch{ island('Kein Zugriff auf die Zwischenablage – bitte von Hand einfügen', true); } };
  if(prefill) setTimeout(() => $('#addtags')?.focus(), 400);
}
function drawInbox(){
  const w = $('#inwrap'); if(!w) return;
  const inb = inbox().slice(0, 30), top0 = tagCounts().slice(0, 10).map(x => x[0]);
  w.innerHTML = inb.length ? `<div class="label" style="margin:4px 0 8px">Eingang · ${inbox().length} ohne Tags</div><div class="inbox" id="inbox">
      ${inb.map(v => { const hints = tagHintsFor(v), top = [...new Set([...hints, ...top0])].slice(0, 10); return `<div class="irow" data-v="${esc(v.name)}">${thumb(v.name)}
        <div><div class="nm">${esc(carouselExercise(v) || v.title)}</div><div class="ac">@${esc(v.uploader)}</div>
          <div class="tagrow">${top.map(t => `<button class="chip press ${hints.includes(t) ? 'hint' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('')}<input class="chip-add" placeholder="+ Tag" enterkeyhint="done" aria-label="Neuer Tag"></div></div></div>`; }).join('')}
    </div>` : '';
  $('#inbox')?.addEventListener('click', e => { const b = e.target.closest('.chip'); if(!b) return;
    const v = V(b.closest('.irow').dataset.v), t = b.dataset.t;
    const tags = v.tags.includes(t) ? v.tags.filter(x => x !== t) : [...v.tags, t];
    b.classList.toggle('on', tags.includes(t)); saveMeta(v, {tags}).then(updateBadge).catch(err => island('Nicht gespeichert: ' + err.message, true)); });
  $('#inbox')?.addEventListener('keydown', e => { if(e.key !== 'Enter' || !e.target.matches('.chip-add') || !e.target.value.trim()) return; e.preventDefault();
    const inp = e.target, v = V(inp.closest('.irow').dataset.v), t = cleanTags([inp.value])[0];
    if(!v.tags.includes(t)) saveMeta(v, {tags:[...v.tags, t]}).then(updateBadge);
    inp.insertAdjacentHTML('beforebegin', `<button class="chip press on" data-t="${esc(t)}">${esc(t)}</button>`); inp.value = ''; });
}
function drawQueue(){
  const w = $('#qwrap'); if(!w) return;
  w.innerHTML = queue.length ? `<div class="label" style="margin:4px 0 4px">Warteliste · Reel auf dem Mac lädt diese Links</div><div class="queue">` + queue.map((it, i) => `<div class="qrow">
    <span class="u">${esc(it.url.replace(/^https?:\/\/(www\.)?/, ''))}${it.tags?.length ? ` · ${esc(it.tags.join(', '))}` : ''}${it.detail ? `<br><small style="color:var(--bad)">${esc(it.detail)}</small>` : ''}</span>
    <span class="st ${it.status === 'fehler' ? 'err' : ''}">${it.status === 'fehler' ? 'Fehler' : it.status === 'lädt' ? 'lädt' : 'wartet auf Mac'}</span>
    ${it.status === 'fehler' ? `<button class="pill pill-dark press" data-retry="${i}">Nochmal</button>` : ''}<button class="icon-btn press" data-qdel="${i}" aria-label="Aus der Warteliste entfernen">${IC.x}</button></div>`).join('') + '</div>' : '';
  w.onclick = async e => {
    const r = e.target.closest('[data-retry]'), d = e.target.closest('[data-qdel]'); if(!r && !d) return;
    try{
      if(r){ const item = queue[+r.dataset.retry]; if(item.broken){ island('Dieser Eintrag ist leer – bitte entfernen und den Link neu merken', true); return; } const {file, rev, broken, ...data} = item; data.status = 'wartet'; data.detail = ''; await upload(file, JSON.stringify(data, null, 2)); item.status = 'wartet'; item.detail = ''; }
      else { const item = queue[+d.dataset.qdel]; await rpc('files/delete_v2', {path:item.file}); queue = queue.filter(x => x !== item); }
      drawQueue(); updateBadge();
    }catch(err){ island('Hat nicht geklappt: ' + err.message, true); }
  };
}
async function submitLinks(e){
  e.preventDefault();
  const urls = $('#addurl').value.split(/\s+/).filter(u => /^https?:\/\//.test(u));
  if(!urls.length){ island('Bitte einen Instagram-Link einfügen', true); return; }
  const tags = cleanTags($('#addtags').value.split(','));
  try{
    for(const url of urls){
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const item = {url, tags, note:'', added:new Date().toISOString(), status:'wartet'};
      const r = await upload(`/warteliste/${id}.json`, JSON.stringify(item, null, 2));
      queue.unshift({...item, file:r.path_lower, rev:r.rev});
    }
    $('#addurl').value = ''; $('#addtags').value = ''; $('#tsugg').hidden = true; $('#addurl').dispatchEvent(new Event('input')); document.activeElement?.blur(); drawQueue(); updateBadge();
    island('Gemerkt · lädt, sobald Reel auf dem Mac läuft');
  }catch(err){ island('Nicht gemerkt: ' + err.message, true); }
}
$('#addbtn').onclick = () => openCapture();

async function openVideo(name){
  const v = V(name); if(!v) return;
  const all = tagCounts().map(x => x[0]);
  const favBtn = () => `<button class="icon-btn press favbtn ${v.fav ? 'on' : ''}" id="vfav" aria-pressed="${v.fav}" aria-label="Favorit">${IC.star}</button>`;
  sheet(v.title, `<video id="svid" controls playsinline loop preload="metadata" poster="${thumbs.get(name)?.src || ''}"></video>
    <div><div class="label" style="margin-bottom:8px">Titel</div><input class="note titlein" id="vtitle" value="${esc(v.title)}" placeholder="${esc(titleOf({caption:v.caption, uploader:v.uploader}))}" autocomplete="off" enterkeyhint="done" aria-label="Titel"></div>
    <dl class="kv"><dt>Account</dt><dd>@${esc(v.uploader)}${v.uploader_name ? ` <span class="muted">${esc(v.uploader_name)}</span>` : ''}</dd>
      ${v.url ? `<dt>Original</dt><dd><a href="${esc(v.url)}" target="_blank" rel="noopener" style="color:var(--text)">Auf Instagram öffnen ↗</a></dd>` : ''}
      ${v.added ? `<dt>Hinzugefügt</dt><dd>${esc(v.added)}</dd>` : ''}</dl>
    <div><div class="label" style="margin-bottom:8px">Tags</div><div class="tagrow" id="vtags"></div></div>
    <div><div class="label" style="margin-bottom:8px">Notiz</div><textarea class="note" id="vnote" placeholder="z. B. 3 × 12, langsam ablassen">${esc(v.note)}</textarea></div>
    <div id="capbox"></div>
    ${v.caption ? `<details><summary class="label" style="cursor:pointer">Caption</summary><p class="muted" style="white-space:pre-line;margin:8px 0 0">${esc(v.caption)}</p></details>` : ''}
    <button class="cutopen press" id="vcut"><span><b>${secsOf(v).length ? `${secsOf(v).length} Übung${secsOf(v).length > 1 ? 'en' : ''} markiert` : 'Übungen markieren'}</b>
      <small>${secsOf(v).length ? esc(secsOf(v).map(x => x.name || 'Ohne Namen').join(' · ')) : capOf(v).exercises.length > 1 && !carouselExercise(v) ? `Die Caption nennt ${capOf(v).exercises.length} Übungen – teil das Video in einzelne Übungen auf` : 'Mehrere Übungen in einem Video? Teil es in Abschnitte auf'}</small></span>${IC.next}</button>
    <button class="pill pill-white big press" id="totr">Zu einem Training hinzufügen</button>
    <button class="pill big press" id="vdel" style="background:none;color:var(--text-3)">Video löschen</button>`, favBtn());
  $('#vfav').onclick = () => toggleFav(v, () => { const b = $('#vfav'); if(b){ b.classList.toggle('on', v.fav); b.setAttribute('aria-pressed', v.fav); } drawS(); });
  tempLink(name).then(u => { const el = $('#svid'); if(el) setupVideo(el, u); }).catch(e => island('Video lässt sich nicht laden: ' + e.message, true));
  const drawTags = () => {
    const hints = tagHintsFor(v);
    $('#vtags').innerHTML = [...new Set([...v.tags, ...hints, ...all])].map(t => `<button class="chip press ${v.tags.includes(t) ? 'on' : hints.includes(t) ? 'hint' : ''}" data-t="${esc(t)}" ${hints.includes(t) ? 'title="Vorschlag aus den Hashtags"' : ''}>${esc(t)}</button>`).join('') +
      `<input class="chip-add" id="newtag" placeholder="+ Tag" enterkeyhint="done">`;
    $('#newtag').onkeydown = ev => { if(ev.key === 'Enter' && ev.target.value.trim()){ ev.preventDefault(); setTags([...v.tags, ev.target.value]); } };
  };
  const setTags = async tags => { const tg = cleanTags(tags); try{ await saveMeta(v, {tags:tg}); drawTags(); }catch(e){ island('Nicht gespeichert: ' + e.message, true); } };
  drawTags();
  const drawCap = () => {
    const p = capOf(v), ex = carouselExercise(v), note = Caption.noteText(p), box = $('#capbox'); if(!box) return;
    if(!ex && !note){ box.innerHTML = ''; return; }
    const noteHas = note && (v.note || '').includes(note);
    box.innerHTML = `<div class="capcard"><div class="label">Aus der Caption</div>
      ${ex ? `<div class="capex">Übung in diesem Video: <b>${esc(ex)}</b></div>` : ''}
      ${note ? `<p class="captext">${esc(note)}</p>` : ''}
      <div class="caprow">${ex && v.title !== ex ? `<button class="pill pill-dark press" id="captitle">Als Titel übernehmen</button>` : ''}
        ${note && !noteHas ? `<button class="pill pill-dark press" id="capnote">${v.note ? 'Zur Notiz hinzufügen' : 'Als Notiz übernehmen'}</button>` : ''}</div></div>`;
    if($('#captitle')) $('#captitle').onclick = () => saveMeta(v, {title:ex}).then(() => { $('#sheetContent h2').textContent = ex; if($('#vtitle')) $('#vtitle').value = ex; drawCap(); island('Titel übernommen'); }).catch(e => island('Nicht gespeichert: ' + e.message, true));
    if($('#capnote')) $('#capnote').onclick = () => { const n = v.note ? v.note.trimEnd() + '\n\n' + note : note;
      saveMeta(v, {note:n}).then(() => { $('#vnote').value = n; drawCap(); island('In die Notiz übernommen'); }).catch(e => island('Nicht gespeichert: ' + e.message, true)); };
  };
  drawCap();
  $('#vtags').onclick = e => { const b = e.target.closest('.chip'); if(!b) return; const t = b.dataset.t; setTags(v.tags.includes(t) ? v.tags.filter(x => x !== t) : [...v.tags, t]); };
  $('#vtitle').onkeydown = e => { if(e.key === 'Enter'){ e.preventDefault(); e.target.blur(); } };
  $('#vtitle').onchange = e => { const t = e.target.value.trim();
    saveMeta(v, {title:t}).then(() => { e.target.value = v.title; $('#sheetContent h2').textContent = v.title; render(); island(t ? 'Titel gespeichert' : 'Titel aus der Caption wiederhergestellt'); })
      .catch(err => island('Nicht gespeichert: ' + err.message, true)); };
  $('#vnote').onchange = e => saveMeta(v, {note:e.target.value}).then(() => { island('Notiz gespeichert'); drawCap(); }).catch(err => island('Nicht gespeichert: ' + err.message, true));
  $('#totr').onclick = () => addToTraining([name]);
  $('#vcut').onclick = () => openCut(name);
  $('#vdel').onclick = () => confirmSheet('Video löschen?', 'Video, Vorschaubild und Infos verschwinden aus der Dropbox. Du findest sie danach noch einige Zeit unter «Gelöschte Dateien» auf dropbox.com.', 'Löschen', async () => {
    try{
      const base = name.replace(/\.[^.]+$/, '');
      await rpc('files/delete_batch', {entries:[name, base + '.json', base + '.jpg', ...Object.values(v.sthumbs || {})].filter(n => files.has(n)).map(n => ({path:'/videos/' + n}))});
      setVideos(videos.filter(x => x.name !== name)); drawS(); island('Gelöscht');
    }catch(e){ island('Löschen hat nicht geklappt: ' + e.message, true); }
  });
}

/* ─── Übungen markieren: ein Video in Abschnitte aufteilen ─── */
let CUT = null;
const CUTCOL = ['#e0a3ad','#9fc7a5','#a6b8dd','#e2c58f','#c3a6d8','#94cbc7','#d9a98f','#b7c48e'];
const f1 = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')},${Math.floor((t % 1) * 10 + 1e-6)}`;
const cutSorted = () => CUT.secs.sort((a, b) => a.start - b.start);
const cutEnd = i => CUT.secs[i + 1]?.start ?? CUT.dur;
function cutName(s){
  if(!s.auto) return s.name;
  const k = CUT.secs.filter(x => !x.skip).indexOf(s);
  return k >= 0 ? (CUT.cap[k] || '') : '';
}
function cutAt(t){ let r = -1; CUT.secs.forEach((s, i) => { if(t >= s.start) r = i; }); return r; }

async function openCut(name){
  const v = V(name); if(!v) return;
  closeSheet();
  CUT = {v, dur:v.duration || 0, cap:carouselExercise(v) ? [] : capOf(v).exercises, sel:-1, loop:-1, dirty:false, sure:false,
    secs:(v.sections || []).map(s => ({id:s.id, start:s.start, name:s.name || '', skip:!!s.skip, auto:false}))};
  cutSorted();
  const el = $('#cut'); el.hidden = false; el.scrollTop = 0; document.body.style.overflow = 'hidden';
  el.innerHTML = `<div class="cutin">
    <div class="cutbar"><button class="icon-btn press" id="cclose" aria-label="Schliessen">${IC.x}</button><h2>Übungen markieren</h2>
      <button class="pill pill-white press" id="csave">Sichern</button></div>
    <div class="cplayer" id="cplayer"><video id="cvid" playsinline preload="auto" poster="${thumbs.get(name)?.src || ''}"></video>
      <div class="ctag" id="ctag"></div><div class="cloopt" id="cloopt" hidden>Abschnitt in Schleife</div></div>
    <div><div class="ctl" id="ctl"><div class="ctrack" id="ctrack"></div><div id="cmarks"></div><div class="cph" id="cph"></div></div>
      <div class="ctimes"><span id="ctcur">0:00,0</span><span id="ctdur"></span></div></div>
    <div class="cctrl"><button class="cnudge press" data-n="-0.5">−0,5 s</button><button class="cplay press" id="cplay" aria-label="Abspielen">${IC.play}</button><button class="cnudge press" data-n="0.5">+0,5 s</button></div>
    <div class="chint" id="chint"></div>
    ${CUT.cap.length > 1 ? `<div class="ccap">${IC.list}<span>Die Caption nennt <b>${CUT.cap.length} Übungen</b>. Reel setzt die Namen der Reihe nach ein, sobald du Abschnitte markierst.</span></div>` : ''}
    <div class="label" style="padding:4px 4px 0">Abschnitte</div>
    <div class="card clist" id="clist"></div>
  </div>
  <button class="cfab" id="cmark">${IC.plus}Hier beginnt eine Übung</button>`;
  const vid = $('#cvid');
  vid.muted = soundOff;
  vid.addEventListener('loadedmetadata', () => { if(vid.duration && isFinite(vid.duration)){ CUT.dur = vid.duration; cutDraw(); } });
  vid.addEventListener('play', cutInfo); vid.addEventListener('pause', cutInfo);
  try{ vid.src = await tempLink(name); }catch(e){ island('Video lässt sich nicht laden: ' + e.message, true); }
  $('#cclose').onclick = cutClose;
  $('#csave').onclick = cutSave;
  $('#cplay').onclick = () => { if(vid.paused){ if(vid.currentTime >= CUT.dur - .05) vid.currentTime = 0; vid.play().catch(() => {}); } else vid.pause(); };
  $('#cvid').onclick = () => $('#cplay').click();
  document.querySelectorAll('.cnudge').forEach(b => b.onclick = () => cutNudge(+b.dataset.n));
  $('#cmark').onclick = cutMark;
  cutTimeline(); cutListEvents(); cutDraw();
  const loop = () => { if(!CUT) return;
    if(CUT.loop >= 0 && !vid.paused){ const s = CUT.secs[CUT.loop]; if(s && vid.currentTime >= cutEnd(CUT.loop)) vid.currentTime = s.start; }
    cutInfo(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
function cutClose(){
  if(CUT.dirty && !CUT.sure){ CUT.sure = true; const b = $('#cclose'); b.classList.add('warn'); b.innerHTML = 'Verwerfen?';
    setTimeout(() => { if(CUT && CUT.sure){ CUT.sure = false; b.classList.remove('warn'); b.innerHTML = IC.x; } }, 3000); return; }
  $('#cvid')?.pause(); CUT = null; const el = $('#cut'); el.hidden = true; el.innerHTML = ''; document.body.style.overflow = '';
}
async function cutSave(){
  const v = CUT.v, r1 = x => Math.round(x * 10) / 10;
  const sections = CUT.secs.map((s, i) => {
    const o = {id:s.id, name:s.skip ? '' : cutName(s).trim(), start:r1(s.start), end:r1(cutEnd(i))};
    if(s.skip) o.skip = true; return o; });
  const btn = $('#csave'); btn.disabled = true;
  try{ await saveMeta(v, {sections}); CUT.dirty = false; cutClose(); render();
    const n = sections.filter(x => !x.skip).length;
    island(n ? `${n} Übung${n > 1 ? 'en' : ''} gesichert` : 'Abschnitte entfernt'); }
  catch(e){ btn.disabled = false; island('Nicht gesichert: ' + e.message, true); }
}
function cutChanged(){ CUT.dirty = true; cutDraw(); }
function cutDraw(){ if(!CUT) return; cutTrack(); cutList(); cutInfo(); }
function cutTrack(){
  const D = CUT.dur || 1, ss = CUT.secs;
  $('#ctrack').innerHTML = `<div class="cseg off" style="width:${(ss.length ? ss[0].start : D) / D * 100}%"></div>` +
    ss.map((s, i) => `<div class="cseg ${i === CUT.sel ? 'sel' : ''} ${s.skip ? 'off' : ''}" style="width:${(cutEnd(i) - s.start) / D * 100}%;${s.skip ? '' : 'background:' + CUTCOL[i % CUTCOL.length]}"></div>`).join('');
  $('#cmarks').innerHTML = ss.map((s, i) => `<div class="cmk ${i === CUT.sel ? 'sel' : ''}" data-m="${i}" style="left:${s.start / D * 100}%"></div>`).join('');
  $('#ctdur').textContent = CUT.dur ? f1(CUT.dur).replace(/,\d$/, '') : '';
}
function cutList(){
  const ss = CUT.secs;
  $('#clist').innerHTML = ss.length ? ss.map((s, i) => `<div class="csec ${i === CUT.sel ? 'sel' : ''} ${s.skip ? 'skip' : ''}" data-i="${i}">
      <i class="cdot" style="background:${s.skip ? 'var(--surface-3)' : CUTCOL[i % CUTCOL.length]}"></i>
      <div><input value="${esc(s.skip ? 'Kein Übungsteil' : cutName(s))}" placeholder="Name der Übung" data-name="${i}" ${s.skip ? 'disabled' : ''} autocomplete="off" enterkeyhint="done">
        <span class="t">${f1(s.start)} – ${f1(cutEnd(i))} · ${(cutEnd(i) - s.start).toFixed(1).replace('.', ',')} s</span></div>
      <button class="cmini press ${CUT.loop === i ? 'on' : ''}" data-loop="${i}" aria-label="In Schleife abspielen">${IC.loop}</button>
      <button class="cmini press" data-del="${i}" aria-label="Markierung entfernen">${IC.x}</button></div>`).join('') +
      `<div class="muted" style="padding:8px 10px 6px;font-size:12px">Tipp auf einen Abschnitt, um ihn auszuwählen und mit ±0,5 s zu verschieben. Langes Drücken schaltet «Kein Übungsteil» um, etwa für ein Outro.</div>`
    : `<div class="cempty">Noch keine Abschnitte.<br>Spiel das Video ab und tippe unten auf «Hier beginnt eine Übung», sobald eine neue Übung anfängt. Was vor der ersten Markierung liegt, zählt nicht als Übung.</div>`;
}
function cutInfo(){
  if(!CUT) return; const vid = $('#cvid'), t = vid?.currentTime || 0, D = CUT.dur || 1;
  const i = cutAt(t), s = CUT.secs[i];
  const n = s ? (s.skip ? 'Kein Übungsteil' : cutName(s) || 'Ohne Namen') : CUT.secs.length ? 'Vor der ersten Markierung' : '';
  const tag = $('#ctag'); tag.hidden = !n; tag.innerHTML = `<i style="background:${s && !s.skip ? CUTCOL[i % CUTCOL.length] : 'var(--text-3)'}"></i>${esc(n)}`;
  $('#cloopt').hidden = CUT.loop < 0;
  $('#ctcur').textContent = f1(t);
  $('#cph').style.left = Math.min(100, t / D * 100) + '%';
  const playing = vid && !vid.paused; if($('#cplay').dataset.p !== String(playing)){ $('#cplay').dataset.p = playing; $('#cplay').innerHTML = playing ? IC.pause : IC.play; }
  const near = !CUT.dur || CUT.secs.some(x => Math.abs(x.start - t) < .4) || t >= CUT.dur - .4;
  $('#cmark').disabled = near;
  $('#chint').textContent = CUT.sel >= 0 && CUT.secs[CUT.sel] ? `Markierung bei ${f1(CUT.secs[CUT.sel].start)} ausgewählt – ±0,5 s verschiebt sie` : '';
}
function cutSeek(t){ const vid = $('#cvid'); if(vid) vid.currentTime = Math.max(0, Math.min(CUT.dur || 0, t)); cutInfo(); }
function cutMove(i, t){
  const ss = CUT.secs, lo = i ? ss[i - 1].start + .5 : 0, hi = i < ss.length - 1 ? ss[i + 1].start - .5 : CUT.dur - .5;
  ss[i].start = Math.round(Math.max(lo, Math.min(hi, t)) * 10) / 10; cutSeek(ss[i].start); cutChanged();
}
function cutNudge(d){ if(CUT.sel >= 0) cutMove(CUT.sel, CUT.secs[CUT.sel].start + d); else cutSeek(($('#cvid')?.currentTime || 0) + d); }
function cutMark(){
  const t = Math.round(($('#cvid')?.currentTime || 0) * 10) / 10;
  if(!CUT.dur || CUT.secs.some(x => Math.abs(x.start - t) < .4) || t >= CUT.dur - .4) return;
  const s = {id:Math.random().toString(36).slice(2, 8), start:t, name:'', skip:false, auto:true};
  CUT.secs.push(s); cutSorted(); CUT.sel = CUT.secs.indexOf(s); navigator.vibrate?.(12); cutChanged();
}
function cutTimeline(){
  const tl = $('#ctl'); let drag = null;
  const at = e => { const r = tl.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (CUT.dur || 0); };
  tl.addEventListener('pointerdown', e => { if(!CUT.dur) return; const mk = e.target.closest('.cmk');
    tl.setPointerCapture(e.pointerId);
    if(mk){ CUT.sel = +mk.dataset.m; $('#cvid').pause();
      // Abstand zwischen Finger und Markierung merken – sie springt nicht unter den Finger
      drag = {mark:true, off:at(e) - CUT.secs[CUT.sel].start, x0:e.clientX, moved:false}; cutTrack(); cutList(); cutInfo(); return; }
    drag = {mark:false}; if(CUT.sel >= 0){ CUT.sel = -1; cutTrack(); cutList(); } cutSeek(at(e)); });
  tl.addEventListener('pointermove', e => { if(!drag) return;
    if(drag.mark){ if(!drag.moved && Math.abs(e.clientX - drag.x0) < 5) return; drag.moved = true; cutMove(CUT.sel, at(e) - drag.off); }
    else cutSeek(at(e)); });
  ['pointerup', 'pointercancel'].forEach(ev => tl.addEventListener(ev, () => { if(drag?.mark && !drag.moved) cutSeek(CUT.secs[CUT.sel]?.start ?? 0); drag = null; }));
}
function cutListEvents(){
  const list = $('#clist'); let lp = null, long = false;
  list.addEventListener('click', e => {
    if(long){ long = false; return; }
    const row = e.target.closest('.csec'); if(!row) return; const i = +row.dataset.i, s = CUT.secs[i];
    if(e.target.closest('[data-del]')){ const [gone] = CUT.secs.splice(i, 1); CUT.sel = -1; if(CUT.loop === i) CUT.loop = -1; else if(CUT.loop > i) CUT.loop--; cutChanged();
      island('Markierung entfernt', false, {label:'Rückgängig', fn:() => { if(!CUT || CUT.secs.includes(gone)) return; CUT.secs.push(gone); cutSorted(); cutChanged(); }}); return; }
    if(e.target.closest('[data-loop]')){ CUT.loop = CUT.loop === i ? -1 : i; if(CUT.loop >= 0){ cutSeek(s.start); $('#cvid').play().catch(() => {}); } cutDraw(); return; }
    if(e.target.matches('input')){ if(CUT.sel !== i){ CUT.sel = i; cutTrack(); row.parentNode.querySelectorAll('.csec').forEach(r => r.classList.toggle('sel', r === row)); } return; }
    CUT.sel = CUT.sel === i ? -1 : i; cutSeek(s.start); cutDraw();
  });
  list.addEventListener('input', e => { const i = e.target.dataset.name; if(i == null) return; const s = CUT.secs[+i]; s.name = e.target.value; s.auto = false; CUT.dirty = true; cutInfo(); });
  list.addEventListener('keydown', e => { if(e.key === 'Enter' && e.target.matches('input')){ e.preventDefault(); e.target.blur(); } });
  // Namen der anderen automatisch benannten Abschnitte nachführen, sobald ein Feld verlassen wird
  list.addEventListener('focusout', e => { if(e.target.matches('input')) setTimeout(() => { if(CUT && !list.contains(document.activeElement)) cutList(); }, 0); });
  list.addEventListener('pointerdown', e => { const row = e.target.closest('.csec'); if(!row || e.target.closest('button,input')) return; long = false;
    lp = setTimeout(() => { long = true; const s = CUT.secs[+row.dataset.i]; s.skip = !s.skip; navigator.vibrate?.(12); cutChanged(); }, 500); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => list.addEventListener(ev, () => clearTimeout(lp)));
}
function cutKey(e){
  if(e.key === 'Escape'){ cutClose(); return; }
  if(e.key === ' '){ e.preventDefault(); $('#cplay').click(); }
  else if(e.key === 'm' || e.key === 'Enter'){ e.preventDefault(); cutMark(); }
  else if(e.key === 'ArrowLeft' || e.key === 'ArrowRight'){ e.preventDefault(); cutNudge((e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? .1 : .5)); }
}

/* ─── Trainingsmodus ─── */
let W = null, timer = null, wake = null;
async function startWork(t, from = 0){
  if(!t || !t.ex.length) return;
  W = {t, i:from > 0 && from < t.ex.length ? from : 0, set:1, rest:0, run:null, start:Date.now()}; $('#work').hidden = false; document.body.style.overflow = 'hidden';
  try{ wake = await navigator.wakeLock?.request('screen'); }catch{}
  drawW(); t.ex.slice(W.i, W.i + 3).filter(e => e.v).forEach(e => tempLink(e.v).catch(() => {}));
}
function stopWork(save){
  clearInterval(timer);
  if(save){ W.t.log = [...(W.t.log || []), {date:today(), min:Math.max(1, Math.round((Date.now() - W.start) / 60000))}]; trChanged(W.t.id); island(`«${W.t.name}» eingetragen`); }
  W = null; $('#work').hidden = true; document.body.style.overflow = ''; try{ wake?.release(); }catch{} wake = null; drawT();
}
function drawW(){
  const t = W.t;
  if(W.i >= t.ex.length){
    const m = Math.max(1, Math.round((Date.now() - W.start) / 60000)), sets = t.ex.reduce((s, e) => s + e.sets, 0);
    $('#work').innerHTML = `<div class="done"><span class="muted">${esc(t.name)}</span><div class="n">Geschafft</div><span class="muted">${sets} Sätze · ${m} min</span>
      <button class="pill pill-white press" id="wfin" style="margin-top:14px;height:48px;padding:0 24px">Eintragen und fertig</button>
      <button class="pill pill-dark press" id="wnolog">Ohne Eintrag schliessen</button></div>`;
    $('#wfin').onclick = () => stopWork(true); $('#wnolog').onclick = () => stopWork(false); return;
  }
  const e = t.ex[W.i], v = e.v ? V(e.v) : null;
  const next = W.set < e.sets ? `Danach Satz ${W.set + 1}` : t.ex[W.i + 1] ? `Danach ${exTitle(t.ex[W.i + 1])}` : 'Danach fertig';
  const sec = e.v ? secOf(e.v, e.s) : null, vkey = e.v ? keyOf(e.v, sec ? e.s : null) : '';
  const keepVid = e.v && $('#wvid')?.dataset.v === vkey ? $('#wvid') : null;
  $('#work').innerHTML = `<div class="wbar"><button class="icon-btn press" id="wquit" aria-label="Training beenden">${IC.x}</button>
      <div class="mid">Übung ${W.i + 1} von ${t.ex.length}</div><button class="pill pill-dark press" id="wskip">Überspringen</button></div>
    <div class="prog">${t.ex.map((x, j) => `<i class="${j < W.i ? 'd' : j === W.i ? 'c' : ''}"></i>`).join('')}</div>
    <div class="wstage" id="wstage">
      ${W.rest > 0 ? `<div class="rest"><span class="label">Pause</span><span class="n" id="rn">${W.rest}</span><button class="pill pill-dark press" id="rskip" style="margin-top:10px">Weiter</button></div>` : ''}</div>
    <div class="wpanel"><div class="nm">${esc(exTitle(e))}${v?.note ? ` · ${esc(v.note)}` : ''}</div>
      <div class="big"><span id="amt">${W.run != null ? W.run + ' s' : amount(e)}</span><small>${e.kg ? kgTxt(e.kg) + ' · ' : ''}Satz ${W.set} von ${e.sets}</small></div>
      <div class="row">${e.mode === 'zeit' && W.run == null ? `<button class="pill pill-dark press" id="wtime">Timer starten</button>` : ''}<button class="pill pill-white press" id="wdone">Satz erledigt</button></div>
      <div class="next">${esc(next)}</div></div>`;
  const stage = $('#wstage');
  if(keepVid) stage.prepend(keepVid);
  else if(!e.v) stage.insertAdjacentHTML('afterbegin', `<div class="freeex">${esc(e.name || 'Übung')}</div>`);
  else if(v){ const vid = document.createElement('video'); vid.id = 'wvid'; vid.dataset.v = vkey; Object.assign(vid, {loop:true, playsInline:true, controls:true});
    vid.poster = (thumbs.get(vkey) || thumbs.get(e.v))?.src || ''; stage.prepend(vid); clipTo(vid, sec); tempLink(e.v).then(u => setupVideo(vid, u + (sec ? '#t=' + sec.start : ''))).catch(() => {}); }
  $('#wquit').onclick = () => stopWork(false);
  $('#wskip').onclick = () => { clearInterval(timer); W.i++; W.set = 1; W.rest = 0; W.run = null; drawW(); };
  $('#wdone').onclick = finishSet;
  if($('#rskip')) $('#rskip').onclick = () => { clearInterval(timer); W.rest = 0; drawW(); };
  if($('#wtime')) $('#wtime').onclick = () => { W.run = e.val; drawW(); clearInterval(timer);
    timer = setInterval(() => { W.run--; const a = $('#amt'); if(a) a.textContent = W.run + ' s'; if(W.run <= 0){ clearInterval(timer); beep(); finishSet(); } }, 1000); };
}
function finishSet(){
  clearInterval(timer); const e = W.t.ex[W.i]; W.run = null;
  if(W.set < e.sets) W.set++; else { W.i++; W.set = 1; if(W.t.ex[W.i]?.v) tempLink(W.t.ex[W.i].v).catch(() => {}); }
  if(e.rest > 0 && W.i < W.t.ex.length){ W.rest = e.rest; drawW();
    timer = setInterval(() => { W.rest--; const r = $('#rn'); if(r) r.textContent = W.rest; if(W.rest <= 0){ clearInterval(timer); beep(); drawW(); } }, 1000); }
  else { W.rest = 0; drawW(); }
}
/* Nur einen Abschnitt in Schleife zeigen */
function clipTo(vid, sec){
  if(!sec) return;
  vid.addEventListener('loadedmetadata', () => { vid.currentTime = sec.start; }, {once:true});
  vid.addEventListener('timeupdate', () => { const t = vid.currentTime;
    if(t >= sec.end - .05 || t < sec.start - .3){ vid.currentTime = sec.start; if(vid.paused && t >= sec.end - .05) vid.play().catch(() => {}); } });
  vid.addEventListener('ended', () => { vid.currentTime = sec.start; vid.play().catch(() => {}); });
}
let actx = null;
function beep(){ try{ actx = actx || new AudioContext(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(.15, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(.001, actx.currentTime + .35); o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + .35); navigator.vibrate?.(150); }catch{} }

/* iOS-Home-Bildschirm-App: der Viewport ist bis zum ersten Scrollen um die Statusleiste zu kurz.
   Dock, Blätter und Trainingsmodus richten sich deshalb dort nach der echten Bildschirmhöhe. */
function fitScreen(){
  const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  const land = matchMedia('(orientation: landscape)').matches;
  const sh = land ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
  const on = standalone && Math.abs(sh - innerHeight) <= 140;
  document.documentElement.classList.toggle('fit', on);
  if(on){ document.documentElement.style.setProperty('--sh', sh + 'px'); document.documentElement.style.setProperty('--gap', Math.max(0, sh - innerHeight) + 'px'); }
}
/* iOS rechnet den sichtbaren Bereich erst nach einem Scroll richtig – beim Öffnen und Zurückkehren einmal kurz anstossen */
function nudgeViewport(){
  if(!document.documentElement.classList.contains('fit')) return;
  const b = document.body, prev = b.style.minHeight;
  b.style.minHeight = 'calc(100vh + 4px)';
  requestAnimationFrame(() => { const y = scrollY; scrollTo(0, y + 2);
    requestAnimationFrame(() => { scrollTo(0, y); b.style.minHeight = prev; fitScreen(); }); });
}
addEventListener('load', () => setTimeout(nudgeViewport, 50));
addEventListener('pageshow', () => setTimeout(nudgeViewport, 50));
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') setTimeout(nudgeViewport, 50); });
fitScreen(); addEventListener('resize', fitScreen); addEventListener('orientationchange', () => setTimeout(fitScreen, 300));

document.addEventListener('keydown', e => {
  if(e.target.closest('input,textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
  if(e.key === 'Escape' && CUT){ cutKey(e); return; }
  if(e.key === 'Escape'){ if($('#sheet').classList.contains('open')) closeSheet(); return; }
  if(CUT){ cutKey(e); return; }
  if(W){ if(e.key === ' ' || e.key === 'Enter'){ e.preventDefault(); ($('#rskip') || $('#wdone') || $('#wfin'))?.click(); } return; }
  if(e.key === 't'){ openT = null; go('training'); } else if(e.key === 's') go('sammlung'); else if(e.key === 'n'){ e.preventDefault(); openCapture(); }
  else if(e.key === '/' && view === 'sammlung'){ e.preventDefault(); $('#search').focus(); }
});

/* ─── Vorschau bei langem Drücken (Sammlung, Trainings, Auswahl, Eingang) ─── */
{
  let timer = null, start = null, open = false, suppress = false, tile = null;
  const tileOf = el => el.closest('.vb .thumb, .pick button .thumb, .ex .thumb, [data-th]') || el.closest('.vb');
  // Kachel-Rechteck auf das Video abbilden (gleicher Weg hinein und hinaus)
  const fromTile = (box, r) => { const v = box.querySelector('video').getBoundingClientRect(), b = box.getBoundingClientRect();
    const s = Math.min(r.width / v.width, r.height / v.height); return `translate(${r.left + r.width / 2 - (v.left + v.width / 2)}px,${r.top + r.height / 2 - (v.top + v.height / 2)}px) scale(${s})`; };
  const target = el => el.closest('.vb')?.dataset.v || el.closest('[data-th]')?.dataset.th || '';
  const show = key => {
    const [name, sid] = splitKey(key), v = V(name); if(!v) return;
    const sec = secOf(name, sid);   // Übung aus einem aufgeteilten Video: nur diesen Abschnitt zeigen
    open = true; suppress = true; navigator.vibrate?.(10);
    const r = tile?.getBoundingClientRect(); tile?.classList.remove('pressing');
    const o = $('#peek'); o.hidden = false;
    o.innerHTML = `<div class="peekbox"><video id="peekvid" playsinline loop poster="${(thumbs.get(key) || thumbs.get(name))?.src || ''}"></video>
      <div class="peekmeta"><b>${esc(sec?.name || v.title)}</b><span>@${esc(v.uploader)}${v.tags.length ? ' · ' + esc(v.tags.join(', ')) : ''}</span></div></div>`;
    const box = o.querySelector('.peekbox');
    if(r && !reduceMotion.matches){ box.style.transition = 'none'; box.style.transform = fromTile(box, r); box.getBoundingClientRect(); box.style.transition = ''; }
    requestAnimationFrame(() => { o.classList.add('on'); box.style.transform = ''; });
    clipTo($('#peekvid'), sec);
    tempLink(name).then(u => { const el = $('#peekvid'); if(el && open) setupVideo(el, u + (sec ? '#t=' + sec.start : '')); }).catch(() => {});
  };
  const unpress = () => { tile?.classList.remove('pressing'); };
  const hide = () => { clearTimeout(timer); timer = null; unpress(); if(!open) return; open = false;
    const o = $('#peek'); o.classList.remove('on'); const vid = $('#peekvid'); vid?.pause();
    const box = o.querySelector('.peekbox'), r = tile?.isConnected && tile.getBoundingClientRect();
    if(box && r && !reduceMotion.matches) box.style.transform = fromTile(box, r);
    setTimeout(() => { if(!open){ o.hidden = true; o.innerHTML = ''; } }, 320); };
  document.addEventListener('pointerdown', e => {
    if(e.button > 0 || W || CUT) return; const name = target(e.target); if(!name || !V(splitKey(name)[0])) return;
    start = {x:e.clientX, y:e.clientY}; clearTimeout(timer);
    unpress(); tile = tileOf(e.target); tile?.classList.add('pressing');   // Kachel gibt langsam nach: «gleich passiert etwas»
    timer = setTimeout(() => show(name), 420);
  });
  document.addEventListener('pointermove', e => { if(timer && !open && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10){ clearTimeout(timer); timer = null; unpress(); } });
  ['pointerup', 'pointercancel'].forEach(t => document.addEventListener(t, () => { if(open) hide(); else { clearTimeout(timer); timer = null; unpress(); } }));
  addEventListener('blur', hide);
  // Klick nach einer Vorschau nicht als Antippen werten
  document.addEventListener('click', e => { if(suppress){ suppress = false; e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('contextmenu', e => { if(target(e.target)) e.preventDefault(); });
}

/* ═══════════ Start ═══════════ */
$('#logout').onclick = logout;
$('#reload').onclick = () => loadAll().then(() => island('Aktualisiert')).catch(e => island(e.message, true));
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible' && auth && !W) loadAll().catch(() => {}); else if(trDirty.size) saveTrainings(); });

(async () => {
  const p = new URLSearchParams(location.search);
  if(!APP_KEY){ $('#gate').hidden = false; $('#gateText').textContent = 'Der Dropbox-App-Key fehlt noch in config.js.'; $('#connect').hidden = true; return; }
  try{
    if(p.get('code')){ await finishLogin(p.get('code')); history.replaceState(null, '', REDIRECT);
      try{ const add = sessionStorage.getItem('reel.add'); if(add){ p.set('add', add); sessionStorage.removeItem('reel.add'); } }catch{} }
    else if(p.get('error')){ history.replaceState(null, '', REDIRECT); island('Dropbox-Anmeldung abgebrochen', true); }
  }catch(e){ island(e.message, true); }
  if(!auth){ $('#gate').hidden = false; $('#connect').onclick = login; return; }
  const addUrl = (p.get('add') || p.get('text') || '').match(/https?:\/\/\S+/)?.[0] || '';
  if(addUrl) history.replaceState(null, '', REDIRECT);
  $('#app').hidden = false; go('training');
  if(addUrl) openCapture(addUrl);
  try{ await loadAll(); }
  catch(e){ if(String(e.message).startsWith('Anmeldung fehlgeschlagen')){ logout(); return; } island('Dropbox nicht erreichbar: ' + e.message, true); $('#sync').textContent = 'Offline – zeigt den letzten Stand'; }
})();
}

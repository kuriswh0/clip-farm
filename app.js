// Clip Farm: a Twitch-chat-driven clip queue. Everything lives in memory in this tab.
{
const CFG = Object.assign({clientId:'', blockedWords:[], blockedTwitchLabels:[], maxMinutes:0, perViewerLimit:0}, window.CF_CONFIG || {});
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clock = (sec=true) => new Date().toLocaleTimeString([], sec ? {hour:'numeric',minute:'2-digit',second:'2-digit'} : {hour:'numeric',minute:'2-digit'});
const fmt = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s/3600), m = Math.floor(s%3600/60), x = String(s%60).padStart(2,'0'); return h ? `${h}:${String(m).padStart(2,'0')}:${x}` : `${m}:${x}`; };
const safeImg = u => /^https:\/\/[^\s"'()<>\\]+$/.test(u || '') ? u : '';
const REDIRECT = location.origin + location.pathname;

/* ---------- theme ---------- */
const root = document.documentElement;
const themeBtn = () => { const d = root.dataset.theme === 'dark'; $('theme').textContent = d ? '☀' : '☾'; $('theme').setAttribute('aria-label', d ? 'Switch to light mode' : 'Switch to dark mode'); };
root.dataset.theme = 'dark';
try { const s = localStorage.getItem('cf-theme'); if (s === 'light' || s === 'dark') root.dataset.theme = s; } catch(e) {}
themeBtn();
$('theme').onclick = () => { root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'; try { localStorage.setItem('cf-theme', root.dataset.theme); } catch(e) {} themeBtn(); };

/* ---------- feedback ---------- */
let toastT;
const toast = (m, ms=2500, good=false) => { const e = $('toast'); e.textContent = m; e.classList.toggle('good', good); e.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('show'), ms); };
document.addEventListener('pointerdown', e => { const b = e.target.closest('button'); if (!b || b.disabled || b.id === 'hov') return; b.classList.remove('tap'); void b.offsetWidth; b.classList.add('tap'); });
document.addEventListener('animationend', e => e.target.classList?.remove('tap'));

/* ---------- auth (Twitch implicit grant, token kept in memory only) ---------- */
let token = null, me = null, validateT = null;
const helix = async (path) => {
  const r = await fetch('https://api.twitch.tv/helix/' + path, {headers: {'Client-Id': CFG.clientId, 'Authorization': 'Bearer ' + token}});
  if (r.status === 401) { signOut('Your Twitch login expired. Log in again.'); throw new Error('unauthorized'); }
  if (!r.ok) throw new Error('helix ' + r.status);
  return r.json();
};
async function validate() {
  const r = await fetch('https://id.twitch.tv/oauth2/validate', {headers: {'Authorization': 'OAuth ' + token}});
  if (!r.ok) throw new Error('invalid');
  return r.json();
}
function startLogin() {
  const state = crypto.randomUUID();
  try { sessionStorage.setItem('cf-state', state); } catch(e) { toast('Your browser is blocking site storage, which the Twitch login needs. Allow it for this site and try again.', 6000); return; }
  const u = new URL('https://id.twitch.tv/oauth2/authorize');
  u.search = new URLSearchParams({response_type:'token', client_id:CFG.clientId, redirect_uri:REDIRECT, scope:'chat:read', state}).toString();
  location.href = u;
}
async function signOut(msg) {
  const t = token; token = null; me = null; clearInterval(validateT);
  if (joined) setJoin(false, true);
  irc.close();
  if (t) fetch('https://id.twitch.tv/oauth2/revoke', {method:'POST', body:new URLSearchParams({client_id:CFG.clientId, token:t})}).catch(()=>{});
  $('app').classList.add('hidden'); $('login').classList.remove('hidden');
  const e = $('loginerr'); e.textContent = msg || ''; e.classList.toggle('hidden', !msg);
}
$('go').onclick = startLogin;
$('logout').onclick = () => signOut('Logged out. Nothing from this session was kept.');

async function boot() {
  if (!CFG.clientId) { $('setup').classList.remove('hidden'); $('go').disabled = true; $('redir').textContent = REDIRECT; return; }
  const h = new URLSearchParams(location.hash.slice(1)), q = new URLSearchParams(location.search);
  if (h.has('access_token') || q.has('error')) history.replaceState(null, '', location.pathname);
  let want = null; try { want = sessionStorage.getItem('cf-state'); sessionStorage.removeItem('cf-state'); } catch(e) {}
  if (q.has('error')) { signOut(q.get('error') === 'access_denied' ? 'Login was cancelled.' : 'Twitch login failed: ' + (q.get('error_description') || q.get('error'))); return; }
  if (!h.has('access_token')) return;
  if (!want || h.get('state') !== want) { signOut('Login check failed. Please try again.'); return; }
  token = h.get('access_token');
  try { me = await validate(); } catch(e) { token = null; signOut('Twitch didn\'t accept the login. Please try again.'); return; }
  validateT = setInterval(() => validate().catch(() => signOut('Your Twitch login expired. Log in again.')), 3600e3);
  $('login').classList.add('hidden'); $('app').classList.remove('hidden');
  $('who').textContent = 'Signed in as ' + me.login;
  $('chan').value = me.login; $('chan').focus(); $('chan').select();
  irc.open();
}

/* ---------- Twitch chat (IRC over WebSocket, read-only) ---------- */
const irc = {
  ws: null, want: false, tries: 0, room: null,
  open() {
    this.want = true;
    const ws = this.ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
    ws.onopen = () => { this.tries = 0; ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands'); ws.send('PASS oauth:' + token); ws.send('NICK ' + me.login); if (this.room) ws.send('JOIN #' + this.room); };
    ws.onmessage = e => e.data.split('\r\n').forEach(l => l && this.line(l));
    ws.onclose = () => { if (this.ws !== ws || !this.want || !token) return; const d = Math.min(30, 2 ** this.tries++); note(`<span class="blk">Chat connection lost, reconnecting in ${d}s…</span>`); setTimeout(() => this.want && token && this.open(), d * 1000); };
  },
  close() { this.want = false; this.room = null; try { this.ws?.close(); } catch(e) {} this.ws = null; },
  send(s) { if (this.ws?.readyState === 1) this.ws.send(s); },
  join(c) { this.room = c; this.send('JOIN #' + c); },
  part() { if (this.room) this.send('PART #' + this.room); this.room = null; },
  line(raw) {
    let tags = {}, l = raw;
    if (l[0] === '@') { const i = l.indexOf(' '); l.slice(1, i).split(';').forEach(kv => { const j = kv.indexOf('='); tags[kv.slice(0, j)] = kv.slice(j + 1).replace(/\\s/g, ' ').replace(/\\:/g, ';').replace(/\\\\/g, '\\'); }); l = l.slice(i + 1); }
    let prefix = ''; if (l[0] === ':') { const i = l.indexOf(' '); prefix = l.slice(1, i); l = l.slice(i + 1); }
    const ti = l.indexOf(' :'), trail = ti >= 0 ? l.slice(ti + 2) : '', parts = (ti >= 0 ? l.slice(0, ti) : l).split(' '), cmd = parts[0];
    if (cmd === 'PING') return this.send('PONG :' + trail);
    if (cmd === 'RECONNECT') { try { this.ws.close(); } catch(e) {} return; }
    if (cmd === 'NOTICE' && /auth/i.test(trail)) return signOut('Twitch chat refused the login. Log in again.');
    if (cmd === 'JOIN' && prefix.split('!')[0] === me?.login) return note(`<span class="ok">Joined #${esc(parts[1].slice(1))} (read-only)</span>`);
    if (cmd === 'NOTICE' && trail) return note(`<span class="tag">Twitch: ${esc(trail)}</span>`);
    if (cmd === 'ROOMSTATE' && tags['room-id']) return loadEmotes(tags['room-id']);
    if (cmd === 'PRIVMSG') onChat({login: prefix.split('!')[0], name: tags['display-name'] || prefix.split('!')[0], color: tags.color, badges: tags.badges || '', emotes: tags.emotes || '', text: trail.replace(/^\u0001ACTION (.*)\u0001$/, '$1')});
  }
};

/* ---------- link parsing ---------- */
const SRC = {yt:['YouTube','#ff3355'], ys:['YouTube Shorts','#ff3355'], tw:['Twitch clip','#a970ff'], ig:['Instagram Reel','#e1306c'], tt:['TikTok','#25f4ee']};
function parseLink(tok) {
  let u; try { u = new URL(/^https?:\/\//i.test(tok) ? tok : 'https://' + tok); } catch(e) { return null; }
  const host = u.hostname.replace(/^(www|m|music|mobile|vm)\./, ''), p = u.pathname;
  let m;
  if (host === 'youtube.com') {
    if ((m = p.match(/^\/shorts\/([\w-]{11})/))) return {s:'ys', id:m[1], url:`https://www.youtube.com/shorts/${m[1]}`};
    const v = u.searchParams.get('v') || (p.match(/^\/(?:live|embed)\/([\w-]{11})/) || [])[1];
    if (/^[\w-]{11}$/.test(v || '')) return {s:'yt', id:v, url:`https://www.youtube.com/watch?v=${v}`};
  }
  if (host === 'youtu.be' && (m = p.match(/^\/([\w-]{11})/))) return {s:'yt', id:m[1], url:`https://www.youtube.com/watch?v=${m[1]}`};
  if (host === 'clips.twitch.tv') { const id = u.searchParams.get('clip') || p.slice(1).split('/')[0]; if (/^[\w-]+$/.test(id) && id !== 'embed') return {s:'tw', id, url:`https://clips.twitch.tv/${id}`}; }
  if (host === 'twitch.tv' && (m = p.match(/^\/\w+\/clip\/([\w-]+)/))) return {s:'tw', id:m[1], url:`https://clips.twitch.tv/${m[1]}`};
  if (host === 'tiktok.com' && (m = p.match(/^\/@[\w.-]+\/video\/(\d+)/))) return {s:'tt', id:m[1], url:`https://www.tiktok.com${p.split('?')[0]}`};
  if ((host === 'tiktok.com' && /^\/t\//.test(p)) || u.hostname === 'vm.tiktok.com') return {bad:'Short TikTok links can\'t be opened. Post the full tiktok.com/@user/video/… link.'};
  if (host === 'instagram.com' && (m = p.match(/^\/(?:[\w.]+\/)?(reels?|p|tv)\/([\w-]+)/))) { const k = m[1].startsWith('reel') ? 'reel' : m[1]; return {s:'ig', id:m[2], kind:k, url:`https://www.instagram.com/${k}/${m[2]}/`}; }
  return {bad:'unsupported site'};
}
const linkTokens = t => t.split(/\s+/).filter(w => /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}\/\S*/i.test(w));
const wordRx = CFG.blockedWords.length ? new RegExp('(^|[^a-z0-9])(' + CFG.blockedWords.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(?=$|[^a-z0-9])', 'i') : null;
const badWord = s => wordRx && (s || '').match(wordRx)?.[2];

async function getJSON(url) { const r = await fetch(url); if (!r.ok) { const e = new Error('http ' + r.status); e.status = r.status; throw e; } return r.json(); }
async function describe(c) {
  if (c.s === 'yt' || c.s === 'ys') {
    c.thumb = `https://i.ytimg.com/vi/${c.id}/mqdefault.jpg`; c.title = c.s === 'ys' ? 'YouTube Short' : 'YouTube video';
    try { const o = await getJSON('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(c.url)); c.title = o.title; c.author = o.author_name; }
    catch(e) { if (e.status === 401 || e.status === 403) return 'the uploader doesn\'t allow embedding'; if (e.status === 404 || e.status === 400) return 'video not found or private'; }
  } else if (c.s === 'tw') {
    const d = (await helix('clips?id=' + encodeURIComponent(c.id))).data?.[0];
    if (!d) return 'clip not found';
    Object.assign(c, {title:d.title, thumb:d.thumbnail_url, len:d.duration, author:d.broadcaster_name});
    if (CFG.blockedTwitchLabels.length) {
      const ch = (await helix('channels?broadcaster_id=' + d.broadcaster_id)).data?.[0];
      const hit = (ch?.content_classification_labels || []).find(l => CFG.blockedTwitchLabels.includes(l));
      if (hit) return `channel is labelled ${hit.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}`;
    }
  } else if (c.s === 'tt') {
    c.title = 'TikTok';
    try { const o = await getJSON('https://www.tiktok.com/oembed?url=' + encodeURIComponent(c.url)); c.title = o.title || 'TikTok'; c.author = o.author_name; c.thumb = o.thumbnail_url; } catch(e) {}
  } else if (c.s === 'ig') c.title = 'Instagram Reel';
  const w = badWord(c.title) || badWord(c.author);
  if (w) return `blocked word "${w}"`;
  if (CFG.maxMinutes && c.len > CFG.maxMinutes * 60) return `longer than ${CFG.maxMinutes} min`;
  return null;
}

/* ---------- state ---------- */
let joined = false, room = '', open = false;
let q = [], hist = [], cur = -1, unread = 0, seqN = 0;
const extra = new Set(), blocked = new Set(), seenMods = new Set(), lastPost = new Map();
const isMod = m => /(^|,)(broadcaster|moderator)\//.test(m.badges);
const isSub = m => /(^|,)(subscriber|founder)\//.test(m.badges);
const trusted = m => extra.has(m.login) || m.login === room || ($('trustmods').checked && isMod(m));

/* ---------- emotes: Twitch (from the message) + BTTV, FFZ, 7TV (global and channel) ---------- */
let emoteMap = new Map(), emoteGlobal = new Map(), emoteRoom = '';
const emoteJSON = u => fetch(u, {referrerPolicy: 'no-referrer', credentials: 'omit'}).then(r => r.ok ? r.json() : null).catch(() => null);
const putAll = (map, list, url) => (list || []).forEach(e => { const k = e.code || e.name; if (k && e.id) map.set(k, url(e)); });
const bttv = e => `https://cdn.betterttv.net/emote/${e.id}/1x`;
const ffz = e => e.images?.['1x'] || `https://cdn.betterttv.net/frankerfacez_emote/${e.id}/1`;
const stv = e => `https://cdn.7tv.app/emote/${e.id}/1x.webp`;
const globalsReady = (async () => {
  const [b, f, s] = await Promise.all([
    emoteJSON('https://api.betterttv.net/3/cached/emotes/global'),
    emoteJSON('https://api.betterttv.net/3/cached/frankerfacez/emotes/global'),
    emoteJSON('https://7tv.io/v3/emote-sets/global')]);
  putAll(emoteGlobal, f, ffz); putAll(emoteGlobal, b, bttv); putAll(emoteGlobal, s?.emotes, stv);
  if (!emoteRoom) emoteMap = new Map(emoteGlobal);
})();
async function loadEmotes(id) {
  if (!/^\d+$/.test(id) || id === emoteRoom) return;
  emoteRoom = id;
  const [b, f, s] = await Promise.all([
    emoteJSON(`https://api.betterttv.net/3/cached/users/twitch/${id}`),
    emoteJSON(`https://api.betterttv.net/3/cached/frankerfacez/users/twitch/${id}`),
    emoteJSON(`https://7tv.io/v3/users/twitch/${id}`), globalsReady]);
  if (id !== emoteRoom) return;
  loadBadges(id);
  const m = new Map(emoteGlobal);
  putAll(m, f, ffz); putAll(m, b?.sharedEmotes, bttv); putAll(m, b?.channelEmotes, bttv); putAll(m, s?.emote_set?.emotes, stv);
  emoteMap = m;
}
/* chat badges come from Twitch itself (global set + this channel's sub/bits badges) */
let badgeMap = new Map(), badgeGlobal = null;
const putBadges = (map, data) => (data || []).forEach(s => (s.versions || []).forEach(v => { if (v.image_url_1x) map.set(`${s.set_id}/${v.id}`, [v.image_url_1x, v.title || s.set_id]); }));
async function loadBadges(id) {
  if (!token) return;
  try {
    badgeGlobal ??= (await helix('chat/badges/global')).data;
    const ch = (await helix('chat/badges?broadcaster_id=' + id)).data;
    if (id !== emoteRoom) return;
    const m = new Map(); putBadges(m, badgeGlobal); putBadges(m, ch); badgeMap = m;
  } catch(e) {}
}
const badgesHtml = b => (b || '').split(',').map(k => badgeMap.get(k)).filter(Boolean).map(([u, t]) => `<img class="badge" src="${esc(u)}" alt="${esc(t)}" title="${esc(t)}">`).join('');
const emoteImg = (src, alt) => `<img class="emote" src="${esc(src)}" alt="${esc(alt)}" title="${esc(alt)}" referrerpolicy="no-referrer">`;
function withEmotes(text, tag) {
  const chars = Array.from(text), tw = new Map();
  (tag || '').split('/').forEach(part => { const [id, spots] = part.split(':'); if (!/^[\w-]+$/.test(id || '') || !spots) return;
    spots.split(',').forEach(r => { const [a, b] = r.split('-').map(Number); if (b >= a) tw.set(a, [b, id]); }); });
  let out = '', word = '';
  const flush = () => { if (!word) return; const u = emoteMap.get(word); out += u ? emoteImg(u, word) : esc(word); word = ''; };
  for (let i = 0; i < chars.length; i++) {
    const hit = tw.get(i);
    if (hit) { flush(); const code = chars.slice(i, hit[0] + 1).join(''); out += emoteImg(`https://static-cdn.jtvnw.net/emoticons/v2/${hit[1]}/default/dark/1.0`, code); i = hit[0]; continue; }
    if (chars[i] === ' ') { flush(); out += ' '; } else word += chars[i];
  }
  flush(); return out;
}

/* ---------- chat handling ---------- */
function overlay(m) {
  const p = document.createElement('p');
  const bh = badgesHtml(m.badges);
  p.innerHTML = `${bh ? bh + ' ' : isMod(m) ? '<span class="mod">⚔</span> ' : ''}<b style="color:${/^#[0-9a-f]{6}$/i.test(m.color || '') ? m.color : '#ff8a6b'}">${esc(m.name)}</b>: ${withEmotes(m.text, m.emotes)}`;
  const ov = $('ov'); ov.append(p); while (ov.children.length > 5) ov.firstChild.remove();
}
function note(h, alert=false) {
  const a = $('act'); a.querySelector('.empty')?.remove();
  const p = document.createElement('p'); p.innerHTML = `<time>${clock()}</time>` + h; a.prepend(p);
  while (a.children.length > 200) a.lastChild.remove();
  if (alert && a.classList.contains('hidden')) $('acount').textContent = ++unread;
}
function onChat(m) {
  if (isMod(m)) seenMods.add(m.name);
  const t = m.text.trim();
  if (/^!cf\b/i.test(t)) return command(m, t);
  const links = linkTokens(t);
  if (!links.length) return overlay(m);
  if (!open) return;
  links.slice(0, 3).forEach(l => submit(m, l, t));
}
function command(m, t) {
  if (!trusted(m)) { note(`<span class="tag">${esc(m.name)}: ${esc(t)} — ignored, not a Clip Farm moderator</span>`, true); return; }
  const [, a = '', b = ''] = t.split(/\s+/);
  if (a === 'skip' && cur >= 0) removeAt(cur, m.name);
  else if (a === 'remove' && +b > 0) removeAt(+b - 1, m.name);
  else if (a === 'block' && b) block(b.replace(/^@/, '').toLowerCase(), m.name);
}
async function submit(m, tok, text) {
  const who = esc(m.name), rej = r => note(`<span class="blk">✕ ${who}'s link filtered: ${esc(r)}</span>`, true);
  if (blocked.has(m.login)) return rej('viewer is blocked');
  if ($('subsonly').checked && !trusted(m) && !isMod(m) && !isSub(m)) return rej('subscribers only');
  const l = parseLink(tok);
  if (!l) return;
  if (l.bad) return rej(l.bad);
  const w = badWord(text); if (w) return rej(`blocked word "${w}"`);
  CFG.cooldownSeconds ??= 60;
  if (CFG.cooldownSeconds && !trusted(m)) {
    const left = Math.ceil(((lastPost.get(m.login) || 0) + CFG.cooldownSeconds * 1000 - Date.now()) / 1000);
    if (left > 0) return rej(`one clip every ${CFG.cooldownSeconds}s, try again in ${left}s`);
    lastPost.set(m.login, Date.now());
  }
  if (CFG.perViewerLimit && !trusted(m) && q.filter((c, i) => c.login === m.login && i > cur && !c.seen).length >= CFG.perViewerLimit) return rej(`already has ${CFG.perViewerLimit} clips waiting`);
  const c = {...l, by:m.name, login:m.login, title:'', thumb:'', len:0, author:'', seq:++seqN};
  let why; try { why = await describe(c); } catch(e) { if (!token) return; why = 'couldn\'t look up the clip'; }
  if (why) return rej(why);
  if (!open || !joined || blocked.has(m.login)) return;
  // keep chat order even though lookups finish at different times
  let at = q.length; while (at > 0 && at - 1 > cur && q[at - 1].seq > c.seq) at--;
  q.splice(at, 0, c);
  note(`<span class="ok">✓ "${esc(c.title)}" queued from ${who}</span>`);
  render();
  if (cur < 0) waiting();
}

/* ---------- queue ops ---------- */
function removeAt(i, by) {
  if (i < 0 || i >= q.length) return;
  const [c] = q.splice(i, 1);
  note(`<span class="blk">✕ "${esc(c.title)}" removed by ${esc(by)}</span>`, true);
  if (i < cur) cur--;
  else if (i === cur) { if (cur < q.length) load(cur); else { cur = -1; clearStage(); q.length ? waiting() : idle('Queue is empty. Waiting for chat to post clips.'); } }
  render();
}
function block(login, by) {
  blocked.add(login);
  for (let i = q.length - 1; i >= 0; i--) if (q[i].login === login && i !== cur) removeAt(i, by);
  if (q[cur]?.login === login) removeAt(cur, by);
  note(`<span class="blk">⊘ ${esc(login)} blocked from posting by ${esc(by)}</span>`, true);
  mlist();
}
function forget() {
  clearStage(); q = []; hist = []; cur = -1; unread = 0;
  blocked.clear(); extra.clear(); seenMods.clear(); lastPost.clear();
  $('ov').innerHTML = ''; $('act').innerHTML = '<p class="empty">Queued, filtered and removed clips show up here.</p>'; $('acount').textContent = '';
  idle('Join a channel and open the queue to start collecting clips.'); render();
}

/* ---------- rendering ---------- */
const thumbStyle = c => safeImg(c.thumb) ? ` style="background-image:url('${safeImg(c.thumb)}')"` : '';
const srcLine = c => `<div class="src"><em style="color:${SRC[c.s][1]}">${SRC[c.s][0]}</em> · from ${esc(c.by)}</div>`;
function render() {
  $('count').textContent = q.length; $('hcount').textContent = hist.length;
  $('list').innerHTML = q.length ? q.map((c, i) => `<div class="item${i === cur ? ' on' : ''}${c.seen ? ' seen' : ''}" data-i="${i}" tabindex="0" role="button" aria-label="Play ${esc(c.title)}"><div class="th"${thumbStyle(c)}><span class="num">${i + 1}</span>${c.len ? `<span>${fmt(c.len)}</span>` : ''}</div><div><b>${esc(c.title)}</b>${srcLine(c)}${c.seen && i !== cur ? '<div class="seenl">✓ Watched</div>' : ''}</div><div class="acts"><button data-a="rm" title="Remove clip" aria-label="Remove clip">✕</button><button data-a="bl" title="Remove and block ${esc(c.by)}" aria-label="Remove and block ${esc(c.by)}">⊘</button></div></div>`).join('')
    : `<p class="empty">${open ? 'Waiting for chat to post links.' : 'Open the queue to start collecting links from chat.'}</p>`;
  $('hist').innerHTML = hist.length ? hist.map((h, k) => [h, k]).reverse().map(([h, k]) => { const c = h.c; return `<div class="item" data-h="${k}" tabindex="0" role="button" aria-label="Replay ${esc(c.title)}"><div class="th"${thumbStyle(c)}>${c.len ? `<span>${fmt(c.len)}</span>` : ''}</div><div><b>${esc(c.title)}</b>${srcLine(c)}<div class="htime">Watched ${h.at}</div></div></div>`; }).join('')
    : '<p class="empty">Clips you watch this session show up here. Cleared when you leave the channel.</p>';
}
$('list').onclick = e => { const b = e.target.closest('.item'); if (!b) return; const i = +b.dataset.i, a = e.target.closest('[data-a]')?.dataset.a;
  if (a === 'rm') removeAt(i, 'you'); else if (a === 'bl') block(q[i].login, 'you'); else load(i); };
$('list').onkeydown = e => { if (e.key === 'Enter' && e.target.classList.contains('item')) load(+e.target.dataset.i); };
const replay = k => { const c = hist[k].c; let i = q.indexOf(c); if (i < 0) { i = cur + 1; q.splice(i, 0, c); } load(i); };
$('hist').onclick = e => { const b = e.target.closest('[data-h]'); if (b) replay(+b.dataset.h); };
$('hist').onkeydown = e => { if (e.key === 'Enter' && e.target.dataset.h) replay(+e.target.dataset.h); };
const tab = k => { [['tq','list'],['th','hist'],['ta','act']].forEach(([b, p]) => { const on = b === k; $(p).classList.toggle('hidden', !on); $(b).classList.toggle('on', on); $(b).setAttribute('aria-selected', on); }); if (k === 'ta') { unread = 0; $('acount').textContent = ''; } };
$('tq').onclick = () => tab('tq'); $('th').onclick = () => tab('th'); $('ta').onclick = () => tab('ta');

/* ---------- join / queue toggle ---------- */
function setJoin(on, quiet) {
  if (on) {
    const c = $('chan').value.trim().replace(/^#/, '').toLowerCase();
    if (!/^\w{3,25}$/.test(c)) { toast('That doesn\'t look like a Twitch channel name.'); return; }
    room = c; joined = true; irc.join(c);
  } else {
    if (open) toggleQueue(); irc.part(); forget(); joined = false;
    if (!quiet) note(`<span class="blk">Left #${esc(room)}. Queue, history and block list cleared.</span>`);
    room = '';
  }
  $('join').textContent = on ? 'Leave' : 'Join'; $('chan').disabled = on;
  $('toggle').disabled = !on; $('ssub').textContent = on ? 'Start collecting links from chat' : 'Join a channel first';
}
$('join').onclick = () => setJoin(!joined);
$('chan').onkeydown = e => { if (e.key === 'Enter' && !joined) setJoin(true); };
function toggleQueue() {
  open = !open;
  $('toggle').classList.toggle('live', open); $('stxt').textContent = open ? 'Queue open' : 'Open queue';
  $('ssub').textContent = open ? 'Click again to close the queue' : 'Start collecting links from chat';
  $('toggle').setAttribute('aria-label', open ? 'Close queue' : 'Open queue');
  note(open ? '<span class="ok">Queue opened</span>' : '<span class="tag">Queue closed</span>');
  if (cur < 0 && !q.length) idle(open ? 'Queue is open. Waiting for chat to post clips.' : 'Open the queue to start collecting clips.');
  render();
}
$('toggle').onclick = toggleQueue;

/* ---------- moderators dialog ---------- */
function mlist() {
  const on = $('trustmods').checked;
  $('modl').innerHTML = seenMods.size ? [...seenMods].map(u => `<div class="pill"><span class="pn"><span class="mi">⚔</span><span>${esc(u)}</span></span><span class="tag">${on ? 'Can remove clips' : 'Off'}</span></div>`).join('') : '<p class="tag">None yet. Mods appear here once they chat.</p>';
  $('xl').innerHTML = [...extra].map(u => `<div class="pill"><span class="pn"><span>${esc(u)}</span></span><button data-u="${esc(u)}" data-k="m">Remove</button></div>`).join('');
  $('blkl').innerHTML = blocked.size ? [...blocked].map(u => `<div class="pill"><span class="pn"><span>${esc(u)}</span></span><button data-u="${esc(u)}" data-k="b">Unblock</button></div>`).join('') : '<p class="tag">Nobody yet.</p>';
}
$('mods').onclick = e => { const b = e.target.closest('[data-u]'); if (b) { (b.dataset.k === 'm' ? extra : blocked).delete(b.dataset.u); mlist(); } if (e.target.id === 'mods') $('mods').classList.add('hidden'); };
$('trustmods').onchange = mlist;
$('addf').onsubmit = e => { e.preventDefault(); const u = $('addu').value.trim().replace(/^@/, '').toLowerCase(); if (/^\w{3,25}$/.test(u)) { extra.add(u); $('addu').value = ''; mlist(); } else toast('That doesn\'t look like a Twitch username.'); };
$('modsb').onclick = () => { mlist(); $('mods').classList.remove('hidden'); $('mclose').focus(); };
$('mclose').onclick = () => $('mods').classList.add('hidden');

/* ---------- players ---------- */
// Each adapter: {caps:{play,seek,rate,vol,time}, play,pause,stop,seek,rate,vol,mute,destroy}
let P = null, playing = false, speed = 1, pos = 0, len = 0, poll = null, advanceT = null, ttReadyT = null;
const stage = $('stage');
let ytReady = null;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res, rej) => {
    window.onYouTubeIframeAPIReady = () => res(window.YT);
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = () => { ytReady = null; rej(new Error('yt')); }; document.head.append(s);
  });
  return ytReady;
}
function clearStage() {
  clearInterval(poll); clearTimeout(advanceT); clearTimeout(ttReadyT);
  try { P?.destroy(); } catch(e) {}
  P = null; playing = false; pos = len = 0; muteIcon();
  stage.innerHTML = ''; stage.className = ''; $('limits').classList.add('hidden');
  $('meta').classList.add('hidden'); $('passive').classList.add('hidden');
  $('copy').disabled = true; $('now').textContent = 'Nothing playing';
  setCaps({}); icon();
}
function idle(msg) { const s = $('screen'); s.className = 'idle'; $('empty').textContent = msg; $('empty').classList.remove('hidden'); }
function waiting() { const s = $('screen'); s.className = 'waiting'; $('play').disabled = false; $('empty').textContent = `${q.length} clip${q.length === 1 ? '' : 's'} waiting. Press ▶ or pick a clip to start.`; $('empty').classList.remove('hidden'); }
function setCaps(c) {
  $('play').disabled = $('pause').disabled = $('stop').disabled = !c.play;
  $('slow').disabled = !c.rate; $('cc').disabled = !c.cc; $('vol').disabled = !c.vol; $('mute').disabled = !c.vol && !c.mute;
  $('seek').classList.toggle('hidden', !c.seek); $('times').classList.toggle('hidden', !c.time);
}
const icon = () => { $('hov').textContent = playing ? '❚❚' : '▶'; };
// At the end a clip stays paused on its last frame; Next moves on.
function ended() { playing = false; icon(); }

// Plain notes on what each platform's player doesn't let Clip Farm do.
const LIMITS = {
  tt: 'TikTok limits: volume can only be muted or unmuted, and speed can\'t be changed. Use your browser or OBS to turn it down.',
  ig: 'Instagram limits: Clip Farm\'s buttons, volume and speed don\'t work, and the video loops. Use Instagram\'s player, then press Next.',
  tw: 'Twitch clip limits: Clip Farm\'s buttons, volume and speed don\'t work. Use the Twitch player\'s own controls, then press Next.'
};
function load(i) {
  if (i < 0 || i >= q.length) return;
  clearStage(); cur = i;
  const lim = LIMITS[q[i].s]; $('limits').textContent = lim || ''; $('limits').classList.toggle('hidden', !lim);
  const c = q[i]; c.seen = true;
  if (hist.at(-1)?.c !== c) hist.push({c, at: clock(false)});
  $('empty').classList.add('hidden');
  $('now').textContent = `Now playing ${i + 1} of ${q.length}`; $('copy').disabled = false;
  $('msrc').textContent = `${SRC[c.s][0]} · requested by ${c.by}`; $('mtitle').textContent = c.title;
  stage.classList.toggle('vert', c.s !== 'yt' && c.s !== 'tw');
  ({yt:ytPlayer, ys:ytPlayer, tt:ttPlayer, tw:twPlayer, ig:igPlayer})[c.s](c);
  render();
}
function active(on) { $('screen').className = on ? '' : 'passive'; $('meta').classList.toggle('hidden', !on); }
// Shown as a toast so nothing sits on top of the other site's player buttons.
function passiveNote(t) { toast(t, 4000); }

function ytPlayer(c) {
  active(true);
  stage.innerHTML = '<div id="ytp"></div>';
  loadYT().then(YT => {
    if (q[cur] !== c) return;
    const p = new YT.Player('ytp', {videoId:c.id, playerVars:{autoplay:1, controls:0, rel:0, playsinline:1, iv_load_policy:3, disablekb:1, cc_load_policy:0, origin:location.origin},
      events:{
        onApiChange: () => ccApply(),
        onReady: e => { ccApply(); const v = +$('vol').value; e.target.setVolume(v); if (!v) e.target.mute(); e.target.setPlaybackRate(speed); e.target.playVideo(); },
        onStateChange: e => { if (e.data === 1) { playing = true; if (!ccSet) { ccSet = true; ccApply(); setTimeout(ccApply, 1200); } } else if (e.data === 2) playing = false; else if (e.data === 0) return ended(); icon(); },
        onError: e => { const why = {2:'invalid video', 5:'can\'t play in this player', 100:'video removed or private', 101:'age-restricted or embedding disabled', 150:'age-restricted or embedding disabled'}[e.data] || 'playback error';
          note(`<span class="blk">✕ Skipped "${esc(c.title)}": ${why}</span>`, true); const k = q.indexOf(c); if (k >= 0) { q.splice(k, 1); cur = k - 1; } if (cur + 1 < q.length) load(cur + 1); else { cur = -1; clearStage(); idle('Queue is empty. Waiting for chat to post clips.'); render(); } }
      }});
    // YouTube can't report whether captions are showing, so Clip Farm sets them to match the CC button
    // whenever YouTube might have switched them (ready, captions loaded, playback started).
    const ccApply = () => { try {
      if (!ccOn) return p.setOption('captions', 'track', {});
      const list = p.getOption('captions', 'tracklist') || [], lang = (navigator.language || 'en').slice(0, 2);
      const t = list.find(x => x.languageCode?.startsWith(lang)) || list.find(x => x.languageCode?.startsWith('en')) || list[0];
      if (t) p.setOption('captions', 'track', {languageCode: t.languageCode}); else p.loadModule('captions');
    } catch(e) {} };
    let ccSet = false;
    P = {caps:{play:1, seek:1, rate:1, vol:1, time:1, cc:1}, cc:ccApply,
      play:() => p.playVideo(), pause:() => p.pauseVideo(), stop:() => { p.seekTo(0, true); p.pauseVideo(); },
      seek:s => p.seekTo(s, true), rate:r => p.setPlaybackRate(r), vol:v => { p.setVolume(v); v ? p.unMute() : p.mute(); },
      destroy:() => p.destroy()};
    setCaps(P.caps);
    poll = setInterval(() => { if (!p.getCurrentTime || drag) return; pos = p.getCurrentTime() || 0; len = p.getDuration() || 0; if (len && !c.len) { c.len = len; render(); } show();
    }, 250);
  }).catch(() => { note('<span class="blk">Couldn\'t load the YouTube player. Check your connection.</span>', true); });
}

function ttPlayer(c) {
  // TikTok's embed player accepts postMessage commands once it reports ready.
  active(false);
  const f = document.createElement('iframe');
  const base = `https://www.tiktok.com/player/v1/${c.id}?autoplay=1&loop=0&rel=0&music_info=0&description=0&native_context_menu=0&closed_caption=0`;
  f.allow = 'autoplay; fullscreen; encrypted-media'; f.src = base + '&controls=0&progress_bar=0&play_button=0&volume_control=0&fullscreen_button=0&timestamp=0';
  stage.append(f);
  const send = (type, value) => f.contentWindow?.postMessage({'x-tiktok-player':true, type, value}, 'https://www.tiktok.com');
  P = {caps:{}, play:() => send('play'), pause:() => send('pause'), stop:() => { send('seekTo', 0); send('pause'); }, seek:s => send('seekTo', s), muted:true, setMuted:m => send(m ? 'mute' : 'unMute'), destroy:() => { removeEventListener('message', on); }};
  const on = e => {
    if (e.origin !== 'https://www.tiktok.com' || e.source !== f.contentWindow || !e.data?.['x-tiktok-player']) return;
    const {type, value} = e.data;
    if (type === 'onPlayerReady') { clearTimeout(ttReadyT); P.caps = {play:1, seek:1, mute:1, time:1}; setCaps(P.caps); active(true); $('screen').classList.add('clickthru'); send('mute'); P.muted = true; muteIcon(); send('play'); }
    if (type === 'onStateChange') { if (value === 0) { send('pause'); return ended(); } playing = value === 1; icon(); }
    if (type === 'onCurrentTime' && value && !drag) { pos = value.currentTime || 0; len = value.duration || len; if (len && !c.len) { c.len = len; render(); } show(); }
  };
  addEventListener('message', on);
  ttReadyT = setTimeout(() => { if (P?.caps.play) return; f.src = base + '&controls=1'; passiveNote('Use the TikTok player\'s own controls, then press Next.'); }, 5000);
}

function twPlayer(c) {
  // Twitch clip embeds have no control API: use the embed's own controls, auto-advance by the clip length.
  active(false);
  const f = document.createElement('iframe');
  f.allow = 'autoplay; fullscreen'; f.allowFullscreen = true;
  f.src = `https://clips.twitch.tv/embed?clip=${encodeURIComponent(c.id)}&parent=${location.hostname}&autoplay=true&muted=${+$('vol').value === 0}`;
  stage.append(f);
  P = {caps:{}, destroy:() => {}}; setCaps({}); playing = true; icon();
}

function igPlayer(c) {
  active(false);
  const f = document.createElement('iframe');
  f.allow = 'autoplay; encrypted-media'; f.scrolling = 'no'; f.src = `https://www.instagram.com/${c.kind === 'p' || c.kind === 'tv' ? c.kind : 'reel'}/${encodeURIComponent(c.id)}/embed/`;
  const crop = document.createElement('div'); crop.className = 'igcrop'; crop.append(f);
  stage.append(crop);
  P = {caps:{}, destroy:() => {}}; setCaps({});
}

/* ---------- controls ---------- */
function show() {
  const p = len ? Math.min(100, pos / len * 100) : 0;
  $('prog').style.width = p + '%'; $('knob').style.left = p + '%';
  $('tcur').textContent = `${fmt(Math.min(pos, len))} / ${fmt(len)}`; $('tleft').textContent = len ? `−${fmt(len - pos)} left` : '';
  $('seek').setAttribute('aria-valuenow', Math.round(p));
}
const play = () => { if (cur < 0) { if (q.length) load(0); return; } if (P?.caps.play) { P.play(); playing = true; icon(); } };
const pause = () => { if (P?.caps.play) { P.pause(); playing = false; icon(); } };
$('play').onclick = play; $('pause').onclick = pause;
$('stop').onclick = () => { if (P?.caps.play) { P.stop(); playing = false; pos = 0; show(); icon(); } };
$('slow').onclick = () => { speed = speed <= .25 ? 1 : speed / 2; $('speed').textContent = speed + '×'; P?.caps.rate && P.rate(speed); };
const vol = $('vol'); let lastV = 80;
// TikTok keeps its own mute state (it starts muted); other players follow the slider.
function muteIcon() {
  const own = P && 'muted' in P, v = +$('vol').value, off = own ? P.muted : v === 0;
  $('mute').textContent = off ? '🔇' : own || v >= 50 ? '🔊' : '🔉'; $('mute').setAttribute('aria-label', off ? 'Unmute' : 'Mute');
}
const vset = () => { muteIcon(); P?.vol?.(+vol.value); };
vol.oninput = vset;
$('mute').onclick = () => {
  if (P && 'muted' in P) { P.muted = !P.muted; P.setMuted(P.muted); return muteIcon(); }
  if (+vol.value) { lastV = +vol.value; vol.value = 0; } else vol.value = lastV || 80; vset();
};
let ccOn = false;
const ccBtn = () => { $('cc').classList.toggle('on2', ccOn); $('cc').setAttribute('aria-pressed', ccOn); $('cc').title = ccOn ? 'Turn captions off' : 'Turn captions on'; };
$('cc').onclick = () => { ccOn = !ccOn; ccBtn(); P?.cc?.(); };
ccBtn();
$('next').onclick = () => load(cur + 1); $('prev').onclick = () => load(cur - 1);
$('layer').onclick = () => playing ? pause() : play();
$('hov').onclick = () => playing ? pause() : play();
$('screen').addEventListener('click', e => { if ($('screen').classList.contains('waiting') && !e.target.closest('#ov')) play(); });

let drag = false; const sk = $('seek');
const seekAt = e => { const r = sk.getBoundingClientRect(); pos = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * len; show(); };
sk.onpointerdown = e => { if (!len) return; drag = true; sk.classList.add('drag'); sk.setPointerCapture(e.pointerId); seekAt(e); };
sk.onpointermove = e => { if (drag) seekAt(e); };
sk.onpointerup = sk.onpointercancel = () => { if (!drag) return; drag = false; sk.classList.remove('drag'); P?.seek?.(pos); };
sk.onkeydown = e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.stopPropagation(); e.preventDefault(); pos = Math.max(0, Math.min(len, pos + (e.key === 'ArrowRight' ? 5 : -5))); show(); P?.seek?.(pos); } };

const setT = on => { document.body.classList.toggle('theat', on); $('exitT').classList.toggle('hidden', !on); $('theater').classList.toggle('on2', on); $('theater').setAttribute('aria-pressed', on); };
$('theater').onclick = () => setT(!document.body.classList.contains('theat')); $('exitT').onclick = () => setT(false);
$('ovb').onclick = () => { const on = $('ov').classList.toggle('hidden') === false; if (!on) $('ov').style.left = $('ov').style.top = $('ov').style.right = ''; $('ovb').classList.toggle('on2', on); $('ovb').setAttribute('aria-pressed', on); };
{ const ov = $('ov'); let d = null;
  ov.onpointerdown = e => { const s = $('screen').getBoundingClientRect(), r = ov.getBoundingClientRect(); d = {dx:e.clientX - r.left, dy:e.clientY - r.top, s}; ov.setPointerCapture(e.pointerId); ov.classList.add('drag'); };
  ov.onpointermove = e => { if (!d) return; const s = d.s; ov.style.left = Math.max(0, Math.min(s.width - ov.offsetWidth, e.clientX - s.left - d.dx)) + 'px'; ov.style.top = Math.max(0, Math.min(s.height - ov.offsetHeight, e.clientY - s.top - d.dy)) + 'px'; ov.style.right = 'auto'; };
  ov.onpointerup = ov.onpointercancel = () => { d = null; ov.classList.remove('drag'); };
  ov.onclick = e => e.stopPropagation(); }

addEventListener('keydown', e => {
  if (e.key === 'Escape') { setT(false); $('mods').classList.add('hidden'); return; }
  if (/INPUT|SELECT|BUTTON|SUMMARY/.test(e.target.tagName) || !$('mods').classList.contains('hidden') || !me) return;
  if (e.key === 'ArrowRight') load(cur + 1); else if (e.key === 'ArrowLeft') load(cur - 1);
  else if (e.key === ' ') { e.preventDefault(); playing ? pause() : play(); }
});

$('copy').onclick = async () => {
  if (cur < 0) return; const u = q[cur].url, b = $('copy');
  b.classList.remove('copied', 'failed', 'tap'); void b.offsetWidth;
  try { await navigator.clipboard.writeText(u); b.textContent = '✓ Link copied'; b.classList.add('copied'); }
  catch(e) { b.textContent = '✕ Copy failed'; b.classList.add('failed');
    const why = !navigator.clipboard ? 'Clipboard isn\'t available here — it needs a secure (https or localhost) page.'
      : e?.name === 'NotAllowedError' ? (document.hasFocus() ? 'Your browser blocked clipboard access. Check the site\'s clipboard permission.' : 'The window wasn\'t focused. Click the page and try again.')
      : 'Something went wrong copying' + (e?.message ? ': ' + e.message : '.');
    toast(`Couldn't copy the link. ${why} Link: ${u}`, 6000); }
  clearTimeout(b._t); b._t = setTimeout(() => { b.textContent = '🔗 Copy link'; b.classList.remove('copied', 'failed'); }, 2200);
};

setCaps({}); render();
// Test hook: set debug:true in config.js to try the queue without logging in (chat is then simulated from the console).
if (CFG.debug) window.cfDebug = {
  enter() { me = {login:'tester'}; $('login').classList.add('hidden'); $('app').classList.remove('hidden'); $('who').textContent = 'Debug mode'; $('chan').value = 'tester'; },
  chat(login, text, mod=false, emotes='', badges='') { onChat({login, name:login, color:'', badges: badges || (mod ? 'moderator/1' : ''), emotes, text}); },
  roomEmotes: loadEmotes,
  setBadges(d) { badgeMap = new Map(); putBadges(badgeMap, d); }
};
boot();
}

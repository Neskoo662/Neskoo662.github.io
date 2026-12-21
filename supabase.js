/* =====================================================================
   Infinity Boost : XP, niveaux, série quotidienne, coffre, badges,
   classement XP, événements, notifications, panneau admin (bans...).
   À ajouter dans index.html, APRÈS <script src="supabase.js"></script> :
       <script src="infinity-boost.js"></script>
   Nécessite d'avoir exécuté infinity_extension_admin_xp.sql dans Supabase.
   ===================================================================== */
(() => {
'use strict';

// Utile uniquement si le module ne trouve pas ton client Supabase tout seul.
// (même URL et même clé "anon" que dans supabase.js)
const CONFIG = { url: '', anonKey: '' };

/* ---------- utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = n => Number(n || 0).toLocaleString('fr-FR');
const toast = m => { try { window.alert(m); } catch (e) { console.log(m); } };
const p2 = n => String(n).padStart(2, '0');
function fmt(ms) {
  if (ms <= 0) return '00:00:00';
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
  return (d ? d + 'j ' : '') + p2(h) + ':' + p2(m) + ':' + p2(x);
}
function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 60) return 'à l’instant';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 86400) return Math.floor(s / 3600) + ' h';
  return Math.floor(s / 86400) + ' j';
}
function avatar(url, label) {
  if (typeof discordAvatarMarkup === 'function') return discordAvatarMarkup(url, label, 'contest-avatar');
  return `<span class="avatar contest-avatar" aria-hidden="true">${esc((label || '?').slice(0, 1).toUpperCase())}</span>`;
}
function parisParts() {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const o = {};
  f.formatToParts(new Date()).forEach(p => o[p.type] = p.value);
  return o;
}
const parisToMidnight = () => { const o = parisParts(); return 86400 - ((Number(o.hour) % 24) * 3600 + Number(o.minute) * 60 + Number(o.second)); };
const parisDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());

const KINDS = {
  xp_boost: ['⚡', 'Boost XP'], challenge: ['🎯', 'Défi'], giveaway: ['🎁', 'Giveaway'], vote: ['🗳️', 'Vote'], raid: ['🚀', 'Raid']
};
const TARGETS = { tous: 'Tout le monde', streamer: 'Streamers', cm: 'CM' };
const RAR = { commun: 'c', rare: 'r', 'épique': 'e', 'légendaire': 'l' };
const NOTIF_ICON = { level: '⬆️', badge: '🏅', event: '🎉', account: '👤', ban: '🚫', activity: '📋', xp: '🎁', announcement: '📢' };

const S = {
  sb: null, uid: null, profile: null, banned: null, progress: null,
  notifs: [], events: [], parts: {}, mine: new Set(), badges: [], myBadges: {}, hist: [],
  lb: [], lbPeriod: 'week', top5: [], members: [], channels: [], day: parisDay(),
  admin: { stats: null, bans: [], logs: [], draft: {} }
};

/* ---------- client Supabase ---------- */
function isClient(c) {
  return !!c && typeof c.rpc === 'function' && typeof c.from === 'function' && c.auth && typeof c.auth.getSession === 'function';
}
function findClient() {
  const tries = [() => sb, () => supabaseClient, () => sbClient, () => supa, () => client, () => window.sb, () => window.supabaseClient, () => window.sbClient, () => window.supabase];
  for (const t of tries) { try { const c = t(); if (isClient(c)) return c; } catch (e) { /* variable absente */ } }
  if (CONFIG.url && CONFIG.anonKey && window.supabase && window.supabase.createClient) {
    return window.supabase.createClient(CONFIG.url, CONFIG.anonKey);
  }
  return null;
}
let tries = 0;
(function boot() {
  const c = findClient();
  if (c) { S.sb = c; init(); return; }
  if (++tries < 40) return setTimeout(boot, 300);
  console.warn('[Infinity Boost] Client Supabase introuvable. Renseigne CONFIG.url et CONFIG.anonKey en haut de infinity-boost.js.');
})();

/* ---------- appels sécurisés ---------- */
async function rpc(name, args) {
  const { data, error } = await S.sb.rpc(name, args || {});
  if (error) { toast(error.message || 'Erreur'); return { error }; }
  return { data };
}
async function q(promise) {
  const { data, error } = await promise;
  if (error) { console.warn('[Infinity Boost]', error.message); return null; }
  return data;
}

/* ---------- initialisation ---------- */
async function init() {
  injectCss();
  buildShell();
  bindEvents();
  S.sb.auth.onAuthStateChange((ev, session) => { if (ev !== 'TOKEN_REFRESHED') setTimeout(() => onSession(session), 0); });
  const { data } = await S.sb.auth.getSession();
  onSession(data && data.session);
  setInterval(tick, 1000);
  setInterval(() => { if (S.uid && !S.banned) S.sb.rpc('sync_events').then(() => loadEvents()); }, 60000);
}

async function onSession(session) {
  const uid = session && session.user ? session.user.id : null;
  if (uid === S.uid) return;
  teardown();
  S.uid = uid;
  if (!uid) { setOn(false); return; }
  await loadAll();
}

function teardown() {
  S.channels.forEach(ch => { try { S.sb.removeChannel(ch); } catch (e) { /* ignore */ } });
  S.channels = [];
  Object.assign(S, { profile: null, banned: null, progress: null, notifs: [], events: [], parts: {}, mine: new Set(), badges: [], myBadges: {}, hist: [], lb: [], top5: [], members: [] });
  S.admin = { stats: null, bans: [], logs: [], draft: {} };
  $('#xpBell')?.classList.remove('open');
  setOn(false);
}

function setOn(on) {
  document.body.classList.toggle('xp-on', !!on);
  if (!on) { $('#xpBan')?.classList.add('hidden'); }
}

async function loadAll() {
  const uid = S.uid;
  S.profile = await q(S.sb.from('profiles').select('id,pseudo,role,role_status,is_admin,discord_avatar').eq('id', uid).maybeSingle());
  if (uid !== S.uid) return;
  if (!S.profile || (S.profile.role_status !== 'approved' && !S.profile.is_admin)) { setOn(false); return; }
  await checkBan();
  if (S.banned) { showBan(); return; }
  setOn(true);
  await S.sb.rpc('sync_events');
  await Promise.all([loadProgress(), loadNotifs(), loadEvents(), loadBadges(), loadTop5()]);
  renderAll();
  subscribe();
  const active = $('.tab.active');
  if (active) onTab(active.dataset.tab);
}

async function checkBan() {
  const rows = await q(S.sb.from('member_bans').select('reason,expires_at,created_at').eq('user_id', S.uid).is('lifted_at', null).order('created_at', { ascending: false }).limit(5));
  S.banned = (rows || []).find(b => !b.expires_at || new Date(b.expires_at) > new Date()) || null;
}

function showBan() {
  setOn(false);
  const b = S.banned, el = $('#xpBan');
  el.innerHTML = `<div class="xp-ban-card"><div class="xp-ban-ic">🚫</div><h2>Compte suspendu</h2>
    <p class="muted">${b.expires_at ? 'Suspension jusqu’au <b>' + esc(new Date(b.expires_at).toLocaleString('fr-FR')) + '</b>.' : 'Suspension définitive.'}</p>
    ${b.reason ? `<p class="xp-ban-reason">Motif : ${esc(b.reason)}</p>` : ''}
    <button class="secondary" data-xp-act="logout">Se déconnecter</button></div>`;
  el.classList.remove('hidden');
}

/* ---------- chargement des données ---------- */
async function loadProgress() {
  const { data, error } = await S.sb.rpc('get_my_progress');
  if (!error && data) { S.progress = data; S.day = parisDay(); }
  renderChip(); renderBell();
}
async function loadNotifs() {
  S.notifs = (await q(S.sb.from('notifications').select('id,kind,title,body,is_read,created_at').order('created_at', { ascending: false }).limit(30))) || [];
  renderBell();
}
async function loadEvents() {
  S.events = (await q(S.sb.from('mini_events').select('*').order('created_at', { ascending: false }).limit(40))) || [];
  const ids = S.events.map(e => e.id);
  S.parts = {}; S.mine = new Set();
  if (ids.length) {
    const rows = (await q(S.sb.from('event_participants').select('event_id,user_id').in('event_id', ids))) || [];
    rows.forEach(r => { (S.parts[r.event_id] = S.parts[r.event_id] || []).push(r.user_id); if (r.user_id === S.uid) S.mine.add(r.event_id); });
  }
  renderBanner(); renderEvents(); renderDaily();
  if (S.profile && S.profile.is_admin && $('#xpAdmin') && !$('#admin').classList.contains('hidden')) renderAdmin();
}
async function loadBadges() {
  S.badges = (await q(S.sb.from('badges').select('*').order('xp_reward', { ascending: true }))) || [];
  const mine = (await q(S.sb.from('member_badges').select('badge_code,awarded_at').eq('user_id', S.uid))) || [];
  S.myBadges = {}; mine.forEach(b => S.myBadges[b.badge_code] = b.awarded_at);
  renderBadges();
}
async function loadHist() {
  S.hist = (await q(S.sb.from('xp_events').select('amount,reason,ref,created_at').eq('user_id', S.uid).order('created_at', { ascending: false }).limit(15))) || [];
  renderHist();
}
async function loadLB() {
  const { data, error } = await S.sb.rpc('get_leaderboard', { p_period: S.lbPeriod, p_limit: 50 });
  S.lb = error ? [] : (data || []);
  renderLB();
}
async function loadTop5() {
  const { data, error } = await S.sb.rpc('get_leaderboard', { p_period: 'week', p_limit: 5 });
  S.top5 = error ? [] : (data || []);
  renderTop5();
}

function subscribe() {
  const sb = S.sb, uid = S.uid;
  let t;
  const later = fn => { clearTimeout(t); t = setTimeout(fn, 400); };
  const ch = sb.channel('infinity-boost-' + uid)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + uid }, pl => {
      S.notifs.unshift(pl.new); renderBell();
      if (pl.new.kind !== 'xp') toast(pl.new.title);
      later(() => { loadProgress().then(renderAll); });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'mini_events' }, () => later(loadEvents))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'event_participants' }, () => later(loadEvents))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'member_stats', filter: 'user_id=eq.' + uid }, () => later(() => loadProgress().then(renderAll)))
    .subscribe();
  S.channels.push(ch);
}

/* ---------- squelette HTML ---------- */
function buildShell() {
  // Barre du haut : niveau + cloche
  const top = document.createElement('div');
  top.className = 'xp-top xp-gate';
  top.innerHTML = `<button type="button" class="xp-chip" id="xpChip" data-goto-tab="progression" aria-label="Voir ma progression"></button>
    <div class="xp-bell-wrap"><button type="button" class="xp-bellbtn" id="xpBellBtn" aria-label="Notifications"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 21h4"/></svg><b id="xpBellCount" class="hidden">0</b></button>
    <div class="xp-bell hidden" id="xpBell"></div></div>`;
  $('.topbar').append(top);

  // Onglets Événements et Progression
  const mk = (tab, label, svg) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tab xp-gate'; b.dataset.tab = tab;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg><span>${label}</span>`;
    return b;
  };
  const anchor = $('.tab[data-tab="communaute"]') || $('.side-nav').lastElementChild;
  const tabEv = mk('evenements', 'Événements', '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>');
  const tabPr = mk('progression', 'Progression', '<path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/>');
  anchor.after(tabEv, tabPr);

  // Sections
  $('.content').insertAdjacentHTML('beforeend', `
    <section id="evenements" class="view grid hidden"><div class="card span12"><h2>Événements en cours</h2><p class="muted">Rejoins-les en un clic pour gagner des XP et des récompenses.</p><div id="xpEvents"></div></div>
      <div class="card span12"><h2>Derniers événements terminés</h2><div id="xpEventsDone"></div></div></section>
    <section id="progression" class="view grid hidden"><div class="card span12 xp-hero" id="xpHero"></div>
      <div class="card span7"><h2>Classement XP</h2><p class="muted">Gagne des XP chaque jour pour grimper.</p>
        <div class="rank-tabs" id="xpLbTabs"><button class="rank-tab" data-xp-period="day">Jour</button><button class="rank-tab active" data-xp-period="week">Semaine</button><button class="rank-tab" data-xp-period="month">Mois</button><button class="rank-tab" data-xp-period="all">Général</button></div>
        <div id="xpPodium" class="podium"></div><div id="xpLb"></div></div>
      <div class="card span5"><h2>Derniers gains</h2><div id="xpHist"></div></div>
      <div class="card span12"><h2>Badges</h2><p class="muted" id="xpBadgeSub"></p><div class="xp-badges" id="xpBadges"></div></div></section>`);
  SECTIONS.evenements = ['Événements', 'Boosts, défis et giveaways'];
  SECTIONS.progression = ['Progression', 'Niveau, badges et classement XP'];

  // Cartes de l'accueil
  const home = $('#accueil'), ref = $('#accueil .home-pulse') || $('#accueil .home-head');
  const banner = document.createElement('div'); banner.id = 'xpBanner'; banner.className = 'span12 xp-gate-block';
  banner.style.gridColumn = 'span 12';
  const daily = document.createElement('div'); daily.id = 'xpDaily'; daily.className = 'card span7 xp-gate-block xp-daily';
  const top5 = document.createElement('div'); top5.id = 'xpTop5'; top5.className = 'card span5 xp-gate-block';
  (ref || home).after(banner, daily, top5);

  // Overlays
  document.body.insertAdjacentHTML('beforeend', '<div id="xpPop" class="xp-pop hidden"></div><div id="xpBan" class="xp-ban hidden"></div>');

  // Admin
  const admin = $('#admin');
  if (admin) { const w = document.createElement('div'); w.id = 'xpAdmin'; w.style.display = 'contents'; admin.prepend(w); }
}

/* ---------- navigation ---------- */
function go(tab) {
  $$('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
  $$('.view').forEach(x => x.classList.toggle('hidden', x.id !== tab));
  try { render(); } catch (e) { /* ignore */ }
  document.body.classList.remove('nav-open');
  window.scrollTo(0, 0);
}
function onTab(tab) {
  if (!S.uid || S.banned) return;
  if (tab === 'accueil') { loadProgress().then(renderAll); loadTop5(); loadEvents(); }
  if (tab === 'progression') { loadProgress().then(renderHero); loadBadges(); loadHist(); loadLB(); }
  if (tab === 'evenements') loadEvents();
  if (tab === 'admin' && S.profile && S.profile.is_admin) loadAdmin();
}

function bindEvents() {
  $$('.tab[data-tab="evenements"],.tab[data-tab="progression"]').forEach(b => b.addEventListener('click', () => { go(b.dataset.tab); onTab(b.dataset.tab); }));
  document.addEventListener('click', e => {
    const t = e.target.closest('.tab');
    if (t && !['evenements', 'progression'].includes(t.dataset.tab)) setTimeout(() => onTab(t.dataset.tab), 0);
    const bell = $('#xpBell');
    if (bell && !bell.classList.contains('hidden') && !e.target.closest('.xp-bell-wrap')) bell.classList.add('hidden');
    const a = e.target.closest('[data-xp-act]');
    if (a) act(a);
    const gt = e.target.closest('[data-goto-tab]');
    if (gt) { go(gt.dataset.gotoTab); onTab(gt.dataset.gotoTab); }
    const per = e.target.closest('[data-xp-period]');
    if (per) {
      S.lbPeriod = per.dataset.xpPeriod;
      $$('[data-xp-period]').forEach(x => x.classList.toggle('active', x === per));
      loadLB();
    }
    if (e.target.closest('#xpPop')) $('#xpPop').classList.add('hidden');
  });
  $('#xpBellBtn').addEventListener('click', () => {
    const b = $('#xpBell'); b.classList.toggle('hidden'); renderBell();
  });
}

/* ---------- actions ---------- */
async function act(btn) {
  const a = btn.dataset.xpAct, id = btn.dataset.id;
  if (a === 'logout') { $('#switchprofile')?.click(); try { await S.sb.auth.signOut(); } catch (e) { /* ignore */ } return; }
  if (a === 'checkin') return doCheckin(btn);
  if (a === 'chest') return doChest(btn);
  if (a === 'join') return doJoin(btn, id);
  if (a === 'read-all') { await rpc('mark_notifications_read'); S.notifs.forEach(n => n.is_read = true); renderBell(); loadProgress(); return; }
  if (a === 'read') { const n = S.notifs.find(x => x.id === id); if (n && !n.is_read) { n.is_read = true; renderBell(); rpc('mark_notifications_read', { p_ids: [id] }); } return; }
  if (!S.profile || !S.profile.is_admin) return;
  if (a === 'preset') return fillPreset(btn.dataset.k);
  if (a === 'launch') return adminLaunch(btn);
  if (a === 'ev-end') return confirm2(btn, 'Confirmer la clôture', () => adminEnd(id));
  if (a === 'ev-cancel') return confirm2(btn, 'Confirmer l’annulation', () => adminCancel(id));
  if (a === 'ban') return confirm2(btn, 'Confirmer le bannissement', adminBan);
  if (a === 'unban') return adminUnban(btn.dataset.user);
  if (a === 'broadcast') return adminBroadcast();
  if (a === 'give-xp') return adminXp();
  if (a === 'give-badge') return adminBadge(true);
  if (a === 'take-badge') return adminBadge(false);
}

function confirm2(btn, label, fn) {
  if (!btn.dataset.sure) {
    btn.dataset.sure = '1'; btn.dataset.orig = btn.textContent; btn.textContent = label;
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.sure; btn.textContent = btn.dataset.orig; } }, 4000);
    return;
  }
  delete btn.dataset.sure; btn.textContent = btn.dataset.orig; fn();
}

async function doCheckin(btn) {
  btn.disabled = true;
  const before = S.progress;
  const { data, error } = await rpc('daily_checkin');
  if (error) { btn.disabled = false; return; }
  await loadProgress(); renderAll(); loadNotifs(); loadBadges(); loadTop5();
  if (data && !data.already) {
    pop({ icon: '🔥', title: '+' + nf(data.reward) + ' XP', sub: 'Série de ' + data.streak + ' jour' + (data.streak > 1 ? 's' : '') + (data.bonus_week ? ' · bonus de semaine +50 XP !' : ''), tone: 'gold' });
  }
  levelCheck(before, S.progress);
}
async function doChest(btn) {
  btn.disabled = true; btn.classList.add('shake');
  const before = S.progress;
  const { data, error } = await rpc('open_daily_chest');
  await new Promise(r => setTimeout(r, 700));
  if (error) { btn.disabled = false; btn.classList.remove('shake'); return; }
  await loadProgress(); renderAll(); loadNotifs();
  if (data && !data.already) {
    const names = { commun: 'Coffre commun', rare: 'Coffre rare', 'épique': 'Coffre épique', 'légendaire': 'Coffre LÉGENDAIRE' };
    pop({ icon: data.rarity === 'légendaire' ? '👑' : '🎁', title: '+' + nf(data.xp) + ' XP', sub: names[data.rarity] || 'Coffre', tone: RAR[data.rarity] || 'c' });
  }
  levelCheck(before, S.progress);
}
async function doJoin(btn, id) {
  btn.disabled = true;
  const { data, error } = await rpc('join_event', { p_event: id });
  if (error) { btn.disabled = false; return; }
  if (data && data.joined) pop({ icon: '🎉', title: 'Tu participes !', sub: '+5 XP · bonne chance', tone: 'r' });
  await Promise.all([loadEvents(), loadProgress()]); renderAll();
}
function levelCheck(before, after) {
  if (before && after && after.level > before.level) {
    setTimeout(() => pop({ icon: '⬆️', title: 'Niveau ' + after.level + ' !', sub: 'Tu deviens « ' + after.title + ' »', tone: 'e' }), 1800);
  }
}

/* ---------- pop-up de récompense ---------- */
function pop({ icon, title, sub, tone }) {
  const el = $('#xpPop');
  let conf = '';
  for (let i = 0; i < 26; i++) {
    conf += `<i style="left:${Math.random() * 100}%;animation-delay:${(Math.random() * .6).toFixed(2)}s;background:hsl(${Math.floor(Math.random() * 360)} 90% 60%)"></i>`;
  }
  el.innerHTML = `<div class="xp-conf">${conf}</div><div class="xp-pop-card tone-${tone || 'c'}"><div class="xp-pop-ic">${icon}</div><h2>${esc(title)}</h2><p>${esc(sub || '')}</p><small>Touche pour fermer</small></div>`;
  el.classList.remove('hidden');
  clearTimeout(pop.t);
  pop.t = setTimeout(() => el.classList.add('hidden'), 3800);
}

/* ---------- rendu : membre ---------- */
function renderAll() { renderChip(); renderBell(); renderDaily(); renderTop5(); renderBanner(); renderEvents(); renderHero(); renderBadges(); renderHist(); renderLB(); }

function renderChip() {
  const p = S.progress, el = $('#xpChip');
  if (!el) return;
  if (!p) { el.innerHTML = ''; return; }
  const span = Math.max(1, p.xp_next_level - p.xp_current_level);
  const pct = Math.max(0, Math.min(100, Math.round((p.xp - p.xp_current_level) / span * 100)));
  el.innerHTML = `<span class="xp-lvl">Niv ${p.level}</span><span class="xp-bar"><i style="width:${pct}%"></i></span><span class="xp-streak${p.checked_in_today ? '' : ' warn'}">🔥 ${p.streak}</span>`;
}

function renderBell() {
  const unread = S.notifs.filter(n => !n.is_read).length;
  const c = $('#xpBellCount');
  if (c) { c.textContent = unread > 9 ? '9+' : unread; c.classList.toggle('hidden', !unread); }
  const b = $('#xpBell');
  if (!b || b.classList.contains('hidden')) return;
  b.innerHTML = `<div class="xp-bell-head"><strong>Notifications</strong>${unread ? '<button data-xp-act="read-all">Tout marquer comme lu</button>' : ''}</div>` +
    (S.notifs.length ? S.notifs.map(n => `<div class="xp-notif${n.is_read ? '' : ' unread'}" data-xp-act="read" data-id="${esc(n.id)}"><span class="xp-notif-ic">${NOTIF_ICON[n.kind] || 'ℹ️'}</span><span class="xp-notif-tx"><b>${esc(n.title)}</b>${n.body ? '<small>' + esc(n.body) + '</small>' : ''}</span><em>${ago(n.created_at)}</em></div>`).join('') : '<div class="empty" style="padding:18px">Aucune notification pour le moment.</div>');
}

function activeBoost() {
  const now = Date.now();
  return S.events.filter(e => e.status === 'actif' && e.kind === 'xp_boost' && new Date(e.starts_at) <= now && new Date(e.ends_at) > now)
    .reduce((m, e) => Math.max(m, Number(e.xp_multiplier) || 1), 1);
}

function renderDaily() {
  const el = $('#xpDaily'), p = S.progress;
  if (!el) return;
  if (!p) { el.innerHTML = '<div class="empty">Chargement…</div>'; return; }
  const next = p.streak_alive ? p.streak + 1 : 1;
  const boost = activeBoost();
  const preview = Math.round((10 + Math.min(next, 10) * 5 + (next % 7 === 0 ? 50 : 0)) * boost);
  const cur = p.checked_in_today || p.streak_alive ? p.streak : 0;
  const inWeek = cur > 0 && cur % 7 === 0 ? 7 : cur % 7;
  let dots = '';
  for (let i = 1; i <= 7; i++) dots += `<span class="xp-dot${i <= inWeek ? ' on' : ''}${i === 7 ? ' big' : ''}">${i === 7 ? '🎁' : i}</span>`;
  let main;
  if (!p.checked_in_today) {
    main = `<button class="primary xp-cta" data-xp-act="checkin">Récupérer ma récompense · +${preview} XP${boost > 1 ? ' (x' + boost + ')' : ''}</button>
      ${p.streak > 0 && p.streak_alive ? `<p class="xp-warn">Ne perds pas ta série de ${p.streak} jour${p.streak > 1 ? 's' : ''} ! 🔥</p>` : ''}`;
  } else if (!p.chest_opened_today) {
    main = `<button class="primary xp-cta xp-chest" data-xp-act="chest"><span>🎁</span> Ouvrir mon coffre du jour</button><p class="hint">Une surprise t’attend : de 10 à 300 XP.</p>`;
  } else {
    main = `<div class="xp-done">✅ Récompenses du jour récupérées</div>`;
  }
  el.innerHTML = `<div class="xp-daily-head"><div><h2>Récompense du jour</h2><p class="muted">Reviens chaque jour pour faire grimper ta série.</p></div><div class="xp-flame">🔥<b>${p.streak}</b></div></div>
    <div class="xp-dots">${dots}</div>${main}
    ${p.checked_in_today ? `<p class="hint">Prochaine récompense dans <b id="xpMidnight">${fmt(parisToMidnight() * 1000)}</b></p>` : ''}`;
}

function renderTop5() {
  const el = $('#xpTop5');
  if (!el) return;
  const me = S.uid;
  const list = S.top5.length ? S.top5.map((x, i) => `<div class="rank${x.member_id === me ? ' me' : ''}"><span>${avatar(x.discord_avatar, x.pseudo)} <span class="rank-no">${i + 1}</span><b>${esc(x.pseudo)}</b> <small class="muted">Niv ${x.level}</small></span><b>${nf(x.points)} XP</b></div>`).join('') : '<div class="empty">Personne n’a encore gagné d’XP cette semaine. Sois le premier !</div>';
  el.innerHTML = `<h2>Ligue XP de la semaine</h2><p class="muted">Les 5 membres les plus actifs.</p>${list}<button class="secondary" data-goto-tab="progression">Voir ma progression</button>`;
}

function liveEvents() { const n = Date.now(); return S.events.filter(e => e.status === 'actif' && new Date(e.ends_at) > n); }

function renderBanner() {
  const el = $('#xpBanner');
  if (!el) return;
  const evs = liveEvents().slice(0, 3);
  el.innerHTML = evs.map(e => `<div class="xp-banner k-${esc(e.kind)}" data-goto-tab="evenements"><span class="xp-banner-ic">${(KINDS[e.kind] || ['🎉'])[0]}</span><span class="xp-banner-tx"><b>${esc(e.title)}</b><small>${e.kind === 'xp_boost' ? 'XP x' + e.xp_multiplier + ' · ' : ''}se termine dans <span data-until="${esc(e.ends_at)}">${fmt(new Date(e.ends_at) - Date.now())}</span></small></span><span class="xp-banner-go">Voir →</span></div>`).join('');
}

function evCard(e, admin) {
  const k = KINDS[e.kind] || ['🎉', 'Événement'], n = (S.parts[e.id] || []).length, joined = S.mine.has(e.id);
  const open = e.status === 'actif' && new Date(e.ends_at) > Date.now();
  return `<div class="xp-ev k-${esc(e.kind)}"><div class="xp-ev-ic">${k[0]}</div><div class="xp-ev-body">
    <div class="xp-ev-top"><b>${esc(e.title)}</b><span class="pill">${k[1]}</span><span class="pill">${TARGETS[e.target] || 'Tous'}</span></div>
    ${e.description ? `<p>${esc(e.description)}</p>` : ''}
    <div class="xp-ev-meta">${e.kind === 'xp_boost' ? `<span>⚡ XP x${esc(e.xp_multiplier)}</span>` : ''}${e.reward_xp > 0 ? `<span>🏆 jusqu’à ${nf(e.reward_xp)} XP</span>` : ''}<span>👥 ${n} participant${n > 1 ? 's' : ''}</span><span>⏳ ${open ? 'fin dans <b data-until="' + esc(e.ends_at) + '">' + fmt(new Date(e.ends_at) - Date.now()) + '</b>' : 'terminé, en attente des résultats'}</span></div></div>
    <div class="xp-ev-act">${!admin && e.kind !== 'xp_boost' ? (joined ? '<span class="st st-ok">Tu participes</span>' : (open ? `<button class="primary" data-xp-act="join" data-id="${esc(e.id)}">Participer</button>` : '')) : ''}${e.kind === 'xp_boost' && !admin ? '<span class="st st-ok">Automatique</span>' : ''}</div></div>`;
}

function renderEvents() {
  const el = $('#xpEvents'), done = $('#xpEventsDone');
  if (!el) return;
  const live = liveEvents();
  el.innerHTML = live.length ? live.map(e => evCard(e, false)).join('') : '<div class="empty">Aucun événement en cours. Reviens vite, une surprise peut tomber à tout moment !</div>';
  const fin = S.events.filter(e => e.status === 'terminé').slice(0, 6);
  done.innerHTML = fin.length ? fin.map(e => {
    const w = Array.isArray(e.winners) ? e.winners : [];
    return `<div class="entry"><strong>${(KINDS[e.kind] || ['🎉'])[0]} ${esc(e.title)}</strong><span class="muted">${w.length ? w.map(x => '#' + x.rank + ' ' + esc(x.pseudo)).join(' · ') : 'Événement terminé'}</span></div>`;
  }).join('') : '<div class="empty">Aucun événement terminé pour le moment.</div>';
}

function renderHero() {
  const el = $('#xpHero'), p = S.progress;
  if (!el) return;
  if (!p) { el.innerHTML = '<div class="empty">Chargement…</div>'; return; }
  const span = Math.max(1, p.xp_next_level - p.xp_current_level);
  const pct = Math.max(0, Math.min(100, Math.round((p.xp - p.xp_current_level) / span * 100)));
  el.innerHTML = `<div class="xp-hero-in"><div class="xp-ring" style="--pct:${pct}"><div><b>${p.level}</b><small>niveau</small></div></div>
    <div class="xp-hero-tx"><h2>${esc(p.title)} <span class="pill">${nf(p.xp)} XP</span></h2>
      <p class="muted">Encore ${nf(Math.max(0, p.xp_next_level - p.xp))} XP pour atteindre le niveau ${p.level + 1}.</p>
      <div class="xp-bar big"><i style="width:${pct}%"></i></div>
      <div class="xp-hero-stats"><span><b>#${p.rank}</b> classement général</span><span><b>🔥 ${p.streak}</b> jour${p.streak > 1 ? 's' : ''} de série</span><span><b>${p.best_streak}</b> record</span><span><b>${p.badges}</b>/${S.badges.length || '…'} badges</span></div></div></div>`;
}

function renderBadges() {
  const el = $('#xpBadges'), sub = $('#xpBadgeSub');
  if (!el) return;
  const got = Object.keys(S.myBadges).length;
  if (sub) sub.textContent = got + ' débloqué' + (got > 1 ? 's' : '') + ' sur ' + S.badges.length + '. Chaque badge rapporte des XP bonus.';
  el.innerHTML = S.badges.map(b => `<div class="xp-badge r-${RAR[b.rarity] || 'c'}${S.myBadges[b.code] ? ' got' : ''}" title="${esc(b.description)}"><span class="xp-badge-ic">${S.myBadges[b.code] ? esc(b.icon) : '🔒'}</span><b>${esc(b.name)}</b><small>${esc(b.description)}</small><em>${S.myBadges[b.code] ? 'Obtenu le ' + new Date(S.myBadges[b.code]).toLocaleDateString('fr-FR') : '+' + b.xp_reward + ' XP · ' + esc(b.rarity)}</em></div>`).join('');
}

function reasonLabel(h) {
  const r = h.reason || '';
  const map = { daily_checkin: 'Connexion quotidienne', daily_chest: 'Coffre du jour', activity_validated: 'Activité validée', event_join: 'Participation à un événement', event_win: 'Victoire à un événement', event_participation: 'Fin d’événement' };
  if (map[r]) return map[r];
  if (r === 'badge') { const b = S.badges.find(x => x.code === h.ref); return 'Badge : ' + (b ? b.name : h.ref); }
  if (r.startsWith('admin:')) return 'Bonus équipe' + r.slice(6);
  return r;
}
function renderHist() {
  const el = $('#xpHist');
  if (!el) return;
  el.innerHTML = S.hist.length ? S.hist.map(h => `<div class="entry hist"><span><strong>${esc(reasonLabel(h))}</strong><span class="muted">${ago(h.created_at)}</span></span><span class="st ${h.amount >= 0 ? 'st-ok' : 'st-no'}">${h.amount >= 0 ? '+' : ''}${nf(h.amount)} XP</span></div>`).join('') : '<div class="empty">Aucun gain pour le moment. Fais ta connexion quotidienne !</div>';
}

function renderLB() {
  const pod = $('#xpPodium'), list = $('#xpLb');
  if (!pod || !list) return;
  const medal = ['🥇 1er', '🥈 2e', '🥉 3e'];
  pod.innerHTML = S.lb.slice(0, 3).map((x, i) => `<div class="podium-item"><small>${medal[i]}</small>${avatar(x.discord_avatar, x.pseudo)}<strong>${esc(x.pseudo)}</strong><small>Niv ${x.level}</small><small>${nf(x.points)} XP</small></div>`).join('');
  list.innerHTML = S.lb.length ? S.lb.map(x => `<div class="rank${x.member_id === S.uid ? ' me' : ''}"><span>${avatar(x.discord_avatar, x.pseudo)} <span class="rank-no">${x.rank_pos}</span><b>${esc(x.pseudo)}</b> <small class="muted">${esc(x.role)} · Niv ${x.level}${x.streak ? ' · 🔥' + x.streak : ''}</small></span><b>${nf(x.points)} XP</b></div>`).join('') : '<div class="empty">Personne n’a encore marqué de points sur cette période.</div>';
}

/* ---------- tick (compteurs) ---------- */
function tick() {
  if (!S.uid || !document.body.classList.contains('xp-on')) return;
  $$('[data-until]').forEach(el => { el.textContent = fmt(new Date(el.dataset.until) - Date.now()); });
  const mid = $('#xpMidnight');
  if (mid) mid.textContent = fmt(parisToMidnight() * 1000);
  const d = parisDay();
  if (d !== S.day) { S.day = d; loadProgress().then(renderAll); }
}

/* ---------- ADMIN ---------- */
const PRESETS = [
  { k: 'happy', icon: '⚡', name: 'Happy hour x2', kind: 'xp_boost', min: 60, mult: 2, reward: 0, win: 1, title: 'Happy hour : XP x2', desc: 'Tous les XP gagnés pendant 1 heure sont doublés !' },
  { k: 'night', icon: '🔥', name: 'Soirée x3', kind: 'xp_boost', min: 180, mult: 3, reward: 0, win: 1, title: 'Soirée folle : XP x3', desc: 'Les XP sont triplés ce soir. Profites-en !' },
  { k: 'defi', icon: '🎯', name: 'Défi express', kind: 'challenge', min: 1440, mult: 1, reward: 200, win: 3, title: 'Défi express du jour', desc: 'Rejoins le défi et donne le meilleur de toi : les meilleurs gagnent des XP.' },
  { k: 'give', icon: '🎁', name: 'Giveaway', kind: 'giveaway', min: 2880, mult: 1, reward: 300, win: 1, title: 'Giveaway surprise', desc: 'Participe en un clic, un gagnant sera désigné.' },
  { k: 'raid', icon: '🚀', name: 'Raid commun', kind: 'raid', min: 120, mult: 1, reward: 150, win: 3, title: 'Raid de l’équipe', desc: 'Tous ensemble pour soutenir un live !' }
];
const BAN_DURATIONS = [['1', '1 heure'], ['24', '24 heures'], ['72', '3 jours'], ['168', '7 jours'], ['720', '30 jours'], ['', 'Définitif']];
const LOG_LABEL = {
  ban: 'a banni', unban: 'a levé le ban de', event_launch: 'a lancé un événement', event_end: 'a clôturé un événement',
  event_cancel: 'a annulé un événement', broadcast: 'a envoyé une annonce', grant_xp: 'a modifié les XP de', grant_badge: 'a donné un badge à',
  revoke_badge: 'a retiré un badge à', role_status: 'a changé le statut de', role_change: 'a changé le rôle de', admin_flag: 'a modifié les droits de'
};

async function loadAdmin() {
  if (!S.profile || !S.profile.is_admin) return;
  const [stats, members, bans, logs] = await Promise.all([
    rpc('admin_stats'),
    q(S.sb.from('profiles').select('id,pseudo,role,role_status,is_admin').order('pseudo')),
    q(S.sb.from('member_bans').select('id,user_id,reason,created_at,expires_at').is('lifted_at', null).order('created_at', { ascending: false })),
    q(S.sb.from('admin_logs').select('*').order('created_at', { ascending: false }).limit(30))
  ]);
  S.admin.stats = stats.data || null;
  S.members = members || [];
  S.admin.bans = (bans || []).filter(b => !b.expires_at || new Date(b.expires_at) > new Date());
  S.admin.logs = logs || [];
  renderAdmin();
}

const pseudoOf = id => (S.members.find(m => m.id === id) || {}).pseudo || 'Membre';

function saveDraft() {
  const d = {};
  $$('#xpAdmin [id^="xa-"]').forEach(i => { d[i.id] = i.value; });
  S.admin.draft = d;
}
function restoreDraft() {
  Object.entries(S.admin.draft).forEach(([id, v]) => { const i = document.getElementById(id); if (i) i.value = v; });
}

function renderAdmin() {
  const el = $('#xpAdmin');
  if (!el || !S.profile || !S.profile.is_admin) return;
  saveDraft();
  const st = S.admin.stats || {};
  const stat = (l, v) => `<div class="xp-stat"><small>${l}</small><b>${nf(v)}</b></div>`;
  const people = S.members.filter(m => !m.is_admin && m.role_status === 'approved');
  const opts = list => '<option value="">Choisir un membre</option>' + list.map(m => `<option value="${esc(m.id)}">${esc(m.pseudo)} · ${esc(m.role)}</option>`).join('');
  const liveAdminEvents = S.events.filter(e => ['actif', 'planifié'].includes(e.status));

  el.innerHTML = `
  <div class="card span12"><h2>Tableau de bord</h2><p class="muted">Un coup d’œil sur la vie de l’équipe.</p>
    <div class="xp-stats">${stat('Membres validés', st.members_approved)}${stat('Demandes en attente', st.members_pending)}${stat('Bannis actuellement', st.banned_now)}${stat('Nouveaux (7 j)', st.new_members_7d)}${stat('Connexions aujourd’hui', st.checkins_today)}${stat('Activités à valider', st.activities_pending)}${stat('Activités validées (7 j)', st.activities_validated_7d)}${stat('Événements en cours', st.events_live)}${stat('XP distribués (7 j)', st.xp_7d)}</div>
    <button class="secondary" onclick="document.querySelector('.tab[data-tab=admin]').click()">Actualiser</button></div>

  <div class="card span12"><h2>⚡ Lancer un mini événement</h2><p class="muted">Choisis un modèle, ajuste si besoin, puis lance. Les membres concernés sont notifiés tout de suite.</p>
    <div class="xp-presets">${PRESETS.map(p => `<button type="button" class="xp-preset" data-xp-act="preset" data-k="${p.k}"><span>${p.icon}</span>${p.name}</button>`).join('')}</div>
    <div class="row"><div><label for="xa-title">Titre</label><input id="xa-title" maxlength="100" placeholder="Ex. Happy hour : XP x2"></div>
      <div><label for="xa-kind">Type</label><select id="xa-kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}">${v[0]} ${v[1]}</option>`).join('')}</select></div></div>
    <div class="row"><div><label for="xa-dur">Durée</label><div class="xp-inline"><input id="xa-dur" type="number" min="1" value="60"><select id="xa-unit"><option value="1">minutes</option><option value="60" selected>heures</option><option value="1440">jours</option></select></div></div>
      <div><label for="xa-target">Pour qui ?</label><select id="xa-target">${Object.entries(TARGETS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div></div>
    <div class="row"><div><label for="xa-mult">Multiplicateur d’XP (boost)</label><select id="xa-mult">${[1, 1.5, 2, 3, 4, 5].map(v => `<option value="${v}">x${v}</option>`).join('')}</select></div>
      <div><label for="xa-reward">Récompense XP (gagnants)</label><input id="xa-reward" type="number" min="0" max="5000" value="0"></div>
      <div><label for="xa-win">Nombre de gagnants</label><select id="xa-win">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(v => `<option>${v}</option>`).join('')}</select></div></div>
    <label for="xa-desc">Description</label><textarea id="xa-desc" maxlength="1000" placeholder="Explique l’événement aux membres…"></textarea>
    <button class="primary" data-xp-act="launch">🚀 Lancer l’événement</button></div>

  <div class="card span12"><h2>Événements en cours</h2>${liveAdminEvents.length ? liveAdminEvents.map(e => adminEventRow(e)).join('') : '<div class="empty">Aucun événement actif. Lance-en un ci-dessus !</div>'}</div>

  <div class="card span6"><h2>🚫 Bannir un membre</h2><p class="muted">Le membre perd l’accès au site pendant la durée choisie.</p>
    <label for="xa-ban-user">Membre</label><select id="xa-ban-user">${opts(people)}</select>
    <div class="row"><div><label for="xa-ban-dur">Durée</label><select id="xa-ban-dur">${BAN_DURATIONS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></div>
      <div><label for="xa-ban-reason">Motif</label><input id="xa-ban-reason" maxlength="300" placeholder="Ex. spam dans les salons"></div></div>
    <button class="danger" data-xp-act="ban">Bannir</button>
    <h3 style="margin-top:22px">Bannis actuellement</h3>
    ${S.admin.bans.length ? S.admin.bans.map(b => `<div class="entry hist"><span><strong>${esc(pseudoOf(b.user_id))}</strong><span class="muted">${b.expires_at ? 'jusqu’au ' + esc(new Date(b.expires_at).toLocaleString('fr-FR')) : 'définitif'}${b.reason ? ' · ' + esc(b.reason) : ''}</span></span><button class="secondary" style="margin:0" data-xp-act="unban" data-user="${esc(b.user_id)}">Lever</button></div>`).join('') : '<div class="empty">Aucun membre banni.</div>'}</div>

  <div class="card span6"><h2>📢 Annonce instantanée</h2><p class="muted">Envoie une notification à un groupe en un clic.</p>
    <label for="xa-bc-title">Titre</label><input id="xa-bc-title" maxlength="120" placeholder="Ex. Live commun ce soir à 21h !">
    <label for="xa-bc-body">Message</label><textarea id="xa-bc-body" maxlength="400" placeholder="Détails (facultatif)"></textarea>
    <label for="xa-bc-target">Destinataires</label><select id="xa-bc-target">${Object.entries(TARGETS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <button class="primary" data-xp-act="broadcast">Envoyer</button>
    <hr style="margin:22px 0"><h2>🎁 XP et badges</h2>
    <label for="xa-xp-user">Membre</label><select id="xa-xp-user">${opts(people)}</select>
    <div class="row"><div><label for="xa-xp-amount">XP (négatif pour retirer)</label><input id="xa-xp-amount" type="number" value="100"></div><div><label for="xa-xp-reason">Raison</label><input id="xa-xp-reason" maxlength="40" placeholder="Ex. super live"></div></div>
    <button class="primary" data-xp-act="give-xp">Appliquer les XP</button>
    <label for="xa-badge">Badge</label><select id="xa-badge">${S.badges.map(b => `<option value="${esc(b.code)}">${esc(b.icon)} ${esc(b.name)}</option>`).join('')}</select>
    <div class="btn-line"><button class="secondary" data-xp-act="give-badge">Donner</button><button class="secondary" data-xp-act="take-badge">Retirer</button></div></div>

  <div class="card span12"><h2>Journal des actions</h2><p class="muted">Les 30 dernières actions de l’équipe d’administration.</p>
    ${S.admin.logs.length ? S.admin.logs.map(l => `<div class="entry hist"><span><strong>${esc(pseudoOf(l.actor_id))} ${esc(LOG_LABEL[l.action] || l.action)}${l.target_id ? ' ' + esc(pseudoOf(l.target_id)) : ''}</strong><span class="muted">${esc(logDetail(l))}</span></span><span class="muted">${ago(l.created_at)}</span></div>`).join('') : '<div class="empty">Aucune action enregistrée.</div>'}</div>`;
  restoreDraft();
}

function adminEventRow(e) {
  const parts = S.parts[e.id] || [];
  const k = KINDS[e.kind] || ['🎉', ''];
  const picker = e.kind === 'xp_boost' ? '' : `<details class="xp-details"><summary>Désigner les gagnants (${parts.length} participant${parts.length > 1 ? 's' : ''})</summary>
    ${parts.length ? Array.from({ length: Math.min(e.max_winners, parts.length) }, (_, i) => `<label>${i + 1}${i === 0 ? 'er' : 'e'} place</label><select data-win="${esc(e.id)}"><option value="">—</option>${parts.map(u => `<option value="${esc(u)}">${esc(pseudoOf(u))}</option>`).join('')}</select>`).join('') : '<p class="muted">Personne n’a encore participé.</p>'}</details>`;
  return `<div class="entry"><strong>${k[0]} ${esc(e.title)} <span class="pill">${esc(e.status)}</span></strong>
    <span class="muted">${e.kind === 'xp_boost' ? 'XP x' + esc(e.xp_multiplier) + ' · ' : ''}fin dans <span data-until="${esc(e.ends_at)}">${fmt(new Date(e.ends_at) - Date.now())}</span> · ${parts.length} participant${parts.length > 1 ? 's' : ''}</span>
    ${picker}<div class="btn-line"><button class="primary" data-xp-act="ev-end" data-id="${esc(e.id)}">Clôturer</button><button class="danger" data-xp-act="ev-cancel" data-id="${esc(e.id)}">Annuler</button></div></div>`;
}

function logDetail(l) {
  const d = l.details || {};
  if (l.action === 'ban') return (d.hours ? d.hours + ' h' : 'définitif') + (d.reason ? ' · ' + d.reason : '');
  if (l.action === 'event_launch') return d.title || '';
  if (l.action === 'broadcast') return (d.title || '') + ' (' + (d.count || 0) + ' destinataires)';
  if (l.action === 'grant_xp') return (d.amount > 0 ? '+' : '') + d.amount + ' XP' + (d.reason ? ' · ' + d.reason : '');
  if (l.action === 'role_change' || l.action === 'role_status') return (d.from || '') + ' → ' + (d.to || '');
  if (l.action === 'grant_badge' || l.action === 'revoke_badge') return d.badge || '';
  return '';
}

function v(id) { const e = document.getElementById(id); return e ? e.value.trim() : ''; }

function fillPreset(k) {
  const p = PRESETS.find(x => x.k === k);
  if (!p) return;
  const set = (id, val) => { const e = document.getElementById(id); if (e) e.value = val; };
  set('xa-title', p.title); set('xa-kind', p.kind); set('xa-target', 'tous');
  set('xa-mult', p.mult); set('xa-reward', p.reward); set('xa-win', p.win); set('xa-desc', p.desc);
  if (p.min % 1440 === 0) { set('xa-dur', p.min / 1440); set('xa-unit', 1440); }
  else if (p.min % 60 === 0) { set('xa-dur', p.min / 60); set('xa-unit', 60); }
  else { set('xa-dur', p.min); set('xa-unit', 1); }
  saveDraft();
  toast('Modèle chargé : ajuste puis lance l’événement.');
}

async function adminLaunch(btn) {
  const title = v('xa-title');
  if (!title) return toast('Donne un titre à l’événement.');
  const minutes = Math.round(Number(v('xa-dur')) * Number(v('xa-unit')));
  if (!minutes || minutes < 1) return toast('Durée invalide.');
  btn.disabled = true;
  const { error } = await rpc('admin_quick_event', {
    p_title: title, p_kind: v('xa-kind'), p_duration_minutes: minutes, p_target: v('xa-target'),
    p_multiplier: Number(v('xa-mult')) || 1, p_reward_xp: Number(v('xa-reward')) || 0,
    p_description: v('xa-desc'), p_max_winners: Number(v('xa-win')) || 1
  });
  btn.disabled = false;
  if (error) return;
  S.admin.draft = {};
  toast('Événement lancé ! Les membres sont notifiés.');
  await loadEvents(); loadAdmin();
}
async function adminEnd(id) {
  const winners = $$(`[data-win="${CSS.escape(id)}"]`).map(s => s.value).filter(Boolean);
  if (new Set(winners).size !== winners.length) return toast('Choisis un participant différent pour chaque place.');
  const { error } = await rpc('admin_end_event', { p_event: id, p_winners: winners });
  if (error) return;
  toast('Événement clôturé.');
  await loadEvents(); loadAdmin();
}
async function adminCancel(id) {
  const { error } = await rpc('admin_cancel_event', { p_event: id });
  if (error) return;
  toast('Événement annulé.');
  await loadEvents(); loadAdmin();
}
async function adminBan() {
  const user = v('xa-ban-user');
  if (!user) return toast('Choisis un membre à bannir.');
  const h = v('xa-ban-dur');
  const { error } = await rpc('admin_ban_member', { p_user: user, p_reason: v('xa-ban-reason') || null, p_hours: h ? Number(h) : null });
  if (error) return;
  S.admin.draft['xa-ban-user'] = ''; S.admin.draft['xa-ban-reason'] = '';
  toast(pseudoOf(user) + ' a été banni.');
  loadAdmin();
}
async function adminUnban(user) {
  const { error } = await rpc('admin_unban_member', { p_user: user });
  if (error) return;
  toast(pseudoOf(user) + ' peut de nouveau accéder au site.');
  loadAdmin();
}
async function adminBroadcast() {
  const title = v('xa-bc-title');
  if (!title) return toast('Ajoute un titre à l’annonce.');
  const { data, error } = await rpc('admin_broadcast', { p_title: title, p_body: v('xa-bc-body'), p_target: v('xa-bc-target') });
  if (error) return;
  S.admin.draft['xa-bc-title'] = ''; S.admin.draft['xa-bc-body'] = '';
  toast('Annonce envoyée à ' + (data || 0) + ' membre(s).');
  loadAdmin();
}
async function adminXp() {
  const user = v('xa-xp-user'), amount = Math.round(Number(v('xa-xp-amount')));
  if (!user) return toast('Choisis un membre.');
  if (!amount) return toast('Indique un montant d’XP (positif ou négatif).');
  const { error } = await rpc('admin_grant_xp', { p_user: user, p_amount: amount, p_reason: v('xa-xp-reason') || 'bonus admin' });
  if (error) return;
  toast((amount > 0 ? '+' : '') + amount + ' XP pour ' + pseudoOf(user) + '.');
  loadAdmin();
}
async function adminBadge(give) {
  const user = v('xa-xp-user'), code = v('xa-badge');
  if (!user || !code) return toast('Choisis un membre et un badge.');
  const { error } = await rpc(give ? 'admin_grant_badge' : 'admin_revoke_badge', { p_user: user, p_code: code });
  if (error) return;
  toast(give ? 'Badge donné.' : 'Badge retiré.');
  loadAdmin();
}

/* ---------- CSS ---------- */
function injectCss() {
  const st = document.createElement('style');
  st.id = 'infinity-boost-css';
  st.textContent = `
body:not(.xp-on) .xp-gate,body:not(.xp-on) .xp-gate-block{display:none!important}
.xp-top{display:flex;align-items:center;gap:10px;margin-left:auto}
.xp-chip{display:flex;align-items:center;gap:10px;padding:6px 12px;border:1px solid var(--line2);background:var(--s1);border-radius:99px;font-size:13px;font-weight:700;transition:border-color .15s}
.xp-chip:hover{border-color:var(--bb)}
.xp-lvl{color:var(--bh);font-family:var(--fh,inherit)}
.xp-bar{display:block;width:78px;height:7px;border-radius:99px;background:#ffffff14;overflow:hidden}
.xp-bar i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#2c6bff,#7aa2ff);transition:width .6s}
.xp-bar.big{width:100%;height:12px;margin:14px 0}
.xp-streak{color:#ffb454}.xp-streak.warn{animation:xpPulse 1.6s infinite}
@keyframes xpPulse{50%{opacity:.45}}
.xp-bell-wrap{position:relative}
.xp-bellbtn{position:relative;width:40px;height:40px;border-radius:10px;border:1px solid var(--line2);background:var(--s1);display:grid;place-items:center}
.xp-bellbtn svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.xp-bellbtn b{position:absolute;top:-6px;right:-6px;min-width:19px;height:19px;padding:0 5px;border-radius:99px;background:#ff5468;color:#fff;font-size:11px;display:grid;place-items:center}
.xp-bell{position:fixed;top:64px;right:16px;z-index:70;width:min(390px,calc(100vw - 24px));max-height:70vh;overflow:auto;background:var(--s1);border:1px solid var(--line2);border-radius:14px;box-shadow:0 24px 60px -20px #000}
.xp-bell-head{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;border-bottom:1px solid var(--line)}
.xp-bell-head button{font-size:12px;color:var(--bh);font-weight:600}
.xp-notif{display:flex;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);cursor:pointer}
.xp-notif.unread{background:var(--bs)}.xp-notif:hover{background:var(--s2)}
.xp-notif-ic{font-size:20px}.xp-notif-tx{flex:1;min-width:0}.xp-notif-tx b{display:block;font-size:14px}.xp-notif-tx small{display:block;color:var(--mu);font-size:12px}.xp-notif em{font-style:normal;color:var(--mu);font-size:11px;white-space:nowrap}
@media(max-width:700px){.xp-bar{display:none}.xp-chip{padding:6px 10px}}
.xp-daily-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.xp-flame{display:flex;align-items:center;gap:6px;font-size:26px}.xp-flame b{font-family:var(--fh,inherit);font-size:30px;color:#ffb454}
.xp-dots{display:flex;gap:8px;margin:16px 0}
.xp-dot{flex:1;height:40px;border-radius:12px;border:1px solid var(--line2);background:#05070d;display:grid;place-items:center;font-size:13px;font-weight:700;color:var(--mu)}
.xp-dot.on{background:linear-gradient(135deg,#2c6bff,#5a8cff);color:#fff;border-color:transparent}
.xp-dot.big{border-color:#f5c45188}
.xp-cta{width:100%;min-height:50px;font-size:15px;margin-top:4px;animation:xpGlow 2.2s infinite}
@keyframes xpGlow{50%{box-shadow:0 0 0 6px #2c6bff22,0 8px 22px -10px #2c6bffcc}}
.xp-chest.shake{animation:xpShake .35s infinite}
@keyframes xpShake{25%{transform:rotate(-2deg)}75%{transform:rotate(2deg)}}
.xp-warn{margin-top:10px;font-size:13px;color:#ffb454;font-weight:600}
.xp-done{padding:14px;text-align:center;border-radius:12px;border:1px solid #3ddc9755;background:#3ddc9712;color:#a8f0cd;font-weight:600}
.rank.me{background:var(--bs);border-radius:10px}
.xp-banner{display:flex;align-items:center;gap:14px;padding:14px 18px;margin-bottom:10px;border-radius:14px;border:1px solid var(--bb);background:linear-gradient(90deg,#2c6bff33,#0d121c);cursor:pointer}
.xp-banner.k-xp_boost{border-color:#f5c45188;background:linear-gradient(90deg,#f5c45126,#0d121c)}
.xp-banner-ic{font-size:26px}.xp-banner-tx{flex:1;min-width:0}.xp-banner-tx b{display:block}.xp-banner-tx small{color:var(--mu)}.xp-banner-go{font-weight:700;font-size:13px;color:var(--bh)}
.xp-ev{display:flex;gap:16px;align-items:center;padding:16px;margin-bottom:12px;border-radius:14px;border:1px solid var(--line2);background:var(--s2)}
.xp-ev.k-xp_boost{border-color:#f5c45155;background:linear-gradient(90deg,#f5c4511a,var(--s2))}
.xp-ev-ic{font-size:34px;flex:none}.xp-ev-body{flex:1;min-width:0}
.xp-ev-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.xp-ev-top b{font-size:16px;font-family:var(--fh,inherit)}
.xp-ev-body p{margin:6px 0;color:#b9c2d6;font-size:14px}.xp-ev-meta{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:13px;color:var(--mu)}
.xp-ev-act{flex:none}.xp-ev-act button{margin:0}
@media(max-width:620px){.xp-ev{flex-wrap:wrap}.xp-ev-act{width:100%}.xp-ev-act button{width:100%}}
.xp-hero-in{display:flex;gap:26px;align-items:center;flex-wrap:wrap}
.xp-ring{--pct:0;width:132px;height:132px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--bl) calc(var(--pct)*1%),#ffffff14 0)}
.xp-ring>div{width:104px;height:104px;border-radius:50%;background:var(--s1);display:grid;place-items:center;align-content:center;text-align:center}
.xp-ring b{font-family:var(--fh,inherit);font-size:38px;line-height:1}.xp-ring small{color:var(--mu);font-size:12px}
.xp-hero-tx{flex:1;min-width:240px}.xp-hero-tx h2{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.xp-hero-stats{display:flex;flex-wrap:wrap;gap:8px 22px;font-size:13px;color:var(--mu)}.xp-hero-stats b{color:var(--tx);margin-right:4px}
.xp-badges{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px;margin-top:14px}
.xp-badge{display:flex;flex-direction:column;gap:4px;padding:16px 12px;border-radius:14px;border:1px solid var(--line2);background:var(--s2);text-align:center;opacity:.55}
.xp-badge.got{opacity:1}.xp-badge-ic{font-size:30px}.xp-badge small{color:var(--mu);font-size:12px}.xp-badge em{font-style:normal;font-size:11px;color:var(--mu)}
.xp-badge.got.r-r{border-color:#2c6bff99}.xp-badge.got.r-e{border-color:#b26bff99;background:linear-gradient(180deg,#b26bff1a,var(--s2))}.xp-badge.got.r-l{border-color:#f5c451;background:linear-gradient(180deg,#f5c45128,var(--s2))}
.xp-stats{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin:14px 0 4px}
.xp-stat{padding:14px;border-radius:12px;background:var(--s2);border:1px solid var(--line)}.xp-stat small{display:block;color:var(--mu);font-size:12px}.xp-stat b{font-family:var(--fh,inherit);font-size:24px}
.xp-presets{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 4px}
.xp-preset{display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:12px;border:1px solid var(--line2);background:var(--s2);font-weight:600;font-size:14px;transition:border-color .15s,transform .15s}
.xp-preset:hover{border-color:var(--bb);transform:translateY(-1px)}.xp-preset span{font-size:20px}
.xp-inline{display:flex;gap:8px}.xp-inline input{flex:1}.xp-inline select{flex:1}
.xp-details{margin:10px 0;padding:10px 12px;border:1px solid var(--line2);border-radius:10px;background:#05070d}.xp-details summary{cursor:pointer;font-weight:600;font-size:14px}
.xp-pop{position:fixed;inset:0;z-index:250;display:grid;place-items:center;background:#000a;backdrop-filter:blur(4px);cursor:pointer}
.xp-pop-card{position:relative;text-align:center;padding:34px 44px;border-radius:22px;background:var(--s1);border:1px solid var(--line2);animation:xpIn .45s cubic-bezier(.2,1.4,.4,1) both}
.xp-pop-card h2{font-family:var(--fh,inherit);font-size:40px;margin:6px 0}.xp-pop-card p{color:var(--mu)}.xp-pop-card small{display:block;margin-top:14px;color:#566079;font-size:11px}
.xp-pop-ic{font-size:64px;animation:xpBounce 1s infinite}
.tone-gold,.tone-l{border-color:#f5c451;box-shadow:0 0 70px -10px #f5c45188}.tone-r{border-color:#2c6bff;box-shadow:0 0 70px -10px #2c6bff88}.tone-e{border-color:#b26bff;box-shadow:0 0 70px -10px #b26bff88}
@keyframes xpIn{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes xpBounce{50%{transform:translateY(-8px)}}
.xp-conf{position:absolute;inset:0;overflow:hidden;pointer-events:none}
.xp-conf i{position:absolute;top:-12px;width:8px;height:14px;border-radius:2px;animation:xpFall 2.4s linear infinite}
@keyframes xpFall{to{transform:translateY(105vh) rotate(540deg)}}
.xp-ban{position:fixed;inset:0;z-index:300;display:grid;place-items:center;background:var(--bg);padding:20px}
.xp-ban-card{max-width:440px;text-align:center;padding:34px;border-radius:20px;border:1px solid #ff6b7a55;background:var(--s1)}
.xp-ban-ic{font-size:56px}.xp-ban-reason{margin:12px 0;padding:10px;border-radius:10px;background:#ff6b7a14;color:#ffb3bb}
[data-reduce-motion=true] .xp-cta,[data-reduce-motion=true] .xp-pop-ic,[data-reduce-motion=true] .xp-conf i,[data-reduce-motion=true] .xp-streak{animation:none!important}
`;
  document.head.append(st);
}
})();


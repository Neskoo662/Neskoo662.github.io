/* infinity-supabase.js — inscription + demandes sur Supabase */
(() => {
'use strict';

if (window.__infinitySupabaseLoaded) return;
window.__infinitySupabaseLoaded = true;

const EMAIL_DOMAIN = 'infinity.local';

const $ = (s, r = document) => (r && r.querySelector ? r.querySelector(s) : null);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ROLES = ['Streamer test', 'Streamer confirmé', 'Référent streamer', 'CM test', 'CM confirmé', 'Référent CM', 'Gérant communication'];

function isClient(c) { return !!c && typeof c.from === 'function' && c.auth && typeof c.auth.signUp === 'function'; }
function findClient() {
  const tries = [() => window.sb, () => window.supabaseClient, () => window.sbClient, () => window.supa, () => window.client, () => window.supabase];
  for (const t of tries) { try { const c = t(); if (isClient(c)) return c; } catch (e) { /* absent */ } }
  return null;
}

let sb = null, bootTries = 0;
(function boot() {
  sb = findClient();
  if (sb) { start(); return; }
  if (++bootTries < 40) return setTimeout(boot, 300);
  console.warn('[infinity-supabase] client Supabase introuvable — vérifie l’ordre des <script>.');
})();

function isAdmin() { try { return sessionStorage.getItem('infinity_admin') === '1'; } catch (e) { return false; } }
function adminVisible() { const v = document.getElementById('admin'); return !!v && !v.classList.contains('hidden'); }

function start() {
  fixSignupTab();
  bindAdminGate();
  bindSignup();
  wrapRender();

  document.addEventListener('click', e => {
    const t = e.target.closest && e.target.closest('.tab[data-tab="admin"]');
    if (t) setTimeout(() => { if (isAdmin()) refreshPending(); }, 80);
  });

  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-sb-approve],[data-sb-reject]');
    if (!b || !isAdmin()) return;
    const id = b.dataset.sbApprove || b.dataset.sbReject;
    setStatus(b, id, b.dataset.sbApprove ? 'approved' : 'rejected');
  });
}

function fixSignupTab() {
  const form = document.getElementById('profile');
  if (form && !window.signupCard) {
    window.signupCard = form;
    form.classList.add('hidden');
    const pane = document.getElementById('signinCard');
    if (pane) pane.classList.remove('hidden');
  }
}

function setMsg(text, color) {
  const m = document.getElementById('authMessage');
  if (!m) return;
  m.textContent = text;
  m.style.color = color || '';
}

function bindAdminGate() {
  const btn = document.getElementById('authAdminLogin');
  if (!btn) return;
  btn.onclick = unlockAdmin;
  const pass = document.getElementById('authAdminPass');
  if (pass) {
    pass.hidden = true;
    const l = pass.previousElementSibling;
    if (l && l.tagName === 'LABEL') l.hidden = true;
  }
}

async function unlockAdmin() {
  const btn = document.getElementById('authAdminLogin');
  if (btn) { btn.disabled = true; btn.textContent = 'Vérification…'; }
  setMsg('Vérification du compte…');
  const restore = () => { if (btn) { btn.disabled = false; btn.textContent = 'Se connecter'; } };

  if (!sb) { setMsg('Client Supabase introuvable.', '#fca5a5'); restore(); return; }

  let session = null;
  try {
    const res = await sb.auth.getSession();
    session = res && res.data ? res.data.session : null;
  } catch (e) { setMsg('Lecture de la session impossible.', '#fca5a5'); restore(); return; }

  if (!session || !session.user) { setMsg('Connecte-toi d’abord avec ton compte, puis reviens ici.', '#fcd34d'); restore(); return; }

  let profile = null;
  try {
    const { data, error } = await sb.from('profiles').select('is_admin,pseudo').eq('id', session.user.id).maybeSingle();
    if (error) { setMsg('Lecture du profil impossible : ' + error.message, '#fca5a5'); restore(); return; }
    profile = data;
  } catch (e) { setMsg('Lecture du profil impossible.', '#fca5a5'); restore(); return; }

  if (!profile || !profile.is_admin) { setMsg('Ce compte n’a pas les droits administrateur.', '#fca5a5'); restore(); return; }

  try { sessionStorage.setItem('infinity_admin', '1'); } catch (e) { /* stockage bloqué */ }
  setMsg('Accès accordé. Ouverture…', '#86efac');
  setTimeout(() => location.reload(), 400);
}

function slugPseudo(p) {
  return String(p || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9._-]/g, '');
}
function emailFor(p) { const s = slugPseudo(p); return s ? s + '@' + EMAIL_DOMAIN : null; }

function field(form, names) {
  for (const n of names) {
    const el = form.querySelector('[name="' + n + '"]') || form.querySelector('#' + n) || form.querySelector('[id$="' + n + '" i]');
    if (el) return el;
  }
  return null;
}

function showMessage(text, ok) {
  let box = document.getElementById('signupSupabaseMsg');
  if (!box) {
    box = document.createElement('p');
    box.id = 'signupSupabaseMsg';
    box.style.cssText = 'margin:12px 0;padding:12px 14px;border-radius:10px;font-size:14px;font-weight:600;line-height:1.5';
    const form = document.getElementById('profile');
    if (form && form.parentNode) form.parentNode.insertBefore(box, form.nextSibling);
    else document.body.append(box);
  }
  box.textContent = text;
  box.style.background = ok ? '#0f2019' : '#241318';
  box.style.border = '1px solid ' + (ok ? '#3ddc9755' : '#ff6b7a66');
  box.style.color = ok ? '#a8f0cd' : '#ffb3bb';
}

function bindSignup() {
  const form = document.getElementById('profile');
  if (!form || form.dataset.sbBound === '1') return;
  form.dataset.sbBound = '1';
  form.addEventListener('submit', onSubmit, true);
}

async function onSubmit(e) {
  const form = e.currentTarget;
  if (form.classList.contains('hidden')) return;
  e.preventDefault();
  e.stopImmediatePropagation();

  const pseudoEl = field(form, ['pseudo', 'username', 'nom']);
  const tiktokEl = field(form, ['tiktok', 'tiktokUrl', 'compteTiktok']);
  const deptEl = field(form, ['dept', 'departement', 'department', 'region']);
  const roleEl = field(form, ['role', 'fonction', 'statut']);
  const passEl = field(form, ['password', 'mdp', 'motdepasse', 'pass']);

  const pseudo = pseudoEl ? String(pseudoEl.value).trim() : '';
  const tiktok = tiktokEl ? String(tiktokEl.value).trim() : '';
  const dept = deptEl ? String(deptEl.value).trim() : '';
  const role = roleEl ? String(roleEl.value).trim() : 'Streamer test';
  const password = passEl ? String(passEl.value) : '';

  if (!pseudo) { showMessage('Choisis un pseudo.', false); if (pseudoEl) pseudoEl.focus(); return; }
  if (pseudo.length > 30) { showMessage('Le pseudo ne doit pas dépasser 30 caractères.', false); return; }
  if (!tiktok) { showMessage('Indique ton compte TikTok.', false); if (tiktokEl) tiktokEl.focus(); return; }
  if (!dept) { showMessage('Indique ton département.', false); if (deptEl) deptEl.focus(); return; }
  if (password.length < 6) { showMessage('Le mot de passe doit faire au moins 6 caractères.', false); if (passEl) passEl.focus(); return; }
  if (!ROLES.includes(role)) { showMessage('Choisis un rôle dans la liste.', false); return; }

  const email = emailFor(pseudo);
  if (!email) { showMessage('Ce pseudo contient des caractères non autorisés.', false); return; }
  if (!sb) { showMessage('Connexion au serveur impossible. Recharge la page.', false); return; }

  const btn = form.querySelector('[type="submit"]') || form.querySelector('button');
  if (btn) { btn.disabled = true; btn.dataset.orig = btn.textContent; btn.textContent = 'Envoi…'; }

  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { pseudo, tiktok, dept, role } } });

  if (btn) { btn.disabled = false; btn.textContent = btn.dataset.orig || 'Créer un compte'; }

  if (error) {
    const m = String(error.message || '');
    if (/already registered|already exists|duplicate/i.test(m)) showMessage('Ce pseudo est déjà utilisé. Choisis-en un autre.', false);
    else if (/password/i.test(m)) showMessage('Mot de passe refusé : ' + m, false);
    else showMessage('Inscription impossible : ' + m, false);
    console.warn('[infinity-supabase] signUp:', error);
    return;
  }

  if (data && data.session) showMessage('Demande envoyée ! Ton compte est en attente de validation par un administrateur.', true);
  else showMessage('Demande envoyée ! Vérifie ta boîte mail pour confirmer, puis attends la validation d’un administrateur.', true);

  form.reset();
}

function wrapRender() {
  const orig = window.render;
  if (typeof orig !== 'function' || orig.__infinityWrapped) return;
  const w = function () {
    const out = orig.apply(this, arguments);
    if (isAdmin() && adminVisible()) refreshPending();
    return out;
  };
  w.__infinityWrapped = true;
  window.render = w;
}

async function refreshPending() {
  const box = document.getElementById('pending');
  if (!box || !sb) return;
  if (box.dataset.loading === '1') return;
  box.dataset.loading = '1';
  box.innerHTML = '<div class="empty">Chargement des demandes…</div>';

  const { data, error } = await sb
    .from('profiles')
    .select('id,pseudo,role,role_status,created_at,tiktok,dept')
    .eq('role_status', 'pending')
    .order('created_at', { ascending: true });

  box.dataset.loading = '0';

  if (error) {
    box.innerHTML = '<div class="empty">Lecture impossible : ' + esc(error.message) + '</div>';
    console.warn('[infinity-supabase] select profiles:', error);
    return;
  }
  if (!data || !data.length) { box.innerHTML = '<div class="empty">Aucune demande de compte.</div>'; return; }

  box.innerHTML = data.map(p => `
    <div class="entry">
      <strong>${esc(p.pseudo || 'Sans pseudo')} — ${esc(p.role || 'rôle non précisé')}</strong>
      <div class="muted">${p.tiktok ? 'TikTok : ' + esc(p.tiktok) + ' · ' : ''}${p.dept ? esc(p.dept) + ' · ' : ''}${p.created_at ? 'reçue le ' + new Date(p.created_at).toLocaleString('fr-FR') : ''}</div>
      <div class="row">
        <button class="primary" type="button" data-sb-approve="${esc(p.id)}">Accepter</button>
        <button class="danger" type="button" data-sb-reject="${esc(p.id)}">Refuser</button>
      </div>
    </div>`).join('');
}

async function setStatus(btn, id, status) {
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Enregistrement…';

  const { error } = await sb.from('profiles').update({ role_status: status }).eq('id', id);

  if (error) {
    btn.disabled = false;
    btn.textContent = orig;
    console.warn('[infinity-supabase] update profiles:', error);
    alert('Impossible de mettre à jour la demande : ' + error.message);
    return;
  }
  refreshPending();
}
})();

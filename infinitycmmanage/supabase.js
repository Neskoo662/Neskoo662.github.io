(() => {
  if (!window.supabase || !window.supabase.createClient) {
    const message = document.getElementById('loginMessage');
    if (message) {
      message.textContent = 'Le service Supabase ne se charge pas. Vérifie ta connexion Internet puis actualise la page.';
      message.style.color = '#fca5a5';
    }
    return;
  }

  const SUPABASE_URL = 'https://imqdnzxzyjsohortrcyl.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ERRVqzddNcoFRVtTZ44TEA_BTxVEzjw';
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
  const $ = (id) => document.getElementById(id);
  const roleOptions = [
    'Streamer test',
    'Streamer confirmé',
    'Référent streamer',
    'CM test',
    'CM confirmé',
    'Référent CM',
    'Gérant communication'
  ];
  let cloudProfile = null;
  let cloudLoad = null;
  const signupNotice = document.querySelector('#signupCard .notice');
  if (signupNotice) signupNotice.textContent = 'Les demandes de compte sont enregistrées dans la base Supabase de l’équipe.';

  async function pseudoEmail(pseudo) {
    const bytes = new TextEncoder().encode(pseudo.trim().normalize('NFKC').toLocaleLowerCase('fr'));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const suffix = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return `u${suffix}@users.infinity.invalid`;
  }

  function toMember(profile) {
    return {
      id: profile.id,
      pseudo: profile.pseudo,
      tiktok: profile.tiktok,
      dept: profile.dept,
      role: profile.role,
      roleStatus: profile.role_status,
      isAdmin: profile.is_admin,
      created: Date.parse(profile.created_at) || Date.now()
    };
  }

  function showAuth(message, color) {
    $('appShell').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    $('loginMessage').textContent = message || '';
    $('loginMessage').style.color = color || '';
  }

  function showApp(profile) {
    cloudProfile = profile;
    db.admin = Boolean(profile.is_admin);
    db.current = db.admin ? null : profile.id;
    db.members = [toMember(profile)];
    $('authScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    save();
  }

  async function getProfile(userId) {
    const { data, error } = await client
      .from('profiles')
      .select('id,pseudo,tiktok,dept,role,role_status,is_admin,created_at')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Profil introuvable. Vérifie que le script SQL Supabase a été exécuté.');
    return data;
  }

  function profileError(error) {
    const text = error && error.message ? error.message : 'Erreur Supabase inconnue.';
    if (/Invalid login credentials/i.test(text)) return 'Pseudo ou mot de passe incorrect.';
    if (/User already registered/i.test(text)) return 'Ce pseudo existe déjà.';
    if (/profiles|schema cache|relation/i.test(text)) return 'La base Supabase n’est pas encore configurée. Exécute le fichier supabase.sql dans Supabase.';
    if (/email.*confirm|confirm.*email/i.test(text)) return 'Désactive la confirmation par e-mail dans Supabase : les comptes utilisent un pseudo sans adresse e-mail.';
    return text;
  }

  async function activateUser(userId, adminOnly = false) {
    let profile;
    try {
      profile = await getProfile(userId);
    } catch (error) {
      await client.auth.signOut();
      throw error;
    }

    if (adminOnly && !profile.is_admin) {
      await client.auth.signOut();
      throw new Error('Ce compte n’a pas les droits administrateur.');
    }
    if (!profile.is_admin && profile.role_status !== 'approved') {
      await client.auth.signOut();
      showAuth(profile.role_status === 'rejected'
        ? 'Ta demande de compte a été refusée. Contacte l’administrateur.'
        : 'Ta demande est enregistrée. Attends que l’administrateur approuve ton compte.', '#fcd34d');
      return;
    }

    showApp(profile);
    if (db.admin) {
      document.querySelectorAll('.tab').forEach((tab) => tab.classList.remove('active'));
      document.querySelectorAll('.view').forEach((view) => view.classList.toggle('hidden', view.id !== 'admin'));
      render();
    }
  }

  async function signIn(pseudo, password, adminOnly = false) {
    const email = await pseudoEmail(pseudo);
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data.user) throw new Error('Supabase n’a pas retourné de compte.');
    await activateUser(data.user.id, adminOnly);
  }

  $('profile').onsubmit = async (event) => {
    event.preventDefault();
    clearSignupError();
    signupSuccess.classList.add('hidden');

    const button = $('createAccountBtn');
    const pseudo = $('pseudo').value.trim();
    const password = passInput.value;
    const confirmation = confirmInput.value;
    const dept = $('dept').value.trim();
    const tiktok = '@' + $('tiktok').value.trim().replace(/^@+/, '');
    const role = $('role').value;

    if (!pseudo || !dept || tiktok === '@') return showSignupError('Remplis ton pseudo, ton département et ton compte TikTok.');
    if (password.length < 8) return showSignupError('Ton mot de passe doit contenir au moins 8 caractères.');
    if (password !== confirmation) return showSignupError('Les deux mots de passe ne sont pas identiques.');
    if (!roleOptions.includes(role)) return showSignupError('Le rôle sélectionné est invalide.');

    button.disabled = true;
    button.textContent = 'Création en cours…';
    try {
      const email = await pseudoEmail(pseudo);
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: { data: { pseudo, tiktok, dept, role } }
      });
      if (error) throw error;
      if (!data.user || !data.user.identities?.length) throw new Error('Ce pseudo existe déjà.');
      if (!data.session) {
        throw new Error('Confirmation e-mail encore activée. Désactive-la dans Supabase, puis supprime ce compte non confirmé dans Authentication → Users avant de réessayer.');
      }
      const { error: signOutError } = await client.auth.signOut();
      if (signOutError) throw signOutError;

      signupForm.reset();
      tiktokInput.value = '';
      clearSignupError();
      signupSuccess.innerHTML = '<div class="success-animation"><span class="thumb">👍</span><div><strong>Demande envoyée !</strong><small>Elle est enregistrée en ligne. L’administrateur pourra la voir et l’approuver depuis son compte.</small></div></div>';
      signupSuccess.classList.remove('hidden');
      try { signupSuccess.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
    } catch (error) {
      showSignupError('Échec de création : ' + profileError(error));
      console.error('Erreur création Supabase :', error);
    } finally {
      button.disabled = false;
      button.textContent = 'Créer mon compte';
    }
  };

  $('loginForm').onsubmit = async (event) => {
    event.preventDefault();
    const button = $('loginForm').querySelector('button[type="submit"],button:not([type])');
    button.disabled = true;
    $('loginMessage').textContent = 'Connexion en cours…';
    try {
      await signIn($('loginPseudo').value.trim(), $('loginPassword').value);
      $('loginPassword').value = '';
      $('loginMessage').textContent = '';
    } catch (error) {
      showAuth(profileError(error), '#fca5a5');
      console.error('Erreur connexion Supabase :', error);
    } finally {
      button.disabled = false;
    }
  };

  const gate = $('authAdminPass').parentElement;
  const pseudoLabel = document.createElement('label');
  pseudoLabel.htmlFor = 'authAdminPseudo';
  pseudoLabel.textContent = 'Pseudo administrateur';
  const pseudoInput = document.createElement('input');
  pseudoInput.id = 'authAdminPseudo';
  pseudoInput.autocomplete = 'username';
  pseudoInput.placeholder = 'Ton pseudo administrateur';
  gate.insertBefore(pseudoLabel, $('authAdminPass').previousElementSibling);
  gate.insertBefore(pseudoInput, $('authAdminPass').previousElementSibling);
  $('authAdminPass').autocomplete = 'current-password';

  $('openAdminGate').onclick = () => {
    $('adminGate').classList.remove('hidden');
    $('authAdminPseudo').value = '';
    $('authAdminPass').value = '';
    $('authMessage').textContent = '';
    setTimeout(() => $('authAdminPseudo').focus(), 50);
  };
  $('authAdminLogin').onclick = async () => {
    const button = $('authAdminLogin');
    button.disabled = true;
    $('authMessage').textContent = 'Connexion en cours…';
    try {
      await signIn($('authAdminPseudo').value.trim(), $('authAdminPass').value, true);
      $('adminGate').classList.add('hidden');
      $('authAdminPass').value = '';
      $('authMessage').textContent = '';
    } catch (error) {
      $('authMessage').textContent = profileError(error);
      $('authMessage').style.color = '#fca5a5';
      console.error('Erreur connexion admin Supabase :', error);
    } finally {
      button.disabled = false;
    }
  };

  $('authAdminPass').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') $('authAdminLogin').click();
  });

  $('switchprofile').onclick = async () => {
    const { error } = await client.auth.signOut();
    db.current = null;
    db.admin = false;
    cloudProfile = null;
    try { sessionStorage.removeItem('infinity_admin'); } catch {}
    showAuth(error ? 'Déconnexion Supabase impossible : ' + profileError(error) : 'Tu es déconnecté.');
    closeNav();
    document.querySelector('.tab[data-tab="accueil"]').click();
  };

  async function refreshAdminProfiles() {
    if (!db.admin) return;
    if (cloudLoad) return cloudLoad;
    cloudLoad = (async () => {
      const { data, error } = await client
        .from('profiles')
        .select('id,pseudo,tiktok,dept,role,role_status,is_admin,created_at')
        .order('created_at', { ascending: false });
      if (error) {
        pending.innerHTML = '<div class="empty">Impossible de charger les profils Supabase : ' + esc(profileError(error)) + '</div>';
        adminMembers.textContent = 'Vérifie les règles SQL de Supabase.';
        return;
      }

      db.members = data.map(toMember);
      try {
        localStorage.setItem(KEY, JSON.stringify(Object.assign({}, db, { admin: false })));
      } catch (error) {
        console.error('Impossible de mettre en cache les profils :', error);
      }

      oldRender();
      const activitySection = pending.innerHTML;
      const divider = activitySection.indexOf('<hr');
      const activities = divider >= 0 ? activitySection.slice(divider) : '';
      const requests = data.filter((profile) => profile.role_status === 'pending');
      const requestHtml = requests.map((profile) =>
        `<div class="entry"><strong>${esc(profile.pseudo)} — ${esc(profile.dept)}</strong><div class="muted">TikTok : ${esc(profile.tiktok)} · Rôle demandé : ${esc(profile.role)}</div><div class="row"><button class="primary" onclick="approveMember('${profile.id}')">Accepter</button><button class="danger" onclick="rejectMember('${profile.id}',this)">Refuser</button></div></div>`
      ).join('');
      pending.innerHTML = '<h3>Demandes de comptes / rôles</h3>' +
        (requestHtml || '<div class="empty">Aucune demande de compte en attente.</div>') +
        '<hr style="border-color:var(--line);margin:18px 0"><h3>Activités à examiner</h3>' +
        (activities.includes('<h3>Activités à examiner</h3>')
          ? activities.slice(activities.indexOf('</h3>') + 5)
          : '<div class="empty">Aucune demande d’activité sur cet appareil.</div>');

      adminMembers.innerHTML = data.map((profile) =>
        `<div class="entry"><strong>${esc(profile.pseudo)} — ${esc(profile.dept)}</strong><div class="muted">${esc(profile.tiktok)} · ${esc(profile.role_status)}${profile.is_admin ? ' · Administrateur' : ''}</div><label for="role-${profile.id}">Rôle</label><select id="role-${profile.id}" onchange="changeRole('${profile.id}',this.value)">${[...roleOptions, ...(profile.role === 'Administrateur streamer cm' ? ['Administrateur streamer cm'] : [])].map((role) => `<option ${profile.role === role ? 'selected' : ''}>${esc(role)}</option>`).join('')}</select>${!profile.is_admin ? `<button class="danger" onclick="expelMember('${profile.id}',this)">Retirer ce membre</button>` : ''}</div>`
      ).join('') || '<div class="empty">Aucun profil.</div>';
    })().finally(() => { cloudLoad = null; });
    return cloudLoad;
  }

  const oldRender = render;
  render = function () {
    oldRender();
    if (db.admin) void refreshAdminProfiles();
  };

  window.approveMember = async (id) => {
    if (!db.admin) return;
    const { error } = await client.from('profiles').update({ role_status: 'approved' }).eq('id', id);
    if (error) return alert('Échec de validation : ' + profileError(error));
    render();
  };

  window.rejectMember = async (id, button) => {
    if (!db.admin) return;
    if (!button.dataset.sure) {
      button.dataset.sure = '1';
      button.textContent = 'Confirmer le refus';
      setTimeout(() => {
        if (button.isConnected) {
          delete button.dataset.sure;
          button.textContent = 'Refuser';
        }
      }, 4000);
      return;
    }
    const { error } = await client.from('profiles').update({ role_status: 'rejected' }).eq('id', id);
    if (error) return alert('Échec du refus : ' + profileError(error));
    render();
  };

  window.changeRole = async (id, role) => {
    if (!db.admin || ![...roleOptions, 'Administrateur streamer cm'].includes(role)) return;
    const { error } = await client.from('profiles').update({ role }).eq('id', id);
    if (error) {
      alert('Échec du changement de rôle : ' + profileError(error));
      render();
      return;
    }
    render();
  };

  window.expelMember = async (id, button) => {
    if (!db.admin) return;
    if (!button.dataset.sure) {
      button.dataset.sure = '1';
      button.textContent = 'Confirmer le retrait';
      setTimeout(() => {
        if (button.isConnected) {
          delete button.dataset.sure;
          button.textContent = 'Retirer ce membre';
        }
      }, 4000);
      return;
    }
    const { error } = await client.from('profiles').update({ role_status: 'rejected' }).eq('id', id);
    if (error) return alert('Échec du retrait : ' + profileError(error));
    render();
  };

  window.resetPw = () => alert('La réinitialisation de mot de passe doit être faite depuis Supabase Auth.');

  (async () => {
    db.current = null;
    db.admin = false;
    try { sessionStorage.removeItem('infinity_admin'); } catch {}
    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      if (data.session) {
        await activateUser(data.session.user.id);
      } else {
        showAuth('Les inscriptions et comptes sont maintenant partagés en ligne.');
      }
    } catch (error) {
      showAuth(profileError(error), '#fca5a5');
      console.error('Erreur initialisation Supabase :', error);
    }
  })();
})();

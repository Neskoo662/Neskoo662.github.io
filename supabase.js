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
  const elevatedRoleOptions = ['Fondateur', 'Neskoo'];
  const adminRoleOptions = [...roleOptions, 'Administrateur streamer cm', ...elevatedRoleOptions];
  let cloudProfile = null;
  let cloudLoad = null;
  let teamReady = false;
  let teamConnectionFailed = false;
  let offlineWarningShown = false;
  let teamRefresh = null;
  let teamSync = null;
  let teamSyncAgain = false;
  let teamChannel = null;
  let teamRefreshTimer = null;
  let teamSessionVersion = 0;
  let teamRefreshVersion = null;
  const teamBaseline = new Map();
  const syncStatus = document.createElement('button');
  syncStatus.type = 'button';
  syncStatus.className = 'sync-status';
  syncStatus.dataset.state = 'loading';
  syncStatus.textContent = 'Connexion...';
  syncStatus.setAttribute('aria-live', 'polite');
  syncStatus.title = 'Actualiser les données partagées';
  syncStatus.setAttribute('aria-label', 'État de synchronisation. Cliquer pour actualiser.');
  document.querySelector('.topbar')?.append(syncStatus);
  const footer = document.querySelector('footer');
  if (footer) footer.innerHTML = '<span>Infinity Stream Manager</span>';
  document.body.insertAdjacentHTML('beforeend', `
    <div id="discordPrompt" class="admin-gate hidden" role="dialog" aria-modal="true" aria-labelledby="discordPromptTitle" aria-describedby="discordPromptDescription">
      <div class="admin-gate-card">
        <button class="gate-close" id="dismissDiscordPrompt" type="button" aria-label="Fermer">×</button>
        <h2 id="discordPromptTitle">Relier ton compte Discord</h2>
        <p id="discordPromptDescription" class="muted">Autorise Discord pour afficher ta photo de profil sur le site. Tu peux passer cette étape et le faire plus tard dans Paramètres.</p>
        <div id="discordPromptStatus" class="notice hidden" aria-live="polite"></div>
        <button class="primary" id="confirmDiscordLink" type="button">Continuer avec Discord</button>
        <button class="secondary" id="skipDiscordLink" type="button">Plus tard</button>
      </div>
    </div>
  `);

  function setSyncStatus(text, state, detail = '') {
    syncStatus.textContent = text;
    syncStatus.dataset.state = state;
    syncStatus.title = detail || 'Clique pour actualiser les données partagées';
  }

  function recordKey(kind, id) {
    return `${kind}:${id}`;
  }

  function resetTeamSession() {
    teamSessionVersion += 1;
    teamReady = false;
    teamConnectionFailed = false;
    offlineWarningShown = false;
    clearTimeout(teamRefreshTimer);
    teamBaseline.clear();
    if (teamChannel) {
      void client.removeChannel(teamChannel);
      teamChannel = null;
    }
  }

  function toRecordRow(kind, item) {
    const key = recordKey(kind, item.id);
    const previous = teamBaseline.get(key);
    const ownerId = previous?.owner_id ||
      (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(item.member || '')
        ? item.member
        : cloudProfile?.id);
    const data = { ...item };
    delete data.id;
    delete data.status;
    if (kind === 'contest_entry') {
      delete data.member;
      delete data.time;
    }
    return {
      id: item.id,
      kind,
      owner_id: ownerId,
      data,
      status: kind === 'activity' || kind === 'contest' ? item.status : null
    };
  }

  function currentTeamRows() {
    return [
      ...(db.activities || []).map((item) => toRecordRow('activity', item)),
      ...(db.announcements || []).map((item) => toRecordRow('announcement', item)),
      ...(db.messages || []).map((item) => toRecordRow('message', item)),
      ...(db.contests || []).map((item) => toRecordRow('contest', item)),
      ...(db.contestEntries || []).map((item) => toRecordRow('contest_entry', item))
    ];
  }

  function rowSnapshot(row) {
    return JSON.stringify(row);
  }

  async function syncTeamChanges() {
    const currentRows = currentTeamRows();
    const currentKeys = new Set(currentRows.map((row) => recordKey(row.kind, row.id)));

    for (const [key, previous] of teamBaseline) {
      if (currentKeys.has(key)) continue;
      const { error } = await client.from('team_records').delete().eq('id', previous.id);
      if (error) throw error;
      teamBaseline.delete(key);
    }

    for (const row of currentRows) {
      if (!row.owner_id) throw new Error('Profil propriétaire introuvable pour une donnée partagée.');
      const key = recordKey(row.kind, row.id);
      const previous = teamBaseline.get(key);
      if (previous && rowSnapshot(previous) === rowSnapshot(row)) continue;

      const { data, error } = await client
        .from('team_records')
        .upsert(row, { onConflict: 'id' })
        .select('id,kind,owner_id,data,status')
        .single();
      if (error) throw error;

      teamBaseline.set(key, data);
      const items = row.kind === 'activity' ? db.activities
        : row.kind === 'announcement' ? db.announcements
          : row.kind === 'message' ? db.messages
            : row.kind === 'contest' ? db.contests
              : db.contestEntries;
      const item = items.find((entry) => entry.id === row.id);
      if (item) {
        for (const field of Object.keys(item)) {
          if (field !== 'status' && field !== 'id' && !(field in data.data)) delete item[field];
        }
        Object.assign(item, data.data, { id: data.id });
        if (row.kind === 'contest_entry') item.member = data.owner_id;
        if (row.kind === 'activity' || row.kind === 'contest') item.status = data.status;
      }
    }
  }

  function persistTeamData() {
    if (!cloudProfile) return Promise.resolve();
    if (!teamReady) {
      if (teamConnectionFailed && !offlineWarningShown) {
        offlineWarningShown = true;
        alert('La synchronisation n’est pas encore active. Tes changements restent sur cet appareil jusqu’à ce que la connexion Supabase soit rétablie.');
      }
      return Promise.resolve();
    }
    if (teamSync) {
      teamSyncAgain = true;
      return teamSync;
    }

    teamSync = (async () => {
      do {
        teamSyncAgain = false;
        setSyncStatus('Synchronisation...', 'loading');
        await syncTeamChanges();
      } while (teamSyncAgain);
      setSyncStatus('Données à jour', 'ok', 'Les données sont partagées avec l’équipe.');
    })().catch((error) => {
      console.error('Échec de synchronisation des données :', error);
      setSyncStatus('Erreur de synchro', 'error', error.message || 'Impossible de synchroniser les données.');
      alert('Impossible de partager les dernières modifications : ' + profileError(error));
    }).finally(() => {
      teamSync = null;
      if (teamSyncAgain) void persistTeamData();
    });
    return teamSync;
  }

  async function refreshTeamData() {
    if (!cloudProfile) return;
    if (teamSync) {
      teamSyncAgain = true;
      await teamSync;
    }
    if (!cloudProfile) return;
    const sessionVersion = teamSessionVersion;
    const profileId = cloudProfile.id;
    if (teamRefresh && teamRefreshVersion === sessionVersion) return teamRefresh;

    const refreshPromise = (async () => {
      setSyncStatus('Chargement...', 'loading');
      const cachedActivities = (db.activities || []).filter((item) => item.member === cloudProfile.id);
      const cachedMessages = (db.messages || []).filter((item) =>
        item.member === cloudProfile.id || (db.admin && item.member === 'admin'));
      const cachedAnnouncements = (db.announcements || []).filter((item) =>
        item.member === cloudProfile.id || (db.admin && item.member === 'admin'));
      const [profilesResult, recordsResult] = await Promise.all([
        client.from('profiles')
          .select('id,pseudo,tiktok,dept,role,role_status,is_admin,discord_username,discord_avatar,discord_linked,created_at')
          .order('created_at', { ascending: false }),
        client.from('team_records')
          .select('id,kind,owner_id,data,status')
          .order('created_at', { ascending: true })
      ]);
      if (profilesResult.error) throw profilesResult.error;
      if (recordsResult.error) throw recordsResult.error;
      if (sessionVersion !== teamSessionVersion || cloudProfile?.id !== profileId) return;

      const profiles = profilesResult.data.map(toMember);
      cloudProfile = profilesResult.data.find((profile) => profile.id === profileId) || cloudProfile;
      updateDiscordSettings(toMember(cloudProfile));
      if (!profiles.some((profile) => profile.id === cloudProfile.id)) {
        profiles.unshift(toMember(cloudProfile));
      }
      db.members = profiles;
      db.activities = [];
      db.announcements = [];
      db.messages = [];
      db.contests = [];
      db.contestEntries = [];
      teamBaseline.clear();
      const loadedIds = {
        activity: new Set(), announcement: new Set(), message: new Set(),
        contest: new Set(), contest_entry: new Set()
      };

      for (const row of recordsResult.data) {
        const item = { ...row.data, id: row.id };
        if (row.kind === 'activity') {
          item.member = row.owner_id;
          item.status = row.status;
          db.activities.push(item);
          loadedIds.activity.add(row.id);
        } else if (row.kind === 'announcement') {
          db.announcements.push(item);
          loadedIds.announcement.add(row.id);
        } else if (row.kind === 'message') {
          db.messages.push(item);
          loadedIds.message.add(row.id);
        } else if (row.kind === 'contest') {
          item.status = row.status;
          db.contests.push(item);
          loadedIds.contest.add(row.id);
        } else if (row.kind === 'contest_entry') {
          item.member = row.owner_id;
          db.contestEntries.push(item);
          loadedIds.contest_entry.add(row.id);
        }
        teamBaseline.set(recordKey(row.kind, row.id), row);
      }

      const migrateCached = (kind, items, destination) => {
        for (const item of items) {
          if (!loadedIds[kind].has(item.id)) destination.push(item);
        }
      };
      migrateCached('activity', cachedActivities, db.activities);
      migrateCached('announcement', cachedAnnouncements, db.announcements);
      migrateCached('message', cachedMessages, db.messages);

      teamReady = true;
      teamConnectionFailed = false;
      offlineWarningShown = false;
      try {
        localStorage.setItem(KEY, JSON.stringify(Object.assign({}, db, { admin: false })));
      } catch (error) {
        console.error('Impossible de mettre en cache les données partagées :', error);
      }
      setSyncStatus('Données à jour', 'ok', 'Les données sont partagées avec l’équipe.');
      render();
      if (cachedActivities.length || cachedAnnouncements.length || cachedMessages.length) {
        void persistTeamData();
      }
      if (!teamChannel) {
        teamChannel = client.channel('infinity-team-records')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'team_records' }, scheduleTeamRefresh)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, scheduleTeamRefresh)
          .subscribe();
      }
    })().catch((error) => {
      if (sessionVersion !== teamSessionVersion || cloudProfile?.id !== profileId) return;
      teamReady = false;
      teamConnectionFailed = true;
      setSyncStatus('Hors connexion', 'error', error.message || 'Impossible de charger les données partagées.');
      throw error;
    }).finally(() => {
      if (teamRefreshVersion === sessionVersion) {
        teamRefresh = null;
        teamRefreshVersion = null;
      }
    });
    teamRefresh = refreshPromise;
    teamRefreshVersion = sessionVersion;
    return refreshPromise;
  }

  function scheduleTeamRefresh() {
    clearTimeout(teamRefreshTimer);
    teamRefreshTimer = setTimeout(() => {
      if (teamSync) return scheduleTeamRefresh();
      void refreshTeamData().catch((error) => console.error('Actualisation des données impossible :', error));
    }, 350);
  }

  syncStatus.addEventListener('click', () => {
    void refreshTeamData().catch((error) => {
      console.error('Actualisation des données impossible :', error);
      alert('Impossible d’actualiser les données : ' + profileError(error));
    });
  });
  window.addEventListener('focus', scheduleTeamRefresh);
  window.setInterval(scheduleTeamRefresh, 30000);
  window.persistTeamData = persistTeamData;

  const signupNotice = document.querySelector('#signupCard .notice');
  if (signupNotice) signupNotice.textContent = 'Ta demande sera envoyée à l’équipe pour validation.';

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
      discordUsername: profile.discord_username,
      discordAvatar: profile.discord_avatar,
      discordLinked: profile.discord_linked,
      created: Date.parse(profile.created_at) || Date.now()
    };
  }

  function updateDiscordSettings(profile) {
    const status = $('discordLinkStatus');
    const button = $('discordLinkBtn');
    if (!status || !button) return;
    button.disabled = !cloudProfile;
    if (!cloudProfile) {
      status.textContent = 'Connecte-toi au site pour gérer ta liaison Discord.';
      return;
    }
    if (profile.discord_linked || profile.discord_avatar || profile.discord_username) {
      $('discordPrompt')?.classList.add('hidden');
      status.textContent = `Compte Discord lié${profile.discord_username ? ` : ${profile.discord_username}` : ''}.${profile.discord_avatar ? ' Ta photo s’affiche sur le site.' : ' Discord n’a pas encore fourni de photo de profil.'}`;
      button.textContent = 'Reconnecter Discord';
    } else {
      status.textContent = 'Aucun compte Discord lié. Autorise Discord pour afficher ta photo de profil.';
      button.textContent = 'Lier mon compte Discord';
    }
  }

  function maybePromptDiscord(profile) {
    if (profile.discord_linked || profile.discord_avatar || profile.discord_username) return;
    const promptKey = `infinity_discord_prompt_seen_${profile.id}`;
    try {
      if (localStorage.getItem(promptKey) === '1') return;
    } catch (error) {
      console.warn('Impossible de vérifier si la demande Discord a déjà été affichée :', error);
    }
    $('discordPrompt')?.classList.remove('hidden');
  }

  function dismissDiscordPrompt() {
    if (cloudProfile?.id) {
      try {
        localStorage.setItem(`infinity_discord_prompt_seen_${cloudProfile.id}`, '1');
      } catch (error) {
        console.warn('Impossible d’enregistrer le choix de liaison Discord :', error);
      }
    }
    $('discordPrompt')?.classList.add('hidden');
  }

  function showAuth(message, color) {
    $('appShell').classList.add('hidden');
    $('authScreen').classList.remove('hidden');
    $('loginMessage').textContent = message || '';
    $('loginMessage').style.color = color || '';
  }

  function showApp(profile) {
    if (cloudProfile?.id !== profile.id) resetTeamSession();
    cloudProfile = profile;
    db.admin = Boolean(profile.is_admin);
    db.current = db.admin ? null : profile.id;
    db.members = [toMember(profile)];
    $('authScreen').classList.add('hidden');
    $('appShell').classList.remove('hidden');
    updateDiscordSettings(toMember(profile));
    save();
    document.querySelector('.tab[data-tab="accueil"]')?.click();
    maybePromptDiscord(profile);
    document.body.classList.add('session-welcome');
    window.setTimeout(() => document.body.classList.remove('session-welcome'), 1600);
  }

  async function getProfile(userId) {
    const { data, error } = await client
      .from('profiles')
      .select('id,pseudo,tiktok,dept,role,role_status,is_admin,discord_username,discord_avatar,discord_linked,created_at')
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
    if (/team_records|is_site_member|can_read_team_record/i.test(text)) return 'Le partage des données doit être activé : exécute le fichier supabase.sql dans Supabase.';
    if (/profiles|schema cache|relation/i.test(text)) return 'La base Supabase n’est pas encore configurée. Exécute le fichier supabase.sql dans Supabase.';
    if (/email.*confirm|confirm.*email/i.test(text)) return 'Désactive la confirmation par e-mail dans Supabase : les comptes utilisent un pseudo sans adresse e-mail.';
    return text;
  }

  async function startDiscordLink(button, status) {
    if (!cloudProfile) {
      status.textContent = 'Connecte-toi au site avant de lier Discord.';
      return;
    }
    button.disabled = true;
    status.classList.remove('hidden');
    status.textContent = 'Ouverture sécurisée de Discord...';
    try {
      const { error } = await client.auth.linkIdentity({
        provider: 'discord',
        options: { redirectTo: window.location.href, scopes: 'identify' }
      });
      if (error) throw error;
    } catch (error) {
      status.textContent = 'Impossible de lier Discord : ' + profileError(error);
      button.disabled = false;
      console.error('Échec de la liaison Discord :', error);
    }
  }

  $('discordLinkBtn').addEventListener('click', () =>
    startDiscordLink($('discordLinkBtn'), $('discordLinkStatus')));
  $('confirmDiscordLink').addEventListener('click', () =>
    startDiscordLink($('confirmDiscordLink'), $('discordPromptStatus')));
  $('dismissDiscordPrompt').addEventListener('click', dismissDiscordPrompt);
  $('skipDiscordLink').addEventListener('click', dismissDiscordPrompt);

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
    try {
      await refreshTeamData();
    } catch (error) {
      console.error('Les données partagées sont indisponibles :', error);
      alert('Connexion réussie, mais les données partagées ne sont pas encore disponibles. Vérifie le badge en haut du site.');
    }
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
    if (teamSync) await teamSync;
    const { error } = await client.auth.signOut();
    db.current = null;
    db.admin = false;
    cloudProfile = null;
    resetTeamSession();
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
        .select('id,pseudo,tiktok,dept,role,role_status,is_admin,discord_username,discord_avatar,discord_linked,created_at')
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
        `<div class="entry"><strong>${esc(profile.pseudo)} — ${esc(profile.dept)}</strong><div class="muted">${esc(profile.tiktok)} · ${esc(profile.role_status)}${profile.is_admin ? ' · Administrateur' : ''}</div><label for="role-${profile.id}">Rôle</label><select id="role-${profile.id}" onchange="changeRole('${profile.id}',this.value)">${adminRoleOptions.map((role) => `<option ${profile.role === role ? 'selected' : ''}>${esc(role)}</option>`).join('')}</select>${!profile.is_admin ? `<button class="danger" onclick="expelMember('${profile.id}',this)">Retirer ce membre</button>` : ''}</div>`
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
    if (!db.admin || !adminRoleOptions.includes(role)) return;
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

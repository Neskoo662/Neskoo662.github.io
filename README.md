# Infinity Stream Manager

Site public : <https://neskoo662.github.io/>

## Activer les comptes et demandes partagés

1. Dans Supabase, ouvre le [SQL Editor du projet](https://supabase.com/dashboard/project/imqdnzxzyjsohortrcyl/sql/new).
2. Ouvre `supabase.sql` dans ce dépôt, copie tout son contenu dans l’éditeur SQL, puis clique sur **Run**.
3. Dans Supabase, ouvre **Authentication → Sign In / Providers → Email** et désactive **Confirm email**. Le site utilise un pseudo, pas une vraie adresse e-mail.
4. Sur le site, crée un compte avec le pseudo que tu veux utiliser comme administrateur.
5. Dans le SQL Editor, exécute la requête ci-dessous en remplaçant `TON_PSEUDO` par ce pseudo :

   ```sql
   update public.profiles
   set is_admin = true,
       role_status = 'approved',
       role = 'Administrateur streamer cm'
   where lower(pseudo) = lower('TON_PSEUDO');
   ```
       Pour attribuer directement ton rôle propriétaire, remplace `Administrateur streamer cm` par `Neskoo`.

6. Connecte-toi au site avec ce pseudo et son mot de passe, puis ouvre l’accès administration.

La clé publishable Supabase présente dans `supabase.js` est prévue pour être publique ; les accès sont contrôlés par les règles de `supabase.sql`. N’ajoute jamais de clé `service_role` ou `sb_secret` au site.

**Important :** une clé secrète Supabase a été partagée dans une conversation. Révoque-la dans **Project Settings → API Keys** et crée-en une nouvelle. Le site n’en a pas besoin.

## Partager les activités, annonces et messages

Après la mise à jour du site, exécute à nouveau le fichier `supabase.sql` dans le SQL Editor Supabase. Il ajoute les règles de partage et de sécurité sans supprimer les profils déjà créés. Les membres approuvés pourront ensuite voir les activités, annonces et messages de l’équipe. Un indicateur en haut du site montre si les données sont synchronisées ; clique dessus pour actualiser.

La branche GitHub `backup-before-site-improvements` conserve la version du site d’avant ces améliorations.

## Paramètres d’affichage

L’onglet **Paramètres** permet à chaque membre de choisir le thème clair ou sombre, d’agrandir les textes et de réduire les animations. Ces préférences sont enregistrées séparément sur son appareil.

## Concours et profils Discord

1. Exécute de nouveau `supabase.sql` dans le SQL Editor Supabase. Il ajoute les concours et les champs de profil Discord sans effacer les comptes, et synchronise aussi les identités Discord déjà liées.
2. Dans le [portail développeur Discord](https://discord.com/developers/applications), crée une application et copie son identifiant et son secret OAuth.
3. Dans Supabase → **Authentication → Providers → Discord**, active Discord et colle l’identifiant et le secret. Utilise l’URL de retour affichée par Supabase dans la configuration OAuth de l’application Discord (pour ce projet : `https://imqdnzxzyjsohortrcyl.supabase.co/auth/v1/callback`).
4. Dans Supabase → **Authentication → URL Configuration → Redirect URLs**, ajoute `https://neskoo662.github.io/**` et `https://neskoo662.github.io/infinitycmmanage/**`.
5. Chaque membre se connecte au site, ouvre **Paramètres → Compte Discord**, puis choisit **Lier mon compte Discord**. Discord ne partage avec le site que son identifiant de profil et son avatar.

Seul un compte administrateur Supabase peut lancer ou terminer un concours. Les membres approuvés peuvent participer ; l’administrateur choisit le nombre de gagnants parmi les inscrits.

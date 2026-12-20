-- Infinity Stream Manager: profils partagés et demandes de compte.
-- À exécuter une seule fois dans Supabase > SQL Editor.

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  pseudo text not null,
  tiktok text not null,
  dept text not null,
  role text not null check (role in (
    'Streamer test',
    'Streamer confirmé',
    'Référent streamer',
    'CM test',
    'CM confirmé',
    'Référent CM',
    'Gérant communication',
    'Administrateur streamer cm',
    'Fondateur',
    'Neskoo'
  )),
  role_status text not null default 'pending'
    check (role_status in ('pending', 'approved', 'rejected')),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in (
    'Streamer test',
    'Streamer confirmé',
    'Référent streamer',
    'CM test',
    'CM confirmé',
    'Référent CM',
    'Gérant communication',
    'Administrateur streamer cm',
    'Fondateur',
    'Neskoo'
  ));

create unique index if not exists profiles_pseudo_lower_unique
  on public.profiles (lower(pseudo));

alter table public.profiles enable row level security;
alter table public.profiles add column if not exists discord_username text;
alter table public.profiles add column if not exists discord_avatar text;
alter table public.profiles add column if not exists discord_linked boolean not null default false;
revoke all on public.profiles from anon, authenticated;
grant select, update on public.profiles to authenticated;

create or replace function public.is_site_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and is_admin = true
  );
$$;

revoke all on function public.is_site_admin() from public;
grant execute on function public.is_site_admin() to authenticated;

drop policy if exists "Profiles visible to owner and admins" on public.profiles;
create policy "Profiles visible to owner and admins"
  on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or (select public.is_site_admin())
    or role_status = 'approved'
  );

drop policy if exists "Only admins can update profiles" on public.profiles;
create policy "Only admins can update profiles"
  on public.profiles for update to authenticated
  using ((select public.is_site_admin()))
  with check ((select public.is_site_admin()));

create or replace function public.create_infinity_profile()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  requested_role text := new.raw_user_meta_data ->> 'role';
begin
  if requested_role is null or requested_role not in (
    'Streamer test',
    'Streamer confirmé',
    'Référent streamer',
    'CM test',
    'CM confirmé',
    'Référent CM',
    'Gérant communication'
  ) then
    requested_role := 'Streamer test';
  end if;

  insert into public.profiles (id, pseudo, tiktok, dept, role, role_status, is_admin)
  values (
    new.id,
    left(trim(new.raw_user_meta_data ->> 'pseudo'), 30),
    left(trim(new.raw_user_meta_data ->> 'tiktok'), 40),
    left(trim(new.raw_user_meta_data ->> 'dept'), 40),
    requested_role,
    'pending',
    false
  );

  return new;
end;
$$;

drop trigger if exists create_infinity_profile on auth.users;
create trigger create_infinity_profile
  after insert on auth.users
  for each row execute function public.create_infinity_profile();

create or replace function public.sync_discord_profile()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  discord_data jsonb;
  avatar_url text;
  discord_name text;
  discord_is_linked boolean;
begin
  select identity.identity_data into discord_data
  from auth.identities identity
  where identity.user_id = new.id
    and identity.provider = 'discord'
  order by identity.updated_at desc nulls last
  limit 1;
  discord_is_linked := exists (
    select 1 from auth.identities identity
    where identity.user_id = new.id
      and identity.provider = 'discord'
  );

  discord_name := coalesce(
    discord_data ->> 'full_name',
    discord_data ->> 'name',
    discord_data ->> 'user_name',
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'name'
  );
  avatar_url := coalesce(
    discord_data ->> 'avatar_url',
    discord_data ->> 'picture',
    new.raw_user_meta_data ->> 'avatar_url'
  );
  if avatar_url !~ '^https://(cdn\.discordapp\.com|media\.discordapp\.net)/' then
    avatar_url := null;
  end if;
  update public.profiles
  set discord_username = left(discord_name, 80),
      discord_avatar = avatar_url,
      discord_linked = discord_is_linked
  where id = new.id
    and (discord_username is distinct from left(discord_name, 80)
      or discord_avatar is distinct from avatar_url
      or discord_linked is distinct from discord_is_linked);
  return new;
end;
$$;

drop trigger if exists sync_discord_profile on auth.users;
create trigger sync_discord_profile
  after update of raw_user_meta_data on auth.users
  for each row execute function public.sync_discord_profile();

create or replace function public.sync_discord_identity_profile()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  avatar_url text := coalesce(new.identity_data ->> 'avatar_url', new.identity_data ->> 'picture');
  discord_name text := coalesce(
    new.identity_data ->> 'full_name',
    new.identity_data ->> 'name',
    new.identity_data ->> 'user_name'
  );
begin
  if new.provider <> 'discord' then
    return new;
  end if;

  if avatar_url !~ '^https://(cdn\.discordapp\.com|media\.discordapp\.net)/' then
    avatar_url := null;
  end if;

  update public.profiles
  set discord_username = left(discord_name, 80),
      discord_avatar = avatar_url,
      discord_linked = true
  where id = new.user_id
    and (discord_username is distinct from left(discord_name, 80)
      or discord_avatar is distinct from avatar_url
      or discord_linked is distinct from true);
  return new;
end;
$$;

drop trigger if exists sync_discord_identity_profile on auth.identities;
create trigger sync_discord_identity_profile
  after insert or update on auth.identities
  for each row execute function public.sync_discord_identity_profile();

update public.profiles profile
set discord_username = left(coalesce(
      identity.identity_data ->> 'full_name',
      identity.identity_data ->> 'name',
      identity.identity_data ->> 'user_name'
    ), 80),
    discord_avatar = case
      when coalesce(identity.identity_data ->> 'avatar_url', identity.identity_data ->> 'picture')
        ~ '^https://(cdn\.discordapp\.com|media\.discordapp\.net)/'
      then coalesce(identity.identity_data ->> 'avatar_url', identity.identity_data ->> 'picture')
      else null
    end,
    discord_linked = true
from auth.identities identity
where identity.user_id = profile.id
  and identity.provider = 'discord';

-- Après la première inscription avec ton pseudo, remplace TON_PSEUDO ci-dessous
-- par ton pseudo et exécute cette requête pour obtenir les droits administrateur.
-- update public.profiles
-- set is_admin = true, role_status = 'approved', role = 'Neskoo'
-- where lower(pseudo) = lower('TON_PSEUDO');

-- Le compte administrateur principal reçoit le rôle Neskoo.
-- Pour l’attribuer ici, indique ton pseudo et décommente la requête.
-- update public.profiles
-- set role = 'Neskoo', role_status = 'approved'
-- where lower(pseudo) = lower('TON_PSEUDO') and is_admin = true;

-- Donnees partagees du site : activites, annonces et messages.
create table if not exists public.team_records (
  id uuid primary key,
  kind text not null check (kind in ('activity', 'announcement', 'message', 'contest', 'contest_entry')),
  owner_id uuid not null references auth.users (id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  status text check (status in ('en cours', 'en attente', 'validé', 'refusé', 'ouvert', 'terminé')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.team_records drop constraint if exists team_records_kind_check;
alter table public.team_records add constraint team_records_kind_check
  check (kind in ('activity', 'announcement', 'message', 'contest', 'contest_entry'));
alter table public.team_records drop constraint if exists team_records_status_check;
alter table public.team_records add constraint team_records_status_check
  check (status is null or status in ('en cours', 'en attente', 'validé', 'refusé', 'ouvert', 'terminé'));

create index if not exists team_records_kind_created_idx
  on public.team_records (kind, created_at desc);
create index if not exists team_records_owner_idx
  on public.team_records (owner_id, kind);
create unique index if not exists team_contest_entries_unique
  on public.team_records ((data ->> 'contest_id'), owner_id)
  where kind = 'contest_entry';

alter table public.team_records enable row level security;
revoke all on public.team_records from anon, authenticated;
grant select, insert, update, delete on public.team_records to authenticated;

create or replace function public.is_site_member()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and (is_admin = true or role_status = 'approved')
  );
$$;

create or replace function public.is_site_moderator()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and (
        is_admin = true
        or (role_status = 'approved' and role in ('Gérant communication', 'Fondateur', 'Neskoo'))
      )
  );
$$;

revoke all on function public.is_site_member() from public;
revoke all on function public.is_site_moderator() from public;
grant execute on function public.is_site_member() to authenticated;
grant execute on function public.is_site_moderator() to authenticated;

create or replace function public.can_read_team_record(
  record_kind text,
  record_owner uuid,
  record_data jsonb,
  record_status text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = (select auth.uid())
      and (p.is_admin = true or p.role_status = 'approved')
      and (
        p.is_admin = true
        or p.role in ('Gérant communication', 'Fondateur', 'Neskoo')
        or (
          record_kind = 'activity'
          and (record_owner = p.id or record_status = 'validé')
        )
        or (
          record_kind = 'announcement'
          and (
            record_data ->> 'target' = 'tous'
            or (record_data ->> 'target' = 'streamer' and p.role ilike '%streamer%')
            or (record_data ->> 'target' = 'cm' and p.role ilike '%cm%')
          )
        )
        or (
          record_kind = 'message'
          and (
            (record_data ->> 'room' = 'streamer' and p.role ilike '%streamer%')
            or (record_data ->> 'room' = 'cm' and p.role ilike '%cm%')
            or (record_data ->> 'room' = 'haut' and
              (p.role ilike '%référent%' or p.role in ('Gérant communication', 'Fondateur', 'Neskoo')))
            or (record_data ->> 'room' = 'mix' and
              (p.role ilike '%streamer%' or p.role ilike '%cm%'))
          )
        )
        or (
          record_kind = 'contest'
        )
        or (
          record_kind = 'contest_entry'
          and (record_owner = p.id or p.is_admin = true)
        )
      )
  );
$$;

revoke all on function public.can_read_team_record(text, uuid, jsonb, text) from public;
grant execute on function public.can_read_team_record(text, uuid, jsonb, text) to authenticated;

drop policy if exists "Approved members can read team records" on public.team_records;
create policy "Approved members can read team records"
  on public.team_records for select to authenticated
  using ((
    select public.can_read_team_record(kind, owner_id, data, status)
  ));

drop policy if exists "Members can create their own team records" on public.team_records;
create policy "Members can create their own team records"
  on public.team_records for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and (
      (kind in ('activity', 'message') and (select public.is_site_member()))
      or kind = 'contest_entry'
      or (kind = 'announcement' and (select public.is_site_moderator()))
      or (kind = 'contest' and (select public.is_site_admin()))
    )
  );

drop policy if exists "Members and moderators can update team records" on public.team_records;
create policy "Members and moderators can update team records"
  on public.team_records for update to authenticated
  using (
    ((select public.is_site_moderator()) and kind not in ('contest', 'contest_entry'))
    or (
      owner_id = (select auth.uid())
      and kind = 'activity'
      and status in ('en cours', 'en attente')
    )
    or (owner_id = (select auth.uid()) and kind = 'message')
    or (kind = 'contest' and (select public.is_site_admin()))
  )
  with check (
    (select public.is_site_moderator())
    or (
      owner_id = (select auth.uid())
      and kind = 'activity'
      and status in ('en cours', 'en attente')
    )
    or (owner_id = (select auth.uid()) and kind = 'message')
    or (kind = 'contest' and (select public.is_site_admin()))
  );

drop policy if exists "Moderators can delete team records" on public.team_records;
create policy "Moderators can delete team records"
  on public.team_records for delete to authenticated
  using (
    ((select public.is_site_moderator()) and kind not in ('contest', 'contest_entry'))
    or (kind in ('contest', 'contest_entry') and (select public.is_site_admin()))
    or (
      kind = 'contest_entry'
      and owner_id = (select auth.uid())
      and exists (
        select 1 from public.team_records contest
        where contest.id = (data ->> 'contest_id')::uuid
          and contest.kind = 'contest'
          and contest.status = 'ouvert'
      )
    )
  );

create or replace function public.guard_team_record()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  member_profile public.profiles%rowtype;
  moderator boolean := public.is_site_moderator();
  activity_type text;
  room_name text;
  contest_id uuid;
  winner_entry jsonb;
  winner_entry_id uuid;
begin
  if jsonb_typeof(new.data) <> 'object' then
    raise exception 'Record data must be a JSON object';
  end if;

  select * into member_profile
  from public.profiles
  where id = (select auth.uid());

  if not found or (not moderator and member_profile.role_status <> 'approved') then
    raise exception 'An approved account is required';
  end if;

  if not moderator then
    new.owner_id := member_profile.id;
  end if;

  if new.kind = 'activity' then
    activity_type := new.data ->> 'type';
    if activity_type not in ('live', 'cm', 'video_streamer', 'video_cm') then
      raise exception 'Unknown activity type';
    end if;

    if not moderator then
      if (activity_type in ('live', 'video_streamer')
          and member_profile.role not ilike '%streamer%'
          and member_profile.role not ilike '%gérant%')
        or (activity_type in ('cm', 'video_cm')
          and member_profile.role not ilike '%cm%'
          and member_profile.role not ilike '%gérant%') then
        raise exception 'Your account role cannot submit this activity';
      end if;

      if new.status not in ('en cours', 'en attente') then
        raise exception 'Only moderators can validate or refuse activities';
      end if;
      if new.status = 'en cours' and activity_type <> 'live' then
        raise exception 'Only live activities can be in progress';
      end if;
      if tg_op = 'UPDATE' and old.status = 'en attente' and new.status <> old.status then
        raise exception 'Submitted activities cannot be changed by members';
      end if;

      new.data := jsonb_set(new.data, '{member}', to_jsonb(member_profile.id::text), true);
      new.data := jsonb_set(new.data, '{pseudo}', to_jsonb(member_profile.pseudo), true);
      new.data := jsonb_set(new.data, '{role}', to_jsonb(member_profile.role), true);
      new.data := jsonb_set(new.data, '{points}', '0'::jsonb, true);
    end if;
  elsif new.kind = 'message' then
    if length(trim(coalesce(new.data ->> 'text', ''))) not between 1 and 500
      or new.data ->> 'room' not in ('streamer', 'cm', 'haut', 'mix') then
      raise exception 'Invalid message';
    end if;
    room_name := new.data ->> 'room';
    if not moderator and (
      (room_name = 'streamer' and member_profile.role not ilike '%streamer%')
      or (room_name = 'cm' and member_profile.role not ilike '%cm%')
      or (room_name = 'haut' and member_profile.role not ilike '%référent%')
      or (room_name = 'mix'
        and member_profile.role not ilike '%streamer%'
        and member_profile.role not ilike '%cm%')
    ) then
      raise exception 'Your account role cannot post in this room';
    end if;
    new.data := jsonb_set(new.data, '{member}', to_jsonb(new.owner_id::text), true);
    if not moderator then
      new.data := jsonb_set(new.data, '{pseudo}', to_jsonb(member_profile.pseudo), true);
      new.data := jsonb_set(new.data, '{role}', to_jsonb(member_profile.role), true);
    end if;
    new.data := jsonb_set(new.data, '{discord_avatar}', coalesce(to_jsonb(member_profile.discord_avatar), 'null'::jsonb), true);
  elsif new.kind = 'announcement' then
    if not moderator then
      raise exception 'Only moderators can publish announcements';
    end if;
    if new.data ->> 'target' not in ('tous', 'streamer', 'cm')
      or length(trim(coalesce(new.data ->> 'title', ''))) not between 1 and 80
      or length(trim(coalesce(new.data ->> 'text', ''))) not between 1 and 1500 then
      raise exception 'Invalid announcement';
    end if;
    new.data := jsonb_set(new.data, '{member}', to_jsonb(new.owner_id::text), true);
    new.data := jsonb_set(new.data, '{pseudo}', to_jsonb(member_profile.pseudo), true);
    new.data := jsonb_set(new.data, '{role}', to_jsonb(member_profile.role), true);
    new.data := jsonb_set(new.data, '{discord_avatar}', coalesce(to_jsonb(member_profile.discord_avatar), 'null'::jsonb), true);
  elsif new.kind = 'contest' then
    if not public.is_site_admin() then
      raise exception 'Only administrators can manage contests';
    end if;
    if length(trim(coalesce(new.data ->> 'title', ''))) not between 1 and 100
      or length(trim(coalesce(new.data ->> 'description', ''))) > 1200
      or coalesce(new.data ->> 'prize_image', '') !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$'
      or coalesce(new.data ->> 'winner_count', '') !~ '^[1-3]$'
      or jsonb_typeof(coalesce(new.data -> 'winners', '[]'::jsonb)) <> 'array' then
      raise exception 'Invalid contest details';
    end if;
    if jsonb_array_length(coalesce(new.data -> 'winners', '[]'::jsonb)) >
      (new.data ->> 'winner_count')::integer then
      raise exception 'Too many contest winners';
    end if;
    if new.status not in ('ouvert', 'terminé') then
      raise exception 'Invalid contest status';
    end if;
    if new.status = 'ouvert' and jsonb_array_length(coalesce(new.data -> 'winners', '[]'::jsonb)) > 0 then
      raise exception 'An open contest cannot have winners';
    end if;
    if new.status = 'terminé' then
      for winner_entry in select value from jsonb_array_elements(new.data -> 'winners')
      loop
        winner_entry_id := (winner_entry ->> 'entry_id')::uuid;
        if not exists (
          select 1 from public.team_records entry
          where entry.id = winner_entry_id
            and entry.kind = 'contest_entry'
            and entry.owner_id = (winner_entry ->> 'member_id')::uuid
            and entry.data ->> 'contest_id' = new.id::text
        ) then
          raise exception 'Contest winner must be a participant';
        end if;
      end loop;
    end if;
  elsif new.kind = 'contest_entry' then
    if public.is_site_admin() then
      raise exception 'Administrators cannot enter contests';
    end if;
    if member_profile.role_status <> 'approved' then
      raise exception 'An approved account is required to enter';
    end if;
    contest_id := (new.data ->> 'contest_id')::uuid;
    if not exists (
      select 1 from public.team_records contest
      where contest.id = contest_id
        and contest.kind = 'contest'
        and contest.status = 'ouvert'
    ) then
      raise exception 'This contest is not open';
    end if;
    new.owner_id := member_profile.id;
    new.status := null;
    new.data := jsonb_build_object(
      'contest_id', contest_id,
      'pseudo', member_profile.pseudo,
      'discord_avatar', member_profile.discord_avatar
    );
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists guard_team_record on public.team_records;
create trigger guard_team_record
  before insert or update on public.team_records
  for each row execute function public.guard_team_record();

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'team_records'
  ) then
    alter publication supabase_realtime add table public.team_records;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end;
$$;

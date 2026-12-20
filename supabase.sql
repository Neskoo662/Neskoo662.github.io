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
    'Administrateur streamer cm'
  )),
  role_status text not null default 'pending'
    check (role_status in ('pending', 'approved', 'rejected')),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists profiles_pseudo_lower_unique
  on public.profiles (lower(pseudo));

alter table public.profiles enable row level security;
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
  using (id = (select auth.uid()) or (select public.is_site_admin()));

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

-- Après la première inscription avec ton pseudo, remplace TON_PSEUDO ci-dessous
-- par ton pseudo et exécute cette requête pour obtenir les droits administrateur.
-- update public.profiles
-- set is_admin = true, role_status = 'approved', role = 'Administrateur streamer cm'
-- where lower(pseudo) = lower('TON_PSEUDO');

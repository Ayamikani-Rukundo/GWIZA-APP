alter table public.schools
  add column if not exists pending_user_id uuid references auth.users (id) on delete set null,
  add column if not exists pending_email text;

create unique index if not exists schools_pending_user_id_idx
  on public.schools (pending_user_id) where pending_user_id is not null;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('student', 'school', 'pending_school', 'psychologist', 'admin'));

drop function if exists public.list_public_gwiza_schools();
create function public.list_public_gwiza_schools()
returns table (id uuid, name text, nesa_code text, is_registered boolean, is_pending boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.name, s.nesa_code,
    s.registered_user_id is not null,
    s.pending_user_id is not null
  from public.schools s
  where s.active
  order by s.name;
$$;
revoke all on function public.list_public_gwiza_schools() from public;
grant execute on function public.list_public_gwiza_schools() to anon, authenticated;

create or replace function public.handle_new_gwiza_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  anonymous_circle uuid;
  supplied_role text;
  requested_school_id uuid;
  requested_school_name text;
  alias_name text;
begin
  supplied_role := coalesce(new.raw_user_meta_data ->> 'role', 'student');
  requested_school_id := nullif(new.raw_user_meta_data ->> 'school_id', '')::uuid;

  if supplied_role = 'pending_school' then
    if coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'School registration requests must be submitted through the GWIZA server.';
    end if;
    if requested_school_id is null then
      raise exception 'Choose a participating school to register.';
    end if;
    select name into requested_school_name
    from public.schools
    where id = requested_school_id
      and active
      and registered_user_id is null
      and pending_user_id is null
    for update;
    if not found then
      raise exception 'This school already has an account or a request awaiting review.';
    end if;
    update public.schools
    set pending_user_id = new.id, pending_email = lower(new.email)
    where id = requested_school_id;
  elsif supplied_role = 'school' then
    raise exception 'School accounts must be approved by the GWIZA administrator.';
  elsif supplied_role in ('student', 'psychologist', 'admin') then
    if coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'Student accounts are created by their school; psychologist accounts are created by the GWIZA administrator.';
    end if;
    if supplied_role = 'student' then
      if requested_school_id is null then
        raise exception 'A student account must be linked to a participating school.';
      end if;
      select name into requested_school_name
      from public.schools
      where id = requested_school_id and active and registered_user_id is not null;
      if not found then
        raise exception 'The school account is not active.';
      end if;
    end if;
  else
    raise exception 'This account type is not available.';
  end if;

  insert into public.profiles (id, display_name, role, school, school_id)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 'Community member'),
    supplied_role,
    requested_school_name,
    case when supplied_role = 'pending_school' then null else requested_school_id end
  )
  on conflict (id) do nothing;

  if supplied_role = 'student' then
    select id into anonymous_circle
    from public.conversations where school_id = requested_school_id and kind = 'anonymous';
    if anonymous_circle is not null then
      alias_name := 'Student ' || lpad((floor(random() * 9000) + 1000)::text, 4, '0');
      insert into public.conversation_members (conversation_id, user_id, display_name)
      values (anonymous_circle, new.id, alias_name)
      on conflict (conversation_id, user_id) do nothing;
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.clear_pending_school_registration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.schools
  set pending_user_id = null, pending_email = null
  where pending_user_id = old.id;
  return old;
end;
$$;
drop trigger if exists clear_pending_school_registration on auth.users;
create trigger clear_pending_school_registration
before delete on auth.users
for each row execute function public.clear_pending_school_registration();

create or replace function public.approve_school_registration(target_school_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  requested_user_id uuid;
  requested_school_name text;
  anonymous_circle uuid;
begin
  if auth.uid() is null or not public.is_gwiza_admin() then
    raise exception 'Only the GWIZA administrator can approve school registrations.';
  end if;

  select s.pending_user_id, s.name
  into requested_user_id, requested_school_name
  from public.schools s
  where s.id = target_school_id and s.active and s.registered_user_id is null
  for update;
  if requested_user_id is null then
    raise exception 'There is no school registration request awaiting review.';
  end if;

  update public.profiles
  set role = 'school', school_id = target_school_id, school = requested_school_name
  where id = requested_user_id and role = 'pending_school' and school_id is null;
  if not found then
    raise exception 'The pending school account could not be found.';
  end if;

  update public.schools
  set registered_user_id = requested_user_id, pending_user_id = null, pending_email = null
  where id = target_school_id;

  insert into public.conversations (title, kind, created_by, school_id)
  values ('Anonymous student space', 'anonymous', requested_user_id, target_school_id)
  on conflict (school_id) where kind = 'anonymous' and school_id is not null do nothing;
  select id into anonymous_circle
  from public.conversations where school_id = target_school_id and kind = 'anonymous';
  insert into public.conversation_members (conversation_id, user_id, display_name)
  values (anonymous_circle, requested_user_id, 'School support team')
  on conflict (conversation_id, user_id) do nothing;
end;
$$;
revoke all on function public.approve_school_registration(uuid) from public, anon;
grant execute on function public.approve_school_registration(uuid) to authenticated;

create or replace function public.is_gwiza_pending_school()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'pending_school'
  );
$$;
revoke all on function public.is_gwiza_pending_school() from public, anon;
grant execute on function public.is_gwiza_pending_school() to authenticated;

drop policy if exists "Authenticated users can view community profiles" on public.profiles;
create policy "Authenticated users can view community profiles"
on public.profiles for select to authenticated
using (
  id = (select auth.uid())
  or public.is_gwiza_admin()
  or (not public.is_gwiza_pending_school() and role <> 'pending_school')
);

do $$
begin
  begin
    alter publication supabase_realtime add table public.schools;
  exception when duplicate_object then null;
  end;
end;
$$;

notify pgrst, 'reload schema';

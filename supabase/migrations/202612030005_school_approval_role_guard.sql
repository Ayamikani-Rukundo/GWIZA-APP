create or replace function public.guard_profile_role()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.school_id is distinct from old.school_id
    and not public.is_gwiza_admin()
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'Only a GWIZA administrator can change a school assignment.';
  end if;
  if new.role = 'admin' and old.role is distinct from 'admin'
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'Administrator accounts can only be provisioned by the trusted bootstrap script.';
  end if;
  if new.role = 'psychologist' and old.role is distinct from 'psychologist'
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'Psychologist accounts can only be created by the GWIZA administrator.';
  end if;
  if new.role = 'school' and old.role is distinct from 'school'
    and current_setting('app.allow_school_approval', true) is distinct from 'on'
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'School access is created during registration.';
  end if;
  if new.role is distinct from old.role
    and not public.is_gwiza_admin()
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'Only a GWIZA administrator can change privileged roles.';
  end if;
  return new;
end;
$$;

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

  perform set_config('app.allow_school_approval', 'on', true);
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

notify pgrst, 'reload schema';

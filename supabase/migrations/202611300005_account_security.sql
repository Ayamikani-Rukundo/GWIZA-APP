create or replace function public.gwiza_account_security_ready()
returns boolean
language sql
immutable
set search_path = ''
as $$
  select true;
$$;

revoke all on function public.gwiza_account_security_ready() from public, anon, authenticated;
grant execute on function public.gwiza_account_security_ready() to service_role;

create or replace function public.handle_new_gwiza_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  anonymous_circle uuid;
  supplied_role text;
  alias_name text;
  invitation_code text;
  invitation public.psychologist_invites%rowtype;
begin
  supplied_role := coalesce(new.raw_user_meta_data ->> 'role', 'student');

  if supplied_role = 'psychologist' then
    if coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'Psychologist accounts must be created through verified registration.';
    end if;

    invitation_code := upper(trim(coalesce(new.raw_user_meta_data ->> 'psychologist_invite_code', '')));
    if invitation_code = '' then
      raise exception 'A valid psychologist invitation is required.';
    end if;

    select * into invitation
    from public.psychologist_invites
    where upper(code) = invitation_code and used_at is null
    for update;
    if not found then
      raise exception 'This invitation is invalid or has already been used.';
    end if;
    if invitation.recipient_email is not null
      and lower(invitation.recipient_email) <> lower(coalesce(new.email, ''))
    then
      raise exception 'This invitation was issued to a different email address.';
    end if;

    update public.psychologist_invites
    set used_by = new.id, used_at = now()
    where id = invitation.id;
  elsif supplied_role not in ('student', 'teacher', 'parent', 'other') then
    supplied_role := 'student';
  end if;

  if supplied_role in ('student', 'teacher')
    and nullif(trim(new.raw_user_meta_data ->> 'school'), '') is null
  then
    raise exception 'Students and teachers must choose their school when creating an account.';
  end if;

  insert into public.profiles (id, display_name, role, school)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 'Community member'),
    supplied_role,
    nullif(trim(new.raw_user_meta_data ->> 'school'), '')
  )
  on conflict (id) do nothing;

  select id into anonymous_circle
  from public.conversations
  where kind = 'anonymous'
  order by created_at
  limit 1;

  if anonymous_circle is not null then
    alias_name := 'Quiet friend ' || lpad((floor(random() * 9000) + 1000)::text, 4, '0');
    insert into public.conversation_members (conversation_id, user_id, display_name)
    values (anonymous_circle, new.id, alias_name)
    on conflict (conversation_id, user_id) do nothing;
  end if;

  if supplied_role = 'psychologist' then
    update auth.users
    set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) - 'psychologist_invite_code'
    where id = new.id;
  end if;

  return new;
end;
$$;

drop function if exists public.redeem_psychologist_invite(text);

create or replace function public.admin_can_delete_gwiza_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null or not public.is_gwiza_admin() then
    raise exception 'Only a GWIZA administrator can delete accounts.';
  end if;
  if target_user_id is null then
    raise exception 'Choose an account to delete.';
  end if;
  if target_user_id = current_user_id then
    raise exception 'Administrators cannot delete their active account.';
  end if;
  if not exists (select 1 from auth.users where id = target_user_id) then
    raise exception 'This account no longer exists.';
  end if;
  if exists (select 1 from public.profiles where id = target_user_id and role = 'admin') then
    raise exception 'Administrator accounts cannot be deleted from this screen.';
  end if;
end;
$$;

create or replace function public.purge_gwiza_user_data_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.messages where sender_id = old.id;
  delete from public.diary_entries where user_id = old.id;
  delete from public.mood_checkins where user_id = old.id;
  delete from public.conversation_members where user_id = old.id;
  delete from public.psychologist_invites
  where created_by = old.id or used_by = old.id;
  delete from public.gwiza_message_owners where user_id = old.id;
  delete from public.message_reactions where user_id = old.id;
  delete from public.message_receipts where user_id = old.id;
  return old;
end;
$$;

drop trigger if exists on_auth_user_deleted_gwiza_cleanup on auth.users;
create trigger on_auth_user_deleted_gwiza_cleanup
before delete on auth.users
for each row execute function public.purge_gwiza_user_data_before_delete();

revoke all on function public.admin_can_delete_gwiza_user(uuid) from public, anon;
grant execute on function public.admin_can_delete_gwiza_user(uuid) to authenticated;
revoke all on function public.purge_gwiza_user_data_before_delete() from public, anon, authenticated, service_role;

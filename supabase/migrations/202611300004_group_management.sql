create or replace function public.is_gwiza_anonymous_circle(conversation_uuid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from public.conversations
    where id = conversation_uuid and kind = 'anonymous'
  );
$$;

revoke all on function public.is_gwiza_anonymous_circle(uuid) from public;
grant execute on function public.is_gwiza_anonymous_circle(uuid) to authenticated;

drop policy if exists "Creators can add group members" on public.conversation_members;
create policy "Creators can add group members"
on public.conversation_members for insert to authenticated
with check (
  (user_id = (select auth.uid()) and public.is_gwiza_anonymous_circle(conversation_id))
  or public.is_gwiza_group_creator(conversation_id)
  or public.can_manage_gwiza_circle(conversation_id)
);

insert into public.conversation_members (conversation_id, user_id)
select c.id, c.created_by
from public.conversations c
where c.kind = 'group'
  and c.created_by is not null
on conflict (conversation_id, user_id) do nothing;

create or replace function public.create_gwiza_group(group_title text, invited_user_ids uuid[] default '{}'::uuid[])
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  cleaned_title text := trim(group_title);
  new_conversation_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in before creating a group.';
  end if;
  if cleaned_title is null or length(cleaned_title) not between 1 and 70 then
    raise exception 'Choose a group name between 1 and 70 characters.';
  end if;
  if cardinality(coalesce(invited_user_ids, '{}'::uuid[])) > 200 then
    raise exception 'A group can include up to 200 invited members.';
  end if;
  if exists (
    select 1
    from unnest(coalesce(invited_user_ids, '{}'::uuid[])) as requested(user_id)
    left join public.profiles p on p.id = requested.user_id
    where requested.user_id is null or p.id is null
  ) then
    raise exception 'One or more selected community members could not be found.';
  end if;

  insert into public.conversations (title, kind, created_by)
  values (cleaned_title, 'group', current_user_id)
  returning id into new_conversation_id;

  insert into public.conversation_members (conversation_id, user_id)
  select new_conversation_id, selected.user_id
  from (
    select current_user_id as user_id
    union
    select requested.user_id
    from unnest(coalesce(invited_user_ids, '{}'::uuid[])) as requested(user_id)
  ) as selected
  on conflict (conversation_id, user_id) do nothing;

  return new_conversation_id;
end;
$$;

revoke all on function public.create_gwiza_group(text, uuid[]) from public, anon;
grant execute on function public.create_gwiza_group(text, uuid[]) to authenticated;

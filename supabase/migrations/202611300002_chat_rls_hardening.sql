do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.messages'::regclass
      and conname = 'messages_sender_profile_fkey'
  ) then
    alter table public.messages
      add constraint messages_sender_profile_fkey
      foreign key (sender_id) references public.profiles (id) on delete set null;
  end if;
end;
$$;

drop policy if exists "Creators can add group members" on public.conversation_members;
create policy "Creators can add group members"
on public.conversation_members for insert to authenticated
with check (
  (user_id = (select auth.uid()) and exists (
    select 1 from public.conversations c
    where c.id = conversation_members.conversation_id and c.kind = 'anonymous'
  ))
  or public.is_gwiza_group_creator(conversation_id)
  or public.can_manage_gwiza_circle(conversation_id)
);

drop policy if exists "Conversation members can read messages" on public.messages;
create policy "Conversation members can read messages"
on public.messages for select to authenticated
using (
  exists (
    select 1 from public.conversation_members m
    where m.conversation_id = messages.conversation_id and m.user_id = (select auth.uid())
  )
  or public.can_manage_gwiza_circle(conversation_id)
);

drop policy if exists "Conversation members can send messages" on public.messages;
create policy "Conversation members can send messages"
on public.messages for insert to authenticated
with check (
  (sender_id = (select auth.uid()) or exists (
    select 1 from public.conversations c
    where c.id = messages.conversation_id and c.kind = 'anonymous'
  ))
  and exists (
    select 1 from public.conversation_members m
    where m.conversation_id = messages.conversation_id and m.user_id = (select auth.uid())
  )
);

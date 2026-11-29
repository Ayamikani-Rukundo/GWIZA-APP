alter table public.messages
  add column if not exists edited_at timestamptz,
  add column if not exists is_forwarded boolean not null default false,
  add column if not exists reply_to_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.messages'::regclass
      and conname = 'messages_reply_to_fkey'
  ) then
    alter table public.messages
      add constraint messages_reply_to_fkey
      foreign key (reply_to_id) references public.messages (id) on delete set null;
  end if;
end;
$$;

create table if not exists public.gwiza_message_owners (
  message_id uuid primary key references public.messages (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade
);

create table if not exists public.message_reactions (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  emoji text not null check (length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.message_receipts (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  delivered_at timestamptz not null default now(),
  read_at timestamptz,
  primary key (message_id, user_id)
);

create index if not exists message_reactions_message_idx
  on public.message_reactions (message_id);
create index if not exists message_receipts_message_idx
  on public.message_receipts (message_id);

grant usage on schema public to authenticated, service_role;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.conversations to authenticated;
grant select, insert, delete on public.conversation_members to authenticated;
grant select, insert, delete on public.messages to authenticated;
grant select, insert, update, delete on public.diary_entries to authenticated;
grant select, insert, update, delete on public.mood_checkins to authenticated;
grant select, insert, update, delete on public.psychologist_invites to authenticated;
grant all on public.profiles, public.conversations, public.conversation_members,
  public.messages, public.diary_entries, public.mood_checkins, public.psychologist_invites
  to service_role;

alter table public.gwiza_message_owners enable row level security;
alter table public.message_reactions enable row level security;
alter table public.message_receipts enable row level security;

revoke all on table public.gwiza_message_owners from public, anon, authenticated;
revoke all on table public.message_reactions from public, anon, authenticated;
revoke all on table public.message_receipts from public, anon, authenticated;

create or replace function public.prepare_gwiza_message_reply()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.reply_to_id is not null and not exists (
    select 1 from public.messages m
    where m.id = new.reply_to_id
      and m.conversation_id = new.conversation_id
  ) then
    raise exception 'Replies must refer to a message in this conversation.';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_reply_same_conversation on public.messages;
drop trigger if exists messages_reply_same_conversation_on_update on public.messages;
create trigger messages_reply_same_conversation
before insert on public.messages
for each row execute function public.prepare_gwiza_message_reply();
create trigger messages_reply_same_conversation_on_update
before update of reply_to_id on public.messages
for each row execute function public.prepare_gwiza_message_reply();

create or replace function public.record_gwiza_message_delivery()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  message_owner uuid;
begin
  message_owner := coalesce(new.sender_id, auth.uid());
  if message_owner is null then
    raise exception 'Messages must have an authenticated author.';
  end if;

  insert into public.gwiza_message_owners (message_id, user_id)
  values (new.id, message_owner)
  on conflict (message_id) do nothing;

  insert into public.message_receipts (message_id, user_id)
  select new.id, member.user_id
  from public.conversation_members member
  where member.conversation_id = new.conversation_id
    and member.user_id <> message_owner
  on conflict (message_id, user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists messages_record_gwiza_delivery on public.messages;
create trigger messages_record_gwiza_delivery
after insert on public.messages
for each row execute function public.record_gwiza_message_delivery();

create or replace function public.edit_gwiza_message(target_message_id uuid, replacement_body text)
returns timestamptz
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  updated_at_value timestamptz;
begin
  if current_user_id is null then
    raise exception 'Sign in before editing a message.';
  end if;
  if length(trim(replacement_body)) not between 1 and 4000 then
    raise exception 'Messages must contain between 1 and 4,000 characters.';
  end if;
  update public.messages message
  set body = trim(replacement_body), edited_at = now()
  where message.id = target_message_id
    and message.created_at >= now() - interval '15 minutes'
    and (
      message.sender_id = current_user_id
      or exists (
        select 1 from public.gwiza_message_owners owner
        where owner.message_id = message.id and owner.user_id = current_user_id
      )
    )
    and exists (
      select 1 from public.conversation_members member
      where member.conversation_id = message.conversation_id and member.user_id = current_user_id
    )
  returning message.edited_at into updated_at_value;
  if updated_at_value is null then
    raise exception 'This message cannot be edited. Messages can only be edited by their author for 15 minutes.';
  end if;
  return updated_at_value;
end;
$$;

create or replace function public.delete_gwiza_message(target_message_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  removed_count integer;
begin
  if current_user_id is null then
    raise exception 'Sign in before deleting a message.';
  end if;
  delete from public.messages message
  where message.id = target_message_id
    and message.created_at >= now() - interval '15 minutes'
    and (
      message.sender_id = current_user_id
      or exists (
        select 1 from public.gwiza_message_owners owner
        where owner.message_id = message.id and owner.user_id = current_user_id
      )
      or public.can_manage_gwiza_circle(message.conversation_id)
    )
    and (
      exists (
        select 1 from public.conversation_members member
        where member.conversation_id = message.conversation_id and member.user_id = current_user_id
      )
      or public.can_manage_gwiza_circle(message.conversation_id)
    );
  get diagnostics removed_count = row_count;
  if removed_count = 0 then
    raise exception 'This message cannot be deleted. Authors and administrators can delete messages for 15 minutes.';
  end if;
end;
$$;

create or replace function public.toggle_gwiza_message_reaction(target_message_id uuid, selected_emoji text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  target_conversation_id uuid;
  current_emoji text;
  supported_emojis constant text[] := array[
    '👍', '❤️', '😂', '😮', '😢', '🙏', '✨', '🎉', '💚', '🤗', '😔', '👏'
  ];
begin
  if current_user_id is null then
    raise exception 'Sign in before reacting to a message.';
  end if;
  if not (selected_emoji = any(supported_emojis)) then
    raise exception 'Choose a supported reaction.';
  end if;
  select message.conversation_id into target_conversation_id
  from public.messages message
  where message.id = target_message_id;
  if target_conversation_id is null or not exists (
    select 1 from public.conversation_members member
    where member.conversation_id = target_conversation_id and member.user_id = current_user_id
  ) then
    raise exception 'This message is not available in your conversations.';
  end if;

  select reaction.emoji into current_emoji
  from public.message_reactions reaction
  where reaction.message_id = target_message_id and reaction.user_id = current_user_id;
  if current_emoji = selected_emoji then
    delete from public.message_reactions
    where message_id = target_message_id and user_id = current_user_id;
  else
    insert into public.message_reactions (message_id, user_id, emoji)
    values (target_message_id, current_user_id, selected_emoji)
    on conflict (message_id, user_id)
    do update set emoji = excluded.emoji, created_at = now();
  end if;
end;
$$;

create or replace function public.get_gwiza_reaction_summary(target_conversation_id uuid)
returns table (message_id uuid, emoji text, reaction_count bigint, reacted_by_me boolean)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null or not exists (
    select 1 from public.conversation_members member
    where member.conversation_id = target_conversation_id and member.user_id = current_user_id
  ) then
    raise exception 'Join the conversation before viewing reactions.';
  end if;
  return query
    select reaction.message_id, reaction.emoji, count(*)::bigint,
      bool_or(reaction.user_id = current_user_id)
    from public.message_reactions reaction
    join public.messages message on message.id = reaction.message_id
    where message.conversation_id = target_conversation_id
    group by reaction.message_id, reaction.emoji
    order by reaction.message_id, reaction.emoji;
end;
$$;

create or replace function public.mark_gwiza_conversation_read(target_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null or not exists (
    select 1 from public.conversation_members member
    where member.conversation_id = target_conversation_id and member.user_id = current_user_id
  ) then
    raise exception 'Join the conversation before marking messages as read.';
  end if;
  insert into public.message_receipts as current_receipt (message_id, user_id, delivered_at, read_at)
  select message.id, current_user_id, now(), now()
  from public.messages message
  where message.conversation_id = target_conversation_id
    and message.sender_id is distinct from current_user_id
    and not exists (
      select 1 from public.gwiza_message_owners owner
      where owner.message_id = message.id and owner.user_id = current_user_id
    )
  on conflict (message_id, user_id)
  do update set delivered_at = coalesce(current_receipt.delivered_at, excluded.delivered_at),
    read_at = coalesce(current_receipt.read_at, excluded.read_at);
end;
$$;

create or replace function public.get_gwiza_delivery_summary(target_conversation_id uuid)
returns table (message_id uuid, recipient_count bigint, read_count bigint)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null or not exists (
    select 1 from public.conversation_members member
    where member.conversation_id = target_conversation_id and member.user_id = current_user_id
  ) then
    raise exception 'Join the conversation before viewing delivery status.';
  end if;
  return query
    select message.id, count(receipt.user_id)::bigint,
      (count(receipt.user_id) filter (where receipt.read_at is not null))::bigint
    from public.messages message
    left join public.message_receipts receipt on receipt.message_id = message.id
    where message.conversation_id = target_conversation_id
      and (
        message.sender_id = current_user_id
        or exists (
          select 1 from public.gwiza_message_owners owner
          where owner.message_id = message.id and owner.user_id = current_user_id
        )
      )
    group by message.id;
end;
$$;

create or replace function public.get_gwiza_my_message_ids(target_conversation_id uuid)
returns table (message_id uuid)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null or not exists (
    select 1 from public.conversation_members member
    where member.conversation_id = target_conversation_id and member.user_id = current_user_id
  ) then
    raise exception 'Join the conversation before viewing your message history.';
  end if;
  return query
    select message.id
    from public.messages message
    where message.conversation_id = target_conversation_id
      and (
        message.sender_id = current_user_id
        or exists (
          select 1 from public.gwiza_message_owners owner
          where owner.message_id = message.id and owner.user_id = current_user_id
        )
      );
end;
$$;

create or replace function public.forward_gwiza_message(source_message_id uuid, destination_conversation_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  source_body text;
  source_conversation_id uuid;
  new_message_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in before forwarding a message.';
  end if;
  select message.body, message.conversation_id
  into source_body, source_conversation_id
  from public.messages message
  where message.id = source_message_id;
  if source_body is null or not exists (
    select 1 from public.conversation_members member
    where member.conversation_id = source_conversation_id and member.user_id = current_user_id
  ) then
    raise exception 'This message is not available to forward.';
  end if;
  if not exists (
    select 1 from public.conversation_members member
    where member.conversation_id = destination_conversation_id and member.user_id = current_user_id
  ) then
    raise exception 'Join the destination conversation before forwarding a message.';
  end if;
  insert into public.messages (conversation_id, sender_id, body, is_forwarded)
  values (destination_conversation_id, current_user_id, source_body, true)
  returning id into new_message_id;
  return new_message_id;
end;
$$;

create or replace function public.provision_gwiza_admin(target_user_id uuid, admin_display_name text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Administrator accounts can only be provisioned by the trusted bootstrap script.';
  end if;
  if target_user_id is null or length(trim(admin_display_name)) not between 1 and 70 then
    raise exception 'A valid account and administrator display name are required.';
  end if;
  update public.profiles
  set display_name = trim(admin_display_name), role = 'admin', school = null
  where id = target_user_id;
  if not found then
    raise exception 'The administrator account has no profile to promote.';
  end if;
end;
$$;

revoke all on function public.prepare_gwiza_message_reply() from public, anon, authenticated;
revoke all on function public.record_gwiza_message_delivery() from public, anon, authenticated;
revoke all on function public.edit_gwiza_message(uuid, text) from public, anon, authenticated;
revoke all on function public.delete_gwiza_message(uuid) from public, anon, authenticated;
revoke all on function public.toggle_gwiza_message_reaction(uuid, text) from public, anon, authenticated;
revoke all on function public.get_gwiza_reaction_summary(uuid) from public, anon, authenticated;
revoke all on function public.mark_gwiza_conversation_read(uuid) from public, anon, authenticated;
revoke all on function public.get_gwiza_delivery_summary(uuid) from public, anon, authenticated;
revoke all on function public.get_gwiza_my_message_ids(uuid) from public, anon, authenticated;
revoke all on function public.forward_gwiza_message(uuid, uuid) from public, anon, authenticated;
revoke all on function public.provision_gwiza_admin(uuid, text) from public, anon, authenticated, service_role;

grant execute on function public.edit_gwiza_message(uuid, text) to authenticated;
grant execute on function public.delete_gwiza_message(uuid) to authenticated;
grant execute on function public.toggle_gwiza_message_reaction(uuid, text) to authenticated;
grant execute on function public.get_gwiza_reaction_summary(uuid) to authenticated;
grant execute on function public.mark_gwiza_conversation_read(uuid) to authenticated;
grant execute on function public.get_gwiza_delivery_summary(uuid) to authenticated;
grant execute on function public.get_gwiza_my_message_ids(uuid) to authenticated;
grant execute on function public.forward_gwiza_message(uuid, uuid) to authenticated;
grant execute on function public.provision_gwiza_admin(uuid, text) to service_role;

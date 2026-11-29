create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Community member' check (length(display_name) between 1 and 70),
  role text not null default 'student'
    check (role in ('student', 'teacher', 'parent', 'other', 'psychologist', 'admin')),
  school text check (school is null or length(school) <= 100),
  avatar_url text check (avatar_url is null or length(avatar_url) <= 2048),
  created_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  title text,
  kind text not null check (kind in ('direct', 'group', 'anonymous')),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid references auth.users (id) on delete set null,
  sender_alias text,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  constraint messages_sender_profile_fkey
    foreign key (sender_id) references public.profiles (id) on delete set null
);

create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at);
create index if not exists conversation_members_user_idx
  on public.conversation_members (user_id, conversation_id);

create table if not exists public.diary_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null default 'A little reflection' check (length(title) <= 80),
  content text not null check (length(content) between 1 and 10000),
  mood text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists diary_entries_user_created_idx
  on public.diary_entries (user_id, created_at desc);

create table if not exists public.mood_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  score smallint not null check (score between 1 and 5),
  tags text[] not null default '{}' check (cardinality(tags) <= 8),
  note text check (note is null or length(note) <= 1000),
  created_at timestamptz not null default now()
);
create index if not exists mood_checkins_created_idx
  on public.mood_checkins (created_at desc);
create index if not exists mood_checkins_user_created_idx
  on public.mood_checkins (user_id, created_at desc);

create table if not exists public.psychologist_invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  label text not null default 'Psychologist' check (length(label) between 1 and 70),
  recipient_email text check (recipient_email is null or length(recipient_email) <= 320),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz
);

create or replace function public.is_gwiza_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

create or replace function public.guard_profile_role()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if new.role = 'admin' and old.role is distinct from 'admin'
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'Administrator accounts can only be provisioned by the trusted bootstrap script.';
  end if;
  if new.role = 'psychologist' and old.role is distinct from 'psychologist'
    and current_setting('app.allow_role_change', true) is distinct from 'on'
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'Use a valid psychologist invitation to enable professional access.';
  end if;
  if new.role is distinct from old.role
    and not public.is_gwiza_admin()
    and current_setting('app.allow_role_change', true) is distinct from 'on'
    and coalesce(auth.role(), '') <> 'service_role'
  then
    raise exception 'Only a GWIZA administrator can change privileged roles.';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_role on public.profiles;
create trigger profiles_guard_role
before update of role on public.profiles
for each row execute function public.guard_profile_role();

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
begin
  supplied_role := coalesce(new.raw_user_meta_data ->> 'role', 'student');
  if supplied_role not in ('student', 'teacher', 'parent', 'other') then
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
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_gwiza on auth.users;
create trigger on_auth_user_created_gwiza
after insert on auth.users
for each row execute function public.handle_new_gwiza_user();

insert into public.conversations (title, kind)
select 'The anonymous circle', 'anonymous'
where not exists (select 1 from public.conversations where kind = 'anonymous');

insert into public.conversation_members (conversation_id, user_id, display_name)
select c.id, p.id, 'Quiet friend ' || lpad((floor(random() * 9000) + 1000)::text, 4, '0')
from public.conversations c
cross join public.profiles p
where c.kind = 'anonymous'
on conflict (conversation_id, user_id) do nothing;

create or replace function public.prepare_gwiza_message()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  conversation_kind text;
  anonymous_name text;
begin
  select kind into conversation_kind
  from public.conversations where id = new.conversation_id;

  if conversation_kind = 'anonymous' then
    select display_name into anonymous_name
    from public.conversation_members
    where conversation_id = new.conversation_id and user_id = auth.uid();
    if anonymous_name is null then
      raise exception 'Join the anonymous circle before sending a message.';
    end if;
    new.sender_alias := anonymous_name;
    new.sender_id := null;
  elsif new.sender_id is distinct from auth.uid() then
    raise exception 'Messages must be sent from your own account.';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_prepare_sender on public.messages;
create trigger messages_prepare_sender
before insert on public.messages
for each row execute function public.prepare_gwiza_message();

create or replace function public.open_direct_conversation(other_user uuid)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  current_user_name text;
  other_user_name text;
  found_conversation uuid;
begin
  if current_user_id is null or other_user is null or other_user = current_user_id then
    raise exception 'Choose another community member to start a conversation.';
  end if;
  if not exists (select 1 from public.profiles where id = other_user) then
    raise exception 'This community member could not be found.';
  end if;
  select display_name into current_user_name from public.profiles where id = current_user_id;
  select display_name into other_user_name from public.profiles where id = other_user;
  select c.id into found_conversation
  from public.conversations c
  where c.kind = 'direct'
    and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.user_id = current_user_id)
    and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.user_id = other_user)
    and (select count(*) from public.conversation_members m where m.conversation_id = c.id) = 2
  limit 1;

  if found_conversation is null then
    insert into public.conversations (kind, created_by)
    values ('direct', current_user_id)
    returning id into found_conversation;
    insert into public.conversation_members (conversation_id, user_id, display_name)
    values (found_conversation, current_user_id, other_user_name), (found_conversation, other_user, current_user_name)
    on conflict do nothing;
  else
    update public.conversation_members
    set display_name = other_user_name
    where conversation_id = found_conversation and user_id = current_user_id;
    update public.conversation_members
    set display_name = current_user_name
    where conversation_id = found_conversation and user_id = other_user;
  end if;
  return found_conversation;
end;
$$;

create or replace function public.is_gwiza_group_creator(conversation_uuid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1 from public.conversations
    where id = conversation_uuid and created_by = (select auth.uid()) and kind = 'group'
  );
$$;

create or replace function public.can_manage_gwiza_circle(conversation_uuid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select public.is_gwiza_admin() and exists (
    select 1 from public.conversations
    where id = conversation_uuid and kind in ('group', 'anonymous')
  );
$$;

create or replace function public.redeem_psychologist_invite(invite_code text)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  current_email text := lower(auth.jwt() ->> 'email');
  invitation public.psychologist_invites%rowtype;
begin
  if current_user_id is null then
    raise exception 'Sign in before redeeming a psychologist invitation.';
  end if;
  select * into invitation
  from public.psychologist_invites
  where code = trim(invite_code) and used_at is null
  for update;
  if not found then
    raise exception 'This invitation is invalid, expired, or has already been used.';
  end if;
  if invitation.recipient_email is not null
    and lower(invitation.recipient_email) <> coalesce(current_email, '')
  then
    raise exception 'This invitation was issued to a different email address.';
  end if;

  perform set_config('app.allow_role_change', 'on', true);
  update public.profiles set role = 'psychologist' where id = current_user_id;
  update public.psychologist_invites
  set used_by = current_user_id, used_at = now()
  where id = invitation.id;
end;
$$;

create or replace function public.admin_school_mood_summary(days_back integer default 30)
returns table (
  school text,
  checkin_count bigint,
  average_score numeric,
  score_1 bigint,
  score_2 bigint,
  score_3 bigint,
  score_4 bigint,
  score_5 bigint
)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
begin
  if not public.is_gwiza_admin() then
    raise exception 'Only a GWIZA administrator can view school summaries.';
  end if;
  if days_back not between 1 and 90 then
    raise exception 'Choose a report period between 1 and 90 days.';
  end if;
  return query
    with eligible_schools as (
      select p.school
      from public.mood_checkins m
      join public.profiles p on p.id = m.user_id
      where p.role = 'student'
        and p.school is not null
        and m.created_at >= now() - make_interval(days => days_back)
      group by p.school
      having count(distinct m.user_id) >= 5
    ),
    school_summary as (
      select
        p.school,
        count(*)::bigint as checkin_count,
        round(avg(m.score)::numeric, 2) as average_score,
        count(*) filter (where m.score = 1)::bigint as score_1,
        count(*) filter (where m.score = 2)::bigint as score_2,
        count(*) filter (where m.score = 3)::bigint as score_3,
        count(*) filter (where m.score = 4)::bigint as score_4,
        count(*) filter (where m.score = 5)::bigint as score_5
      from public.mood_checkins m
      join public.profiles p on p.id = m.user_id
      join eligible_schools e on e.school = p.school
      where p.role = 'student'
        and m.created_at >= now() - make_interval(days => days_back)
      group by p.school
    )
    select
      s.school,
      case when least(s.score_1, s.score_2, s.score_3, s.score_4, s.score_5) < 5 then null else s.checkin_count end,
      case when least(s.score_1, s.score_2, s.score_3, s.score_4, s.score_5) < 5 then null else s.average_score end,
      case when s.score_1 >= 5 then s.score_1 else null end,
      case when s.score_2 >= 5 then s.score_2 else null end,
      case when s.score_3 >= 5 then s.score_3 else null end,
      case when s.score_4 >= 5 then s.score_4 else null end,
      case when s.score_5 >= 5 then s.score_5 else null end
    from school_summary s;
end;
$$;

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.diary_entries enable row level security;
alter table public.mood_checkins enable row level security;
alter table public.psychologist_invites enable row level security;

drop policy if exists "Authenticated users can view community profiles" on public.profiles;
create policy "Authenticated users can view community profiles"
on public.profiles for select to authenticated using (true);
drop policy if exists "Users can update their own basic profile" on public.profiles;
create policy "Users can update their own basic profile"
on public.profiles for update to authenticated using (id = (select auth.uid()) or public.is_gwiza_admin())
with check (id = (select auth.uid()) or public.is_gwiza_admin());

drop policy if exists "Members can view their conversations" on public.conversations;
create policy "Members can view their conversations"
on public.conversations for select to authenticated
using (
  exists (select 1 from public.conversation_members m where m.conversation_id = id and m.user_id = (select auth.uid()))
  or (public.is_gwiza_admin() and kind in ('group', 'anonymous'))
);
drop policy if exists "Members can create regular groups" on public.conversations;
create policy "Members can create regular groups"
on public.conversations for insert to authenticated
with check (kind = 'group' and created_by = (select auth.uid()));
drop policy if exists "Group creators and admins can update conversations" on public.conversations;
create policy "Group creators and admins can update conversations"
on public.conversations for update to authenticated
using (created_by = (select auth.uid()) or public.can_manage_gwiza_circle(id))
with check (created_by = (select auth.uid()) or public.can_manage_gwiza_circle(id));
drop policy if exists "Group creators and admins can delete conversations" on public.conversations;
create policy "Group creators and admins can delete conversations"
on public.conversations for delete to authenticated
using (created_by = (select auth.uid()) or public.can_manage_gwiza_circle(id));

drop policy if exists "Members can view their membership" on public.conversation_members;
create policy "Members can view their membership"
on public.conversation_members for select to authenticated
using (user_id = (select auth.uid()) or public.can_manage_gwiza_circle(conversation_id));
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
drop policy if exists "Creators and admins can remove group members" on public.conversation_members;
create policy "Creators and admins can remove group members"
on public.conversation_members for delete to authenticated
using (
  user_id = (select auth.uid())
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
drop policy if exists "Authors and admins can remove messages" on public.messages;
create policy "Authors and admins can remove messages"
on public.messages for delete to authenticated
using (sender_id = (select auth.uid()) or public.can_manage_gwiza_circle(conversation_id));

drop policy if exists "Users can manage their own journal" on public.diary_entries;
create policy "Users can manage their own journal"
on public.diary_entries for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "Users can manage their own check-ins" on public.mood_checkins;
create policy "Users can manage their own check-ins"
on public.mood_checkins for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "Admins can manage psychologist invitations" on public.psychologist_invites;
create policy "Admins can manage psychologist invitations"
on public.psychologist_invites for all to authenticated
using (public.is_gwiza_admin())
with check (public.is_gwiza_admin());

revoke all on function public.is_gwiza_admin() from public;
grant execute on function public.is_gwiza_admin() to authenticated;
revoke all on function public.open_direct_conversation(uuid) from public;
grant execute on function public.open_direct_conversation(uuid) to authenticated;
revoke all on function public.is_gwiza_group_creator(uuid) from public;
grant execute on function public.is_gwiza_group_creator(uuid) to authenticated;
revoke all on function public.can_manage_gwiza_circle(uuid) from public;
grant execute on function public.can_manage_gwiza_circle(uuid) to authenticated;
revoke all on function public.redeem_psychologist_invite(text) from public;
grant execute on function public.redeem_psychologist_invite(text) to authenticated;
revoke all on function public.admin_school_mood_summary(integer) from public;
grant execute on function public.admin_school_mood_summary(integer) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "Anyone can view profile photos" on storage.objects;
create policy "Anyone can view profile photos"
on storage.objects for select to public using (bucket_id = 'avatars');
drop policy if exists "Users can upload their own profile photos" on storage.objects;
create policy "Users can upload their own profile photos"
on storage.objects for insert to authenticated
with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Users can update their own profile photos" on storage.objects;
create policy "Users can update their own profile photos"
on storage.objects for update to authenticated
using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "Users can delete their own profile photos" on storage.objects;
create policy "Users can delete their own profile photos"
on storage.objects for delete to authenticated
using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

do $$
begin
  alter publication supabase_realtime add table public.messages;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

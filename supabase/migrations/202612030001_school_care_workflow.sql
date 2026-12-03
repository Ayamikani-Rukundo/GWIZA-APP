create table if not exists public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(name) between 2 and 160),
  nesa_code text unique check (nesa_code is null or length(nesa_code) <= 20),
  registered_user_id uuid unique references auth.users (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

update public.schools
set name = 'GGAST (Gashora Girls Academy of Science and Technology)'
where name = 'Gashora Girls Academy of Science and Technology'
  and not exists (select 1 from public.schools where name = 'GGAST (Gashora Girls Academy of Science and Technology)');
update public.schools
set name = 'Ecole des Sciences des Musanze'
where name = 'Ecole des Sciences de Musanze'
  and not exists (select 1 from public.schools where name = 'Ecole des Sciences des Musanze');

insert into public.schools (name, nesa_code) values
  ('College Sainte Marie Kibuye', '310101'),
  ('ES Kirinda', '310604'),
  ('Wisdom High School', '392605'),
  ('Rwanda Coding Academy', '340722'),
  ('Trinity International Academy', null),
  ('Path To Success International School', null),
  ('GGAST (Gashora Girls Academy of Science and Technology)', null),
  ('College Saint Marie Reine Kabgayi', null),
  ('Groupe Scolaire Notre Dame Du Bon Conseil Byumba', null),
  ('Liquidnet Family High School / ASYV', null),
  ('Ecole des Sciences des Musanze', null),
  ('Nu-Vision High School', null)
on conflict (name) do update set nesa_code = excluded.nesa_code;

alter table public.profiles add column if not exists school_id uuid references public.schools (id) on delete set null;
create index if not exists profiles_school_role_idx on public.profiles (school_id, role);

alter table public.profiles drop constraint if exists profiles_role_check;
select set_config('app.allow_role_change', 'on', true);
update public.profiles
set role = 'student'
where role in ('teacher', 'parent', 'other');
alter table public.profiles add constraint profiles_role_check
  check (role in ('student', 'school', 'psychologist', 'admin'));
update public.profiles p
set school_id = s.id
from public.schools s
where p.role = 'student' and p.school_id is null and lower(trim(p.school)) = lower(s.name);

alter table public.conversations add column if not exists school_id uuid references public.schools (id) on delete cascade;
create unique index if not exists conversations_school_anonymous_idx
  on public.conversations (school_id) where kind = 'anonymous' and school_id is not null;

create table if not exists public.psychologist_availability (
  id uuid primary key default gen_random_uuid(),
  psychologist_id uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_open boolean not null default true,
  created_at timestamptz not null default now(),
  constraint psychologist_availability_duration check (
    ends_at > starts_at and ends_at - starts_at <= interval '4 hours'
  )
);
create index if not exists psychologist_availability_open_idx
  on public.psychologist_availability (starts_at) where is_open;
create index if not exists psychologist_availability_owner_idx
  on public.psychologist_availability (psychologist_id, starts_at);

create table if not exists public.care_appointments (
  id uuid primary key default gen_random_uuid(),
  slot_id uuid not null references public.psychologist_availability (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  psychologist_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'requested'
    check (status in ('requested', 'confirmed', 'declined', 'cancelled', 'completed')),
  student_message text check (student_message is null or length(student_message) <= 1000),
  meeting_url text check (meeting_url is null or length(meeting_url) <= 2048),
  conversation_id uuid references public.conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists care_appointments_active_slot_idx
  on public.care_appointments (slot_id) where status in ('requested', 'confirmed');
create index if not exists care_appointments_student_idx
  on public.care_appointments (student_id, created_at desc);
create index if not exists care_appointments_psychologist_idx
  on public.care_appointments (psychologist_id, created_at desc);

do $$
begin
  begin
    alter publication supabase_realtime add table public.psychologist_availability;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.care_appointments;
  exception when duplicate_object then null;
  end;
end;
$$;

create table if not exists public.psychologist_payments (
  id uuid primary key default gen_random_uuid(),
  psychologist_id uuid not null references public.profiles (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  amount numeric(12, 2) not null check (amount >= 0),
  currency text not null default 'RWF' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check (status in ('pending', 'paid', 'on_hold')),
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  check (period_end >= period_start)
);
create index if not exists psychologist_payments_owner_period_idx
  on public.psychologist_payments (psychologist_id, period_start desc);

create table if not exists public.daily_reflections (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  school_id uuid not null references public.schools (id) on delete cascade,
  reflection_date date not null default current_date,
  answers jsonb not null check (
    case when jsonb_typeof(answers) = 'object' then
    answers = jsonb_build_object(
      '0', answers -> '0', '1', answers -> '1', '2', answers -> '2',
      '3', answers -> '3', '4', answers -> '4', '5', answers -> '5',
      '6', answers -> '6', '7', answers -> '7', '8', answers -> '8',
      '9', answers -> '9'
    )
    and answers ->> '0' in ('0', '1', '2', '3')
    and answers ->> '1' in ('0', '1', '2', '3')
    and answers ->> '2' in ('0', '1', '2', '3')
    and answers ->> '3' in ('0', '1', '2', '3')
    and answers ->> '4' in ('0', '1', '2', '3')
    and answers ->> '5' in ('0', '1', '2', '3')
    and answers ->> '6' in ('0', '1', '2', '3')
    and answers ->> '7' in ('0', '1', '2', '3')
    and answers ->> '8' in ('0', '1', '2', '3')
    and answers ->> '9' in ('0', '1', '2', '3')
    else false end
  ),
  created_at timestamptz not null default now(),
  unique (student_id, reflection_date)
);
create index if not exists daily_reflections_school_date_idx
  on public.daily_reflections (school_id, reflection_date desc);

create or replace function public.list_public_gwiza_schools()
returns table (id uuid, name text, nesa_code text, is_registered boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.name, s.nesa_code, s.registered_user_id is not null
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

  if supplied_role = 'school' then
    if requested_school_id is null then
      raise exception 'Choose a participating school to register.';
    end if;
    select name into requested_school_name
    from public.schools
    where id = requested_school_id and active and registered_user_id is null
    for update;
    if not found then
      raise exception 'This school already has an account or is unavailable.';
    end if;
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
    requested_school_id
  )
  on conflict (id) do nothing;

  if supplied_role = 'school' then
    update public.schools set registered_user_id = new.id where id = requested_school_id;
    insert into public.conversations (title, kind, created_by, school_id)
    values ('Anonymous student space', 'anonymous', new.id, requested_school_id)
    on conflict (school_id) where kind = 'anonymous' and school_id is not null do nothing;
    select id into anonymous_circle
    from public.conversations where school_id = requested_school_id and kind = 'anonymous';
    insert into public.conversation_members (conversation_id, user_id, display_name)
    values (anonymous_circle, new.id, 'School support team')
    on conflict (conversation_id, user_id) do nothing;
  elsif supplied_role = 'student' then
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

drop function if exists public.redeem_psychologist_invite(text);
drop table if exists public.psychologist_invites;

create or replace function public.admin_can_delete_gwiza_user(target_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  target_role text;
begin
  if current_user_id is null or not public.is_gwiza_admin() then
    raise exception 'Only a GWIZA administrator can delete accounts.';
  end if;
  if target_user_id is null then raise exception 'Choose an account to delete.'; end if;
  if target_user_id = current_user_id then raise exception 'Administrators cannot delete their active account.'; end if;
  select role into target_role from public.profiles where id = target_user_id;
  if not found then raise exception 'This account no longer exists.'; end if;
  if target_role = 'admin' then raise exception 'Administrator accounts cannot be deleted from this screen.'; end if;
  if target_role = 'school' then raise exception 'Use the school Danger Zone to remove its accounts and records together.'; end if;
end;
$$;
revoke all on function public.admin_can_delete_gwiza_user(uuid) from public, anon;
grant execute on function public.admin_can_delete_gwiza_user(uuid) to authenticated;

create or replace function public.purge_gwiza_user_data_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.messages m
  using public.gwiza_message_owners message_owner
  where message_owner.message_id = m.id and message_owner.user_id = old.id;
  delete from public.messages where sender_id = old.id;
  delete from public.diary_entries where user_id = old.id;
  delete from public.mood_checkins where user_id = old.id;
  delete from public.daily_reflections where student_id = old.id;
  delete from public.care_appointments where student_id = old.id or psychologist_id = old.id;
  delete from public.psychologist_availability where psychologist_id = old.id;
  delete from public.psychologist_payments where psychologist_id = old.id;
  delete from public.conversations c
  where c.kind = 'direct'
    and exists (
      select 1 from public.conversation_members member
      where member.conversation_id = c.id and member.user_id = old.id
    );
  delete from public.conversation_members where user_id = old.id;
  delete from public.gwiza_message_owners where user_id = old.id;
  delete from public.message_reactions where user_id = old.id;
  delete from public.message_receipts where user_id = old.id;
  return old;
end;
$$;

create or replace function public.gwiza_appointment_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists care_appointments_set_updated_at on public.care_appointments;
create trigger care_appointments_set_updated_at
before update on public.care_appointments
for each row execute function public.gwiza_appointment_updated_at();

drop function if exists public.book_psychologist_session(uuid, text);
create or replace function public.book_psychologist_session(
  target_slot_id uuid,
  request_message text default null,
  target_student_id uuid default null
)
returns table (appointment_id uuid, conversation_id uuid)
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  booking_student_id uuid;
  booking_student_name text;
  psychologist_name text;
  chosen_slot public.psychologist_availability%rowtype;
  new_appointment_id uuid;
  direct_conversation_id uuid;
  existing_conversation uuid;
begin
  if current_user_id is null then raise exception 'Sign in before requesting a session.'; end if;
  if exists (select 1 from public.profiles where id = current_user_id and role = 'student' and school_id is not null) then
    booking_student_id := current_user_id;
  elsif public.is_gwiza_admin() and target_student_id is not null then
    select p.id into booking_student_id
    from public.profiles p
    join public.schools s on s.id = p.school_id and s.active
    where p.id = target_student_id and p.role = 'student';
    if booking_student_id is null then raise exception 'Choose an active student account.'; end if;
  else
    raise exception 'Only a student or GWIZA administrator booking for a student can request a session.';
  end if;
  if request_message is not null and length(request_message) > 1000 then
    raise exception 'The message must be 1000 characters or fewer.';
  end if;

  select * into chosen_slot
  from public.psychologist_availability
  where id = target_slot_id and is_open and starts_at > now()
  for update;
  if not found then raise exception 'That appointment time is no longer available.'; end if;

  if booking_student_id = current_user_id then
    select public.open_direct_conversation(chosen_slot.psychologist_id) into direct_conversation_id;
  else
    select display_name into booking_student_name from public.profiles where id = booking_student_id;
    select display_name into psychologist_name from public.profiles where id = chosen_slot.psychologist_id;
    select c.id into existing_conversation
    from public.conversations c
    where c.kind = 'direct'
      and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.user_id = booking_student_id)
      and exists (select 1 from public.conversation_members m where m.conversation_id = c.id and m.user_id = chosen_slot.psychologist_id)
      and (select count(*) from public.conversation_members m where m.conversation_id = c.id) = 2
    limit 1;
    if existing_conversation is null then
      insert into public.conversations (kind, created_by)
      values ('direct', booking_student_id)
      returning id into direct_conversation_id;
      insert into public.conversation_members (conversation_id, user_id, display_name)
      values (direct_conversation_id, booking_student_id, psychologist_name),
             (direct_conversation_id, chosen_slot.psychologist_id, booking_student_name);
    else
      direct_conversation_id := existing_conversation;
    end if;
  end if;
  insert into public.care_appointments (
    slot_id, student_id, psychologist_id, student_message, conversation_id
  ) values (
    chosen_slot.id, booking_student_id, chosen_slot.psychologist_id, nullif(trim(request_message), ''), direct_conversation_id
  ) returning id into new_appointment_id;
  update public.psychologist_availability set is_open = false where id = chosen_slot.id;

  return query select new_appointment_id, direct_conversation_id;
end;
$$;
revoke all on function public.book_psychologist_session(uuid, text, uuid) from public, anon;
grant execute on function public.book_psychologist_session(uuid, text, uuid) to authenticated;

create or replace function public.school_mood_distribution(days_back integer default 30)
returns table (score smallint, response_count bigint)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  selected_school_id uuid;
  student_total bigint;
begin
  select p.school_id into selected_school_id
  from public.profiles p
  where p.id = current_user_id and p.role = 'school';
  if selected_school_id is null then raise exception 'Only a registered school can view this report.'; end if;

  select count(*) into student_total
  from public.profiles p where p.school_id = selected_school_id and p.role = 'student';
  return query
    with score_counts as (
      select m.score, count(*) as amount
      from public.mood_checkins m
      join public.profiles p on p.id = m.user_id
      where p.school_id = selected_school_id
        and m.created_at >= now() - make_interval(days => greatest(1, least(days_back, 365)))
      group by m.score
    )
    select requested.score,
      case
        when student_total < 5 then null
        when coalesce(score_counts.amount, 0) < 5 then null
        else score_counts.amount
      end
    from (values (1::smallint), (2::smallint), (3::smallint), (4::smallint), (5::smallint)) requested(score)
    left join score_counts using (score)
    order by requested.score;
end;
$$;
revoke all on function public.school_mood_distribution(integer) from public, anon;
grant execute on function public.school_mood_distribution(integer) to authenticated;

alter table public.schools enable row level security;
alter table public.psychologist_availability enable row level security;
alter table public.care_appointments enable row level security;
alter table public.psychologist_payments enable row level security;
alter table public.daily_reflections enable row level security;

drop policy if exists "Admins manage participating schools" on public.schools;
create policy "Admins manage participating schools"
on public.schools for all to authenticated
using (public.is_gwiza_admin()) with check (public.is_gwiza_admin());
drop policy if exists "Schools can view their own registration" on public.schools;
create policy "Schools can view their own registration"
on public.schools for select to authenticated
using (registered_user_id = (select auth.uid()));

drop policy if exists "Psychologists and students can view open slots" on public.psychologist_availability;
create policy "Psychologists and students can view open slots"
on public.psychologist_availability for select to authenticated
using (
  psychologist_id = (select auth.uid())
  or public.is_gwiza_admin()
  or (is_open and starts_at > now())
  or exists (
    select 1 from public.care_appointments a
    where a.slot_id = public.psychologist_availability.id and a.student_id = (select auth.uid())
  )
);
drop policy if exists "Psychologists manage their availability" on public.psychologist_availability;
create policy "Psychologists manage their availability"
on public.psychologist_availability for all to authenticated
using (
  psychologist_id = (select auth.uid())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'psychologist')
)
with check (
  psychologist_id = (select auth.uid())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'psychologist')
);

drop policy if exists "Appointment participants and admins can view requests" on public.care_appointments;
create policy "Appointment participants and admins can view requests"
on public.care_appointments for select to authenticated
using (student_id = (select auth.uid()) or psychologist_id = (select auth.uid()) or public.is_gwiza_admin());
drop policy if exists "Psychologists can update their appointment requests" on public.care_appointments;
create policy "Psychologists can update their appointment requests"
on public.care_appointments for update to authenticated
using (
  psychologist_id = (select auth.uid())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'psychologist')
)
with check (
  psychologist_id = (select auth.uid())
  and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'psychologist')
);
create or replace function public.guard_care_appointment_update()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then return new; end if;
  if auth.uid() is distinct from old.psychologist_id
    or new.slot_id is distinct from old.slot_id
    or new.student_id is distinct from old.student_id
    or new.psychologist_id is distinct from old.psychologist_id
    or new.student_message is distinct from old.student_message
    or new.conversation_id is distinct from old.conversation_id
    or new.created_at is distinct from old.created_at
  then
    raise exception 'Only the assigned psychologist can update the session status and meeting link.';
  end if;
  if not (
    (old.status = 'requested' and new.status in ('requested', 'confirmed', 'declined'))
    or (old.status = 'confirmed' and new.status in ('confirmed', 'completed'))
  ) then
    raise exception 'This session status change is not allowed.';
  end if;
  return new;
end;
$$;
drop trigger if exists care_appointments_guard_update on public.care_appointments;
create trigger care_appointments_guard_update
before update on public.care_appointments
for each row execute function public.guard_care_appointment_update();

create or replace function public.reopen_declined_care_slot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'declined' and old.status = 'requested' then
    update public.psychologist_availability set is_open = true where id = new.slot_id and ends_at > now();
  end if;
  return new;
end;
$$;
drop trigger if exists care_appointments_reopen_slot on public.care_appointments;
create trigger care_appointments_reopen_slot
after update of status on public.care_appointments
for each row execute function public.reopen_declined_care_slot();

drop policy if exists "Psychologists can view their payment history" on public.psychologist_payments;
create policy "Psychologists can view their payment history"
on public.psychologist_payments for select to authenticated
using (psychologist_id = (select auth.uid()) or public.is_gwiza_admin());
drop policy if exists "Admins manage psychologist payments" on public.psychologist_payments;
create policy "Admins manage psychologist payments"
on public.psychologist_payments for all to authenticated
using (public.is_gwiza_admin()) with check (public.is_gwiza_admin());

drop policy if exists "Students manage their private daily reflections" on public.daily_reflections;
create policy "Students manage their private daily reflections"
on public.daily_reflections for all to authenticated
using (student_id = (select auth.uid()))
with check (
  student_id = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'student' and p.school_id = public.daily_reflections.school_id
  )
);

grant select, insert, update, delete on public.psychologist_availability to authenticated;
grant select on public.care_appointments to authenticated;
grant update (status, meeting_url) on public.care_appointments to authenticated;
grant select, insert, update, delete on public.psychologist_payments to authenticated;
grant select, insert, update, delete on public.daily_reflections to authenticated;
grant select, insert, update, delete on public.schools to authenticated;
grant all on public.schools, public.psychologist_availability, public.care_appointments,
  public.psychologist_payments, public.daily_reflections to service_role;

drop policy if exists "Group creators can manage their circles" on public.conversations;
create policy "Group creators can manage their circles"
on public.conversations for all to authenticated
using (
  (created_by = (select auth.uid()) and kind = 'anonymous' and school_id is not null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'school' and p.school_id = conversations.school_id))
  or public.is_gwiza_admin()
)
with check (
  (created_by = (select auth.uid()) and kind = 'anonymous' and school_id is not null
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'school' and p.school_id = conversations.school_id))
  or public.is_gwiza_admin()
);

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
    if anonymous_name is null then raise exception 'Join the anonymous circle before sending a message.'; end if;
    new.sender_alias := anonymous_name;
    new.sender_id := null;
  elsif new.sender_id is distinct from auth.uid() then
    raise exception 'Messages must be sent from your own account.';
  end if;
  return new;
end;
$$;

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
  then raise exception 'Only a GWIZA administrator can change a school assignment.'; end if;
  if new.role = 'admin' and old.role is distinct from 'admin'
    and coalesce(auth.role(), '') <> 'service_role'
  then raise exception 'Administrator accounts can only be provisioned by the trusted bootstrap script.'; end if;
  if new.role = 'psychologist' and old.role is distinct from 'psychologist'
    and coalesce(auth.role(), '') <> 'service_role'
  then raise exception 'Psychologist accounts can only be created by the GWIZA administrator.'; end if;
  if new.role = 'school' and old.role is distinct from 'school'
    and coalesce(auth.role(), '') <> 'service_role'
  then raise exception 'School access is created during registration.'; end if;
  if new.role is distinct from old.role and not public.is_gwiza_admin()
    and coalesce(auth.role(), '') <> 'service_role'
  then raise exception 'Only a GWIZA administrator can change privileged roles.'; end if;
  return new;
end;
$$;
drop trigger if exists profiles_guard_role on public.profiles;
create trigger profiles_guard_role
before update of role, school_id on public.profiles
for each row execute function public.guard_profile_role();

create or replace function public.can_manage_gwiza_circle(conversation_uuid uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from public.conversations c
    where c.id = conversation_uuid
      and (
        (public.is_gwiza_admin() and c.kind in ('group', 'anonymous'))
        or (
          c.kind = 'anonymous'
          and c.school_id is not null
          and exists (
            select 1 from public.profiles p
            where p.id = (select auth.uid()) and p.role = 'school' and p.school_id = c.school_id
          )
        )
      )
  );
$$;
revoke all on function public.can_manage_gwiza_circle(uuid) from public;
grant execute on function public.can_manage_gwiza_circle(uuid) to authenticated;

drop policy if exists "Creators can add group members" on public.conversation_members;
create policy "Creators can add group members"
on public.conversation_members for insert to authenticated
with check (
  (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.conversations c
      join public.profiles member_profile on member_profile.id = (select auth.uid())
      where c.id = conversation_id and c.kind = 'anonymous'
        and member_profile.role in ('student', 'school')
        and member_profile.school_id = c.school_id
    )
  )
  or public.is_gwiza_group_creator(conversation_id)
  or (
    public.can_manage_gwiza_circle(conversation_id)
    and (
      public.is_gwiza_admin()
      or exists (
        select 1
        from public.conversations c
        join public.profiles member_profile on member_profile.id = user_id
        where c.id = conversation_id and c.kind = 'anonymous'
          and member_profile.role = 'student'
          and member_profile.school_id = c.school_id
      )
    )
  )
);

drop function if exists public.admin_school_mood_summary(integer);
create or replace function public.admin_school_mood_summary(days_back integer default 30)
returns table (
  school text, checkin_count bigint, average_score numeric,
  score_1 bigint, score_2 bigint, score_3 bigint, score_4 bigint, score_5 bigint
)
language sql
stable
security definer
set search_path = public, auth
as $$
  with visible as (
    select coalesce(s.name, p.school) as school_name, m.score
    from public.mood_checkins m
    join public.profiles p on p.id = m.user_id
    left join public.schools s on s.id = p.school_id
    where m.created_at >= now() - make_interval(days => greatest(1, least(days_back, 365)))
      and p.role = 'student' and coalesce(s.name, p.school) is not null
  ), grouped as (
    select school_name, count(*) as response_count,
      count(*) filter (where score = 1) as one_count,
      count(*) filter (where score = 2) as two_count,
      count(*) filter (where score = 3) as three_count,
      count(*) filter (where score = 4) as four_count,
      count(*) filter (where score = 5) as five_count,
      avg(score)::numeric(4,2) as mean_score
    from visible group by school_name having count(*) >= 5
  )
  select school_name,
    case when least(one_count, two_count, three_count, four_count, five_count) < 5 then null else response_count end,
    case when least(one_count, two_count, three_count, four_count, five_count) < 5 then null else mean_score end,
    case when one_count < 5 then null else one_count end,
    case when two_count < 5 then null else two_count end,
    case when three_count < 5 then null else three_count end,
    case when four_count < 5 then null else four_count end,
    case when five_count < 5 then null else five_count end
  from grouped
  where public.is_gwiza_admin()
  order by school_name;
$$;
revoke all on function public.admin_school_mood_summary(integer) from public, anon;
grant execute on function public.admin_school_mood_summary(integer) to authenticated;

drop function if exists public.school_dashboard_metrics(integer);
create or replace function public.school_dashboard_metrics(days_back integer default 30)
returns table (metric text, value bigint)
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  current_user_id uuid := auth.uid();
  selected_school_id uuid;
begin
  select p.school_id into selected_school_id
  from public.profiles p
  where p.id = current_user_id and (p.role = 'school' or public.is_gwiza_admin());
  if selected_school_id is null and not public.is_gwiza_admin() then
    raise exception 'Only a school administrator can view these analytics.';
  end if;
  if current_user_id is null then raise exception 'Sign in to view school analytics.'; end if;

  return query
    select 'students'::text, count(*)::bigint
    from public.profiles p where p.role = 'student' and (selected_school_id is null or p.school_id = selected_school_id)
    union all
    select 'checkins'::text, count(*)::bigint
    from public.mood_checkins m join public.profiles p on p.id = m.user_id
    where m.created_at >= now() - make_interval(days => greatest(1, least(days_back, 365)))
      and p.role = 'student' and (selected_school_id is null or p.school_id = selected_school_id)
    union all
    select 'appointments'::text, count(*)::bigint
    from public.care_appointments a join public.profiles p on p.id = a.student_id
    where a.created_at >= now() - make_interval(days => greatest(1, least(days_back, 365)))
      and a.status in ('requested', 'confirmed', 'completed')
      and (selected_school_id is null or p.school_id = selected_school_id)
    union all
    select 'reflections'::text, count(*)::bigint
    from public.daily_reflections r
    where r.created_at >= now() - make_interval(days => greatest(1, least(days_back, 365)))
      and (selected_school_id is null or r.school_id = selected_school_id);
end;
$$;
revoke all on function public.school_dashboard_metrics(integer) from public, anon;
grant execute on function public.school_dashboard_metrics(integer) to authenticated;

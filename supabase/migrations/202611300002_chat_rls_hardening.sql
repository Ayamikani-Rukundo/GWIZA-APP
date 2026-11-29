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

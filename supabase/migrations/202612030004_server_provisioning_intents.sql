create table if not exists public.gwiza_server_provisioning_intents (
  id uuid primary key,
  email text not null check (email = lower(email)),
  role text not null check (role in ('pending_school', 'student', 'psychologist', 'admin')),
  school_id uuid references public.schools (id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  check (
    (role in ('pending_school', 'student') and school_id is not null)
    or (role in ('psychologist', 'admin') and school_id is null)
  )
);

alter table public.gwiza_server_provisioning_intents enable row level security;
revoke all on table public.gwiza_server_provisioning_intents from public, anon, authenticated;
grant insert, delete on table public.gwiza_server_provisioning_intents to service_role;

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

  if supplied_role in ('pending_school', 'student', 'psychologist', 'admin') then
    perform 1
    from public.gwiza_server_provisioning_intents
    where id = new.id
      and email = lower(new.email)
      and role = supplied_role
      and school_id is not distinct from requested_school_id
      and expires_at > now()
    for update;
    if not found then
      raise exception 'This account must be created through the GWIZA server.';
    end if;
    delete from public.gwiza_server_provisioning_intents where id = new.id;
  end if;

  if supplied_role = 'pending_school' then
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

notify pgrst, 'reload schema';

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
  server_provisioned boolean;
begin
  supplied_role := coalesce(new.raw_user_meta_data ->> 'role', 'student');
  requested_school_id := nullif(new.raw_user_meta_data ->> 'school_id', '')::uuid;
  server_provisioned := coalesce(new.raw_app_meta_data ->> 'gwiza_server_provisioned', 'false') = 'true';

  if supplied_role = 'pending_school' then
    if not server_provisioned then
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
    if not server_provisioned then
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

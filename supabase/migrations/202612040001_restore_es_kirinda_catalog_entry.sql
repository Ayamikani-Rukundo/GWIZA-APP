insert into public.schools (name, nesa_code, active)
values ('ES Kirinda', '310604', true)
on conflict (name) do update
set nesa_code = excluded.nesa_code,
    active = true;

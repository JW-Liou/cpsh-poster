-- tells: one row per Tellonym submission
create table public.tells (
  id bigint generated always as identity primary key,
  tellonym_id text unique not null,
  original_text text not null,
  edited_text text,
  received_at timestamptz,
  status text not null default 'new'
    check (status in ('new','skipped','publishing','published','failed')),
  image_paths text[] not null default '{}',
  ig_media_id text,
  ig_permalink text,
  published_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tells_status_received_idx on public.tells (status, received_at desc);

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
create trigger tells_touch before update on public.tells
  for each row execute function public.touch_updated_at();

alter table public.tells enable row level security;
create policy tells_select on public.tells for select to authenticated using (true);
create policy tells_update on public.tells for update to authenticated using (true) with check (true);

-- secrets: readable only by the service role (RLS on, no policies)
create table public.app_secrets (
  key text primary key check (key in ('tellonym_token','ig_access_token','ig_user_id')),
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_secrets enable row level security;

-- status: single row
create table public.app_status (
  id int primary key default 1 check (id = 1),
  last_fetch_at timestamptz,
  last_fetch_error text,
  first_fetch_done boolean not null default false,
  ig_token_expires_at timestamptz,
  ig_token_refreshed_at timestamptz
);
insert into public.app_status (id) values (1);
alter table public.app_status enable row level security;
create policy app_status_select on public.app_status for select to authenticated using (true);

-- write a secret (logged-in user only); never returns the value
create function public.set_secret(p_key text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  insert into public.app_secrets (key, value, updated_at)
  values (p_key, trim(p_value), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  if p_key = 'ig_access_token' then
    update public.app_status set ig_token_refreshed_at = now() where id = 1;
  end if;
end $$;
revoke all on function public.set_secret(text, text) from public, anon;
grant execute on function public.set_secret(text, text) to authenticated;

-- which secrets are set (names only)
create function public.secret_keys_set() returns setof text
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  return query select key from public.app_secrets;
end $$;
revoke all on function public.secret_keys_set() from public, anon;
grant execute on function public.secret_keys_set() to authenticated;

-- atomically claim a tell for publishing; null if already taken
create function public.claim_tell(p_id bigint) returns public.tells
language sql security definer set search_path = '' as $$
  update public.tells
     set status = 'publishing', error = null
   where id = p_id
     and (status in ('new','skipped','failed')
          or (status = 'publishing' and updated_at < now() - interval '5 minutes'))
  returning *;
$$;
revoke all on function public.claim_tell(bigint) from public, anon, authenticated;
grant execute on function public.claim_tell(bigint) to service_role;

-- storage bucket for rendered images (public read)
insert into storage.buckets (id, name, public) values ('posts', 'posts', true);
create policy posts_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'posts');
create policy posts_update on storage.objects for update to authenticated
  using (bucket_id = 'posts') with check (bucket_id = 'posts');
create policy posts_delete on storage.objects for delete to authenticated
  using (bucket_id = 'posts');
create policy posts_select on storage.objects for select to authenticated
  using (bucket_id = 'posts');

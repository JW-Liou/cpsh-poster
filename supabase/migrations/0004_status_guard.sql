-- Browser clients may only move tells between new / skipped / failed.
-- 'publishing' and 'published' are owned by the publish function (service role),
-- so a card that is mid-publish can never be re-queued and posted twice.
create function public.guard_tell_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status
     and coalesce(auth.role(), 'service_role') <> 'service_role'
     and (old.status in ('publishing', 'published') or new.status in ('publishing', 'published')) then
    raise exception 'status % -> % is managed by the server', old.status, new.status
      using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tells_status_guard before update on public.tells
  for each row execute function public.guard_tell_status();

-- Token refresh problems become visible on the settings page.
alter table public.app_status add column ig_refresh_error text;

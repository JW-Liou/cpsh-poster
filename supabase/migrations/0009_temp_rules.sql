-- 第6條 臨時板規: words the editor adds in 設定; posts containing them are flagged until expires_at.
create table public.temp_rules (
  id bigint generated always as identity primary key,
  words text[] not null check (cardinality(words) between 1 and 50),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.temp_rules enable row level security;
revoke all on public.temp_rules from anon;
grant select, insert, update, delete on public.temp_rules to authenticated;
create policy temp_rules_select on public.temp_rules for select to authenticated using (true);
create policy temp_rules_insert on public.temp_rules for insert to authenticated with check (true);
create policy temp_rules_update on public.temp_rules for update to authenticated using (true) with check (true);
create policy temp_rules_delete on public.temp_rules for delete to authenticated using (true);

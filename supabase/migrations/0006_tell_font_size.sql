-- Font size chosen per post in the editor (A− / 自動 / A+). Null means automatic sizing.
alter table public.tells add column font_size smallint check (font_size between 24 and 96);
comment on column public.tells.font_size is 'Font size chosen in the editor (px on the 1080 template); null = automatic.';

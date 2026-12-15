-- Allow the Make.com webhook URL to be stored as a secret (publishing via Make).
alter table public.app_secrets drop constraint app_secrets_key_check;
alter table public.app_secrets add constraint app_secrets_key_check
  check (key = any (array['tellonym_token', 'ig_access_token', 'ig_user_id', 'make_webhook_url']));

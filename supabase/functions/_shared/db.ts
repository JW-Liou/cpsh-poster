import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

export const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;

export function serviceClient(): SupabaseClient {
  return createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });
}

export async function getSecret(db: SupabaseClient, key: string): Promise<string | null> {
  const { data, error } = await db.from('app_secrets').select('value').eq('key', key).maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}

export async function setSecretValue(db: SupabaseClient, key: string, value: string): Promise<void> {
  const { error } = await db.from('app_secrets')
    .upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw error;
}

export async function getStatus(db: SupabaseClient) {
  const { data, error } = await db.from('app_status').select('*').eq('id', 1).single();
  if (error) throw error;
  return data;
}

export async function setStatus(db: SupabaseClient, patch: Record<string, unknown>): Promise<void> {
  const { error } = await db.from('app_status').update(patch).eq('id', 1);
  if (error) throw error;
}

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

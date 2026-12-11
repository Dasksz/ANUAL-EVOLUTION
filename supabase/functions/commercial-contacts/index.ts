import { createClient } from 'npm:@supabase/supabase-js@2';

const EVOLUTION_URL = Deno.env.get('SUPABASE_URL') ?? 'https://vawrdqreibhlfsfvxbpv.supabase.co';
const PROMOTORES_URL = 'https://dldsocponbjthqxhmttj.supabase.co';
const PROMOTORES_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRsZHNvY3BvbmJqdGhxeGhtdHRqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk0MzgzMzgsImV4cCI6MjA4NTAxNDMzOH0.IGxUEd977uIdhWvMzjDM8ygfISB_Frcf_2air8e3aOs';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function keyFromEnvironment(legacyName: string, keyMapName: string): string | null {
  const legacy = Deno.env.get(legacyName);
  if (legacy) return legacy;
  try {
    const map = JSON.parse(Deno.env.get(keyMapName) ?? '{}');
    return map.default ?? null;
  } catch {
    return null;
  }
}

async function authenticatedAdmin(token: string) {
  const candidates = [
    {
      url: EVOLUTION_URL,
      key: keyFromEnvironment('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS'),
    },
    { url: PROMOTORES_URL, key: PROMOTORES_ANON_KEY },
  ].filter((candidate): candidate is { url: string; key: string } => Boolean(candidate.key));

  for (const candidate of candidates) {
    const authClient = createClient(candidate.url, candidate.key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: { user }, error: authError } = await authClient.auth.getUser(token);
    if (authError || !user) continue;

    const { data: profile, error: profileError } = await authClient
      .from('profiles')
      .select('role, status')
      .eq('id', user.id)
      .maybeSingle();

    if (!profileError && profile?.status === 'aprovado' && String(profile.role ?? '').trim().toLowerCase() === 'adm') {
      return { id: user.id, email: user.email ?? null };
    }
  }

  return null;
}

function normalizePhone(value: unknown): string | null | undefined {
  if (value == null || String(value).trim() === '') return null;
  const raw = String(value).trim();
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+') && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) return `+${digits}`;
  if (digits.length >= 10 && digits.length <= 13) return `+55${digits}`;
  return undefined;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);

  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return json({ error: 'Sessão necessária.' }, 401);

  const actor = await authenticatedAdmin(token);
  if (!actor) return json({ error: 'Acesso permitido somente a administradores aprovados.' }, 403);

  const serviceKey = keyFromEnvironment('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS');
  if (!serviceKey) return json({ error: 'Serviço de cadastro indisponível.' }, 503);

  const admin = createClient(EVOLUTION_URL, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const body = await req.json();
    if (body.action === 'list') {
      const { data, error } = await admin
        .from('commercial_contacts')
        .select('id, recipient_type, recipient_code, recipient_name, branch_code, commercial_phone, active, created_at, updated_at')
        .order('recipient_type')
        .order('recipient_name');
      if (error) throw error;
      return json({ data });
    }

    if (body.action === 'save') {
      const record = body.record ?? {};
      const type = String(record.recipient_type ?? '').trim().toLowerCase();
      const code = String(record.recipient_code ?? '').trim();
      const name = String(record.recipient_name ?? '').trim();
      const phone = normalizePhone(record.commercial_phone);
      if (!['promotor', 'vendedor'].includes(type) || !code || !name || phone === undefined) {
        return json({ error: 'Confira o tipo, código, nome e telefone comercial.' }, 400);
      }

      const { data, error } = await admin.from('commercial_contacts').upsert({
        recipient_type: type,
        recipient_code: code,
        recipient_name: name,
        branch_code: record.branch_code ? String(record.branch_code).trim() : null,
        commercial_phone: phone,
        active: typeof record.active === 'boolean' ? record.active : true,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'recipient_type,recipient_code' })
        .select('id, recipient_type, recipient_code, recipient_name, branch_code, commercial_phone, active, created_at, updated_at')
        .single();
      if (error) throw error;
      return json({ data });
    }

    if (body.action === 'set_active') {
      const type = String(body.recipient_type ?? '').trim().toLowerCase();
      const code = String(body.recipient_code ?? '').trim();
      if (!['promotor', 'vendedor'].includes(type) || !code || typeof body.active !== 'boolean') {
        return json({ error: 'Dados inválidos para alterar o status.' }, 400);
      }
      const { data, error } = await admin.from('commercial_contacts')
        .update({ active: body.active, updated_at: new Date().toISOString() })
        .eq('recipient_type', type)
        .eq('recipient_code', code)
        .select('id, recipient_type, recipient_code, recipient_name, branch_code, commercial_phone, active, created_at, updated_at')
        .single();
      if (error) throw error;
      return json({ data });
    }

    return json({ error: 'Ação inválida.' }, 400);
  } catch {
    return json({ error: 'Não foi possível concluir o cadastro. Tente novamente.' }, 500);
  }
});

import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleIdentity, IdentityError } from './identity.ts';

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
      source: 'evolution' as const,
    },
    { url: PROMOTORES_URL, key: PROMOTORES_ANON_KEY, source: 'promotores' as const },
  ].filter((candidate): candidate is { url: string; key: string; source: 'evolution' | 'promotores' } => Boolean(candidate.key));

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
      return { id: user.id, email: user.email ?? null, source: candidate.source };
    }
  }

  return null;
}

function normalizeIdentity(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR');
}

async function managedCodes(admin: ReturnType<typeof createClient>, type: string) {
  const { data, error } = await admin.from('dim_colaboradores').select('recipient_code')
    .eq('recipient_type', type).eq('managed_identity', true);
  if (error) throw error;
  return new Set((data ?? []).map(row => String(row.recipient_code)));
}

async function syncPromoterHierarchy(admin: ReturnType<typeof createClient>, token: string) {
  const managed = await managedCodes(admin, 'promotor');
  const sourceClient = createClient(PROMOTORES_URL, PROMOTORES_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: hierarchy, error: hierarchyError } = await sourceClient
    .from('data_hierarchy')
    .select('cod_promotor, nome_promotor, cod_coord, nome_coord, cod_cocoord, nome_cocoord');
  if (hierarchyError) throw hierarchyError;

  const { data: contacts, error: contactsError } = await admin
    .from('commercial_contacts')
    .select('recipient_code, recipient_name, source_name, commercial_phone, identity_verified')
    .eq('recipient_type', 'promotor');
  if (contactsError) throw contactsError;

  const codes = (hierarchy ?? []).map((row) => String(row.cod_promotor ?? '').trim()).filter(Boolean);
  if (!codes.length) return;

  const [{ data: rhRows, error: rhError }, { data: mappings, error: mappingsError }] = await Promise.all([
    admin.from('n8n_auth_colaboradores')
      .select('nome, promotor_codigo')
      .eq('origem_rh', true)
      .ilike('funcao', '%PROMOTOR%')
      .in('promotor_codigo', codes),
    admin.from('commercial_contact_name_map')
      .select('recipient_code, source_name, full_name')
      .eq('recipient_type', 'promotor')
      .eq('source_system', 'promotores_hierarchy'),
  ]);
  if (rhError) throw rhError;
  if (mappingsError) throw mappingsError;

  const namesByCode = new Map<string, Set<string>>();
  for (const row of rhRows ?? []) {
    const code = String(row.promotor_codigo ?? '').trim();
    const name = String(row.nome ?? '').trim();
    if (!code || !name) continue;
    const names = namesByCode.get(code) ?? new Set<string>();
    names.add(name);
    namesByCode.set(code, names);
  }
  const mappingsByKey = new Map<string, string>();
  for (const row of mappings ?? []) {
    mappingsByKey.set(`${row.recipient_code}\u0000${normalizeIdentity(row.source_name)}`, String(row.full_name ?? '').trim());
  }
  const contactsByCode = new Map((contacts ?? []).map((row) => [String(row.recipient_code), row]));
  const seen = new Set<string>();

  for (const source of hierarchy ?? []) {
    const code = String(source.cod_promotor ?? '').trim();
    const sourceName = String(source.nome_promotor ?? '').trim();
    const contact = contactsByCode.get(code);
    if (!code || !sourceName || !contact || seen.has(code) || managed.has(code)) continue;
    seen.add(code);

    const rhNames = [...(namesByCode.get(code) ?? [])];
    const mappedName = mappingsByKey.get(`${code}\u0000${normalizeIdentity(sourceName)}`);
    const sourceChanged = normalizeIdentity(contact.source_name) !== normalizeIdentity(sourceName);
    const rhNameMatchesAlias = rhNames.length === 1
      && normalizeIdentity(rhNames[0]).includes(normalizeIdentity(sourceName));
    const rhConflict = rhNames.length > 0 && !rhNameMatchesAlias;
    const resolvedName = rhNameMatchesAlias ? rhNames[0] : (rhNames.length === 0 ? mappedName : undefined);
    const identityVerified = Boolean(resolvedName) || (!sourceChanged && !rhConflict && Boolean(contact.identity_verified));
    const fullName = resolvedName || (sourceChanged || rhConflict ? sourceName : String(contact.recipient_name ?? sourceName));
    const fullNameChanged = normalizeIdentity(contact.recipient_name) !== normalizeIdentity(fullName);
    const identityChanged = sourceChanged || rhConflict || (identityVerified && fullNameChanged);

    if (resolvedName) {
      const { error: mapError } = await admin.from('commercial_contact_name_map').upsert({
        recipient_type: 'promotor',
        recipient_code: code,
        source_name: sourceName,
        full_name: resolvedName,
        source_system: 'promotores_hierarchy',
        updated_at: new Date().toISOString(),
      }, { onConflict: 'recipient_type,recipient_code,source_name' });
      if (mapError) throw mapError;
    }

    if (identityChanged || contact.identity_verified !== identityVerified || contact.source_name !== sourceName) {
      const { error: updateError } = await admin.from('commercial_contacts').update({
        recipient_name: fullName,
        source_name: sourceName,
        identity_verified: identityVerified,
        commercial_phone: identityChanged ? null : contact.commercial_phone,
        updated_at: new Date().toISOString(),
      }).eq('recipient_type', 'promotor').eq('recipient_code', code);
      if (updateError) throw updateError;
    }

    const { error: hierarchySyncError } = await admin.from('dim_colaboradores').update({
      manager_code: String(source.cod_coord ?? '').trim() || null,
      manager_name: String(source.nome_coord ?? '').trim() || null,
      coordinator_code: String(source.cod_cocoord ?? '').trim() || null,
      coordinator_name: String(source.nome_cocoord ?? '').trim() || null,
      supervisor_code: null,
      updated_at: new Date().toISOString(),
    }).eq('recipient_type', 'promotor').eq('recipient_code', code);
    if (hierarchySyncError) throw hierarchySyncError;
  }
}

async function syncPromotersFromRh(admin: ReturnType<typeof createClient>) {
  const managed = await managedCodes(admin, 'promotor');
  const { data: contacts, error: contactsError } = await admin
    .from('commercial_contacts')
    .select('recipient_code, recipient_name, source_name, commercial_phone, identity_verified')
    .eq('recipient_type', 'promotor');
  if (contactsError) throw contactsError;
  const codes = (contacts ?? []).map((row) => String(row.recipient_code));
  if (!codes.length) return;

  const { data: rhRows, error: rhError } = await admin.from('n8n_auth_colaboradores')
    .select('nome, promotor_codigo')
    .eq('origem_rh', true)
    .ilike('funcao', '%PROMOTOR%')
    .in('promotor_codigo', codes);
  if (rhError) throw rhError;

  const namesByCode = new Map<string, Set<string>>();
  for (const row of rhRows ?? []) {
    const code = String(row.promotor_codigo ?? '').trim();
    const name = String(row.nome ?? '').trim();
    if (!code || !name) continue;
    const names = namesByCode.get(code) ?? new Set<string>();
    names.add(name);
    namesByCode.set(code, names);
  }
  for (const contact of contacts ?? []) {
    const code = String(contact.recipient_code);
    if (managed.has(code)) continue;
    const names = [...(namesByCode.get(code) ?? [])];
    if (names.length === 1) {
      const name = names[0];
      const sourceMatchesRh = normalizeIdentity(name).includes(normalizeIdentity(contact.source_name));
      const changed = normalizeIdentity(name) !== normalizeIdentity(contact.recipient_name);
      if (!sourceMatchesRh || changed || !contact.identity_verified) {
        const { error } = await admin.from('commercial_contacts').update({
          ...(sourceMatchesRh ? { recipient_name: name } : {}),
          identity_verified: sourceMatchesRh,
          commercial_phone: !sourceMatchesRh || changed ? null : contact.commercial_phone,
          updated_at: new Date().toISOString(),
        }).eq('recipient_type', 'promotor').eq('recipient_code', code);
        if (error) throw error;
      }
    } else if (names.length > 1 && contact.identity_verified) {
      const { error } = await admin.from('commercial_contacts').update({
        identity_verified: false,
        commercial_phone: null,
        updated_at: new Date().toISOString(),
      }).eq('recipient_type', 'promotor').eq('recipient_code', code);
      if (error) throw error;
    }
  }
}

async function syncSellerNames(admin: ReturnType<typeof createClient>) {
  const managed = await managedCodes(admin, 'vendedor');
  const { data: contacts, error: contactsError } = await admin
    .from('commercial_contacts')
    .select('recipient_code, recipient_name, source_name, commercial_phone')
    .eq('recipient_type', 'vendedor');
  if (contactsError) throw contactsError;
  const codes = (contacts ?? []).map((row) => String(row.recipient_code));
  if (!codes.length) return;

  const { data: sellers, error: sellersError } = await admin.from('dim_vendedores')
    .select('codigo, nome').in('codigo', codes);
  if (sellersError) throw sellersError;
  const byCode = new Map((sellers ?? []).map((row) => [String(row.codigo), String(row.nome ?? '').trim()]));

  for (const contact of contacts ?? []) {
    const code = String(contact.recipient_code);
    if (managed.has(code)) continue;
    const sourceName = byCode.get(code);
    if (!sourceName) continue;
    const changed = normalizeIdentity(sourceName) !== normalizeIdentity(contact.source_name)
      || normalizeIdentity(sourceName) !== normalizeIdentity(contact.recipient_name);
    if (!changed) continue;

    const { error: mapError } = await admin.from('commercial_contact_name_map').upsert({
      recipient_type: 'vendedor',
      recipient_code: code,
      source_name: sourceName,
      full_name: sourceName,
      source_system: 'evolution_sales',
      updated_at: new Date().toISOString(),
    }, { onConflict: 'recipient_type,recipient_code,source_name' });
    if (mapError) throw mapError;

    const { error: updateError } = await admin.from('commercial_contacts').update({
      recipient_name: sourceName,
      source_name: sourceName,
      identity_verified: false,
      commercial_phone: null,
      updated_at: new Date().toISOString(),
    }).eq('recipient_type', 'vendedor').eq('recipient_code', code);
    if (updateError) throw updateError;
  }
}

async function syncMasterFromContacts(admin: ReturnType<typeof createClient>) {
  const { data: contacts, error: contactsError } = await admin
    .from('commercial_contacts')
    .select('recipient_type, recipient_code, recipient_name, branch_code, supervisor_code, commercial_phone, active, identity_verified, source_name, created_at, updated_at');
  if (contactsError) throw contactsError;

  const sellerCodes = (contacts ?? [])
    .filter(row => row.recipient_type === 'vendedor')
    .map(row => String(row.recipient_code));
  const sellersByCode = new Map<string, { cpf: string | null }>();
  const existingMaster = new Map<string, Record<string, unknown>>();
  const { data: currentMaster, error: masterError } = await admin.from('dim_colaboradores')
    .select('recipient_type, recipient_code, cpf, manager_code, manager_name, coordinator_code, coordinator_name, supervisor_code, involves_code, managed_identity');
  if (masterError) throw masterError;
  for (const row of currentMaster ?? []) existingMaster.set(`${row.recipient_type}:${row.recipient_code}`, row);
  for (let offset = 0; offset < sellerCodes.length; offset += 200) {
    const { data, error } = await admin.from('dim_vendedores')
      .select('codigo, cpf')
      .in('codigo', sellerCodes.slice(offset, offset + 200));
    if (error) throw error;
    for (const row of data ?? []) sellersByCode.set(String(row.codigo), { cpf: row.cpf ?? null });
  }

  const { data: rhPeople, error: rhError } = await admin.from('n8n_auth_colaboradores')
    .select('nome, cpf, funcao, promotor_codigo')
    .eq('origem_rh', true)
    .in('funcao', ['PROMOTOR DE VENDAS', 'VENDEDOR EM COMERCIO ATACADISTA']);
  if (rhError) throw rhError;
  const promoterCpfByCode = new Map<string, Set<string>>();
  const sellerCpfByName = new Map<string, Set<string>>();
  for (const person of rhPeople ?? []) {
    const cpf = String(person.cpf ?? '').replace(/\D/g, '');
    if (!cpf) continue;
    if (person.funcao === 'PROMOTOR DE VENDAS' && person.promotor_codigo) {
      const code = String(person.promotor_codigo).trim();
      const values = promoterCpfByCode.get(code) ?? new Set<string>();
      values.add(cpf);
      promoterCpfByCode.set(code, values);
    } else if (person.funcao === 'VENDEDOR EM COMERCIO ATACADISTA') {
      const name = normalizeIdentity(person.nome);
      const values = sellerCpfByName.get(name) ?? new Set<string>();
      values.add(cpf);
      sellerCpfByName.set(name, values);
    }
  }

  for (const contact of contacts ?? []) {
    const prior = existingMaster.get(`${contact.recipient_type}:${contact.recipient_code}`);
    if (prior?.managed_identity) continue;
    const rhCpfs = contact.recipient_type === 'promotor'
      ? promoterCpfByCode.get(String(contact.recipient_code))
      : sellerCpfByName.get(normalizeIdentity(contact.recipient_name));
    const rhCpf = rhCpfs?.size === 1 ? [...rhCpfs][0] : null;
    const sourceCpf = rhCpf ?? (contact.recipient_type === 'vendedor' ? sellersByCode.get(String(contact.recipient_code))?.cpf : null);
    const { error } = await admin.from('dim_colaboradores').upsert({
      recipient_type: contact.recipient_type,
      recipient_code: contact.recipient_code,
      recipient_name: contact.recipient_name,
      cpf: contact.identity_verified ? sourceCpf ?? prior?.cpf ?? null : null,
      branch_code: contact.branch_code,
      manager_code: prior?.manager_code ?? null,
      manager_name: prior?.manager_name ?? null,
      coordinator_code: prior?.coordinator_code ?? null,
      coordinator_name: prior?.coordinator_name ?? null,
      supervisor_code: contact.supervisor_code ?? null,
      involves_code: prior?.involves_code ?? null,
      commercial_phone: contact.commercial_phone,
      active: contact.active,
      identity_verified: contact.identity_verified,
      onboarding_status: contact.active && contact.identity_verified && contact.commercial_phone
        && (contact.recipient_type !== 'vendedor' || prior?.involves_code) ? 'completo' : 'pendente',
      source_name: contact.source_name,
      source_system: contact.recipient_type === 'promotor' ? 'promotores_hierarchy' : 'evolution_sales',
      created_at: contact.created_at,
      updated_at: contact.updated_at,
    }, { onConflict: 'recipient_type,recipient_code' });
    if (error) throw error;
  }
}

async function syncActiveSellerContacts(admin: ReturnType<typeof createClient>) {
  const { data: roster, error: rosterError } = await admin.rpc('get_current_month_seller_roster');
  if (rosterError) throw rosterError;
  const rows = (roster ?? []).filter((row: Record<string, unknown>) =>
    /^\d+$/.test(String(row.recipient_code ?? ''))
    && String(row.recipient_name ?? '').trim()
  );
  if (!rows.length) return;

  const { data: deleted, error: deletedError } = await admin.from('commercial_deleted_codes')
    .select('recipient_code').eq('recipient_type', 'vendedor');
  if (deletedError) throw deletedError;
  const deletedCodes = new Set((deleted ?? []).map(row => String(row.recipient_code)));

  const { data: contacts, error: contactsError } = await admin.from('commercial_contacts')
    .select('recipient_code, recipient_name, branch_code, supervisor_code, commercial_phone, active, identity_verified, source_name')
    .eq('recipient_type', 'vendedor');
  if (contactsError) throw contactsError;
  const byCode = new Map((contacts ?? []).map(row => [String(row.recipient_code), row]));

  for (const seller of rows) {
    const code = String(seller.recipient_code).trim();
    if (deletedCodes.has(code)) continue;
    const name = String(seller.recipient_name).trim();
    const existing = byCode.get(code);
    if (!existing) {
      const { error } = await admin.from('commercial_contacts').upsert({
        recipient_type: 'vendedor',
        recipient_code: code,
        recipient_name: name,
        source_name: name,
        branch_code: seller.branch_code ?? null,
        supervisor_code: seller.supervisor_code ?? null,
        commercial_phone: null,
        active: true,
        identity_verified: false,
      }, { onConflict: 'recipient_type,recipient_code' });
      if (error) throw error;
      continue;
    }

    const branch = seller.branch_code ?? null;
    const supervisor = seller.supervisor_code ?? null;
    if (existing.branch_code !== branch || existing.supervisor_code !== supervisor) {
      const { error } = await admin.from('commercial_contacts').update({
        branch_code: branch,
        supervisor_code: supervisor,
        updated_at: new Date().toISOString(),
      }).eq('recipient_type', 'vendedor').eq('recipient_code', code);
      if (error) throw error;
    }
  }
  await syncMasterFromContacts(admin);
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
    if (['lookup_cpf','operation_payload','identity_pending','identity_retry','identity_cancel','identity_preview','identity_save','identity_delete'].includes(body.action)) {
      try { return json({ data: await handleIdentity(body, admin, token, actor) }); }
      catch (error) {
        if (error instanceof IdentityError) return json({ error: error.message }, error.status);
        throw error;
      }
    }
    if (body.action === 'save' || body.action === 'set_active') {
      return json({ error: 'Use a edição de cadastro comercial para alterar vínculos.' }, 409);
    }
    if (body.action === 'list') {
      await syncActiveSellerContacts(admin);
      if (actor.source === 'promotores') {
        await syncPromoterHierarchy(admin, token);
      } else {
        await syncPromotersFromRh(admin);
      }
      await syncSellerNames(admin);
      await syncMasterFromContacts(admin);
      const { data, error } = await admin
        .from('commercial_contacts')
        .select('id, recipient_type, recipient_code, recipient_name, source_name, identity_verified, branch_code, supervisor_code, commercial_phone, active, created_at, updated_at')
        .order('recipient_type')
        .order('recipient_name');
      if (error) throw error;
      const { data: master, error: masterError } = await admin
        .from('dim_colaboradores')
        .select('recipient_type, recipient_code, cpf, manager_code, manager_name, coordinator_code, coordinator_name, supervisor_code, involves_code, managed_identity, onboarding_status, source_system, updated_at');
      if (masterError) throw masterError;
      const masterByKey = new Map((master ?? []).map(row => [`${row.recipient_type}:${row.recipient_code}`, row]));
      const supervisorCodes = [...new Set((data ?? []).map(row => String(row.supervisor_code ?? '').trim()).filter(Boolean))];
      const supervisorNames = new Map<string, string>();
      if (supervisorCodes.length) {
        const { data: supervisors, error: supervisorsError } = await admin.from('dim_supervisores')
          .select('codigo, nome').in('codigo', supervisorCodes);
        if (supervisorsError) throw supervisorsError;
        for (const row of supervisors ?? []) supervisorNames.set(String(row.codigo), String(row.nome ?? ''));
      }
      return json({ data: (data ?? []).map(row => ({
        ...row,
        ...(masterByKey.get(`${row.recipient_type}:${row.recipient_code}`) ?? {}),
        recipient_type: row.recipient_type,
        recipient_code: row.recipient_code,
        recipient_name: row.recipient_name,
        commercial_phone: row.commercial_phone,
        branch_code: row.branch_code,
        supervisor_code: row.supervisor_code,
        supervisor_name: supervisorNames.get(String(row.supervisor_code ?? '')) ?? null,
      })) });
    }

    if (body.action === 'pending_count') {
      await syncActiveSellerContacts(admin);
      await syncSellerNames(admin);
      await syncMasterFromContacts(admin);
      const { count, error } = await admin.from('dim_colaboradores')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_type', 'vendedor')
        .eq('active', true)
        .eq('onboarding_status', 'pendente');
      if (error) throw error;
      return json({ data: { pending_sellers: count ?? 0 } });
    }

    if (body.action === 'save') {
      const record = body.record ?? {};
      const type = String(record.recipient_type ?? '').trim().toLowerCase();
      const code = String(record.recipient_code ?? '').trim();
      const phone = normalizePhone(record.commercial_phone);
      if (!['promotor', 'vendedor'].includes(type) || !code || phone === undefined) {
        return json({ error: 'Confira o tipo, código, nome e telefone comercial.' }, 400);
      }

      if (actor.source === 'promotores') await syncPromoterHierarchy(admin, token);
      else await syncPromotersFromRh(admin);
      await syncSellerNames(admin);

      const { data: current, error: currentError } = await admin.from('commercial_contacts')
        .select('recipient_name, source_name, identity_verified, branch_code, supervisor_code, active, updated_at')
        .eq('recipient_type', type)
        .eq('recipient_code', code)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!current) return json({ error: 'O cadastro não existe mais. Atualize a lista.' }, 404);
      if (record.updated_at && String(record.updated_at) !== String(current.updated_at)) {
        return json({ error: 'O titular ou cadastro mudou desde a abertura da lista. Atualize e confira novamente.' }, 409);
      }

      const submittedName = String(record.recipient_name ?? '').trim();
      const name = type === 'promotor' && actor.source === 'promotores' ? submittedName : String(current.recipient_name ?? '').trim();
      const sourceName = String(current.source_name ?? '').trim();
      if (!name) return json({ error: 'Informe o nome completo antes de salvar.' }, 400);
      const nameChanged = normalizeIdentity(name) !== normalizeIdentity(current.recipient_name);
      const identityVerified = type === 'promotor'
        ? Boolean(current.identity_verified) || (actor.source === 'promotores' && nameChanged && normalizeIdentity(name) !== normalizeIdentity(sourceName))
        : true;
      if (phone && !identityVerified) {
        return json({ error: 'Confirme o nome completo do novo titular antes de cadastrar o WhatsApp.' }, 400);
      }
      const phoneToSave = nameChanged ? null : phone;

      const { data, error } = await admin.from('commercial_contacts').upsert({
        recipient_type: type,
        recipient_code: code,
        recipient_name: name,
        source_name: sourceName || null,
        identity_verified: identityVerified,
        branch_code: current.branch_code,
        supervisor_code: current.supervisor_code,
        commercial_phone: phoneToSave,
        active: current.active,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'recipient_type,recipient_code' })
        .select('id, recipient_type, recipient_code, recipient_name, source_name, identity_verified, branch_code, supervisor_code, commercial_phone, active, created_at, updated_at')
        .single();
      if (error) throw error;

      await syncMasterFromContacts(admin);

      if (type === 'promotor' && sourceName && identityVerified) {
        const { error: mapError } = await admin.from('commercial_contact_name_map').upsert({
          recipient_type: 'promotor',
          recipient_code: code,
          source_name: sourceName,
          full_name: name,
          source_system: 'promotores_hierarchy',
          updated_at: new Date().toISOString(),
        }, { onConflict: 'recipient_type,recipient_code,source_name' });
        if (mapError) throw mapError;
      }
      return json({ data, identity_changed: nameChanged, phone_pending: !phoneToSave });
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
        .select('id, recipient_type, recipient_code, recipient_name, source_name, identity_verified, branch_code, supervisor_code, commercial_phone, active, created_at, updated_at')
        .single();
      if (error) throw error;
      await syncMasterFromContacts(admin);
      return json({ data });
    }

    return json({ error: 'Ação inválida.' }, 400);
  } catch {
    return json({ error: 'Não foi possível concluir o cadastro. Tente novamente.' }, 500);
  }
});

import { createClient } from 'npm:@supabase/supabase-js@2';

const PROMOTORES_URL = 'https://dldsocponbjthqxhmttj.supabase.co/functions/v1/commercial-identity-sync';
const PROMOTORES_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRsZHNvY3BvbmJqdGhxeGhtdHRqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk0MzgzMzgsImV4cCI6MjA4NTAxNDMzOH0.IGxUEd977uIdhWvMzjDM8ygfISB_frcf_2air8e3aOs';
type Admin = ReturnType<typeof createClient>;
export class IdentityError extends Error { status: number; constructor(message: string, status = 400) { super(message); this.status = status; } }
const clean = (v: unknown) => String(v ?? '').trim();
const digits = (v: unknown) => clean(v).replace(/\D/g, '');

async function remote(token: string, payload: Record<string, unknown>) {
  const response = await fetch(PROMOTORES_URL, { method: 'POST', headers: {
    apikey: PROMOTORES_ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
  }, body: JSON.stringify(payload) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new IdentityError(result.error || 'Não foi possível sincronizar com Promotores.', 409);
  return result.data;
}

async function current(admin: Admin, type: string, code: string) {
  const { data, error } = await admin.from('dim_colaboradores').select('*')
    .eq('recipient_type', type).eq('recipient_code', code).maybeSingle();
  if (error) throw new IdentityError('Não foi possível consultar o cadastro.', 503);
  return data;
}

async function lookup(admin: Admin, type: string, code: string, cpf: string) {
  if (!['promotor','vendedor'].includes(type) || !/^[0-9]{11}$/.test(cpf)) throw new IdentityError('Informe os 11 dígitos do CPF.');
  const { data, error } = await admin.from('n8n_auth_colaboradores').select('nome,cpf,funcao')
    .eq('origem_rh', true).in('funcao', type === 'promotor' ? ['PROMOTOR DE VENDAS'] : ['VENDEDOR EM COMERCIO ATACADISTA']);
  if (error) throw new IdentityError('A consulta ao RH está indisponível.', 503);
  const names = [...new Set((data ?? []).filter(row => digits(row.cpf) === cpf).map(row => clean(row.nome)).filter(Boolean))];
  if (names.length === 1) return { name: names[0], source: 'rh' };
  if (names.length > 1) throw new IdentityError('O CPF tem mais de um nome no RH. Confira o cadastro.');
  const existing = await current(admin, type, code);
  if (existing && digits(existing.cpf) === cpf) return { name: existing.recipient_name, source: 'cadastro_existente' };
  throw new IdentityError('CPF não encontrado no RH para esta categoria.');
}

async function runOperation(admin: Admin, token: string, id: string, cancel: boolean) {
  const { data: op, error } = await admin.from('commercial_identity_operations').select('id,state').eq('id', id).maybeSingle();
  if (error || !op) throw new IdentityError('Operação não encontrada.', 404);
  if (op.state !== 'prepared') return { id, state: op.state };
  const result = await remote(token, { action: cancel ? 'cancel' : 'apply', operation_id: id });
  if (!['applied','cancelled'].includes(result?.state)) throw new IdentityError('Sincronização pendente. Tente novamente.', 409);
  const { data, error: finishError } = await admin.rpc('commercial_identity_finish', { p_id: id, p_cancel: result.state === 'cancelled' });
  if (finishError) throw new IdentityError('A operação permanece pendente no Evolution. Tente novamente.', 409);
  return data;
}

export async function handleIdentity(body: Record<string, any>, admin: Admin, token: string, actor: { id: string }) {
  const type = clean(body.type), code = clean(body.code), cpf = digits(body.cpf);
  if (body.action === 'lookup_cpf') return await lookup(admin, type, code, cpf);
  if (body.action === 'operation_payload') {
    const { data, error } = await admin.from('commercial_identity_operations').select('action,payload,state')
      .eq('id', clean(body.operation_id)).maybeSingle();
    if (error || !data) throw new IdentityError('Operação não encontrada.', 404);
    return data;
  }
  if (body.action === 'identity_pending') {
    const { data, error } = await admin.from('commercial_identity_operations').select('id,action,payload,created_at').eq('state','prepared');
    if (error) throw new IdentityError('Não foi possível consultar operações pendentes.', 503);
    return (data ?? []).map(row => ({ id: row.id, action: row.action, type: row.payload.type, code: row.payload.code, created_at: row.created_at }));
  }
  if (body.action === 'identity_retry' || body.action === 'identity_cancel') {
    return await runOperation(admin, token, clean(body.operation_id), body.action === 'identity_cancel');
  }
  if (!['promotor','vendedor'].includes(type) || !/^[A-Za-z0-9_-]{1,64}$/.test(code)) throw new IdentityError('Informe um código válido.');
  const involves = clean(body.involves) || null, target = clean(body.target_code) || null;
  if (body.no_involves === true && involves) throw new IdentityError('Desmarque Não usa Involves para informar um código.');
  if (body.action === 'identity_preview') {
    const record = await current(admin, type, code);
    const { data: matches, error } = await admin.from('dim_colaboradores').select('recipient_code,recipient_name,involves_code')
      .eq('recipient_type', type);
    if (error) throw new IdentityError('Não foi possível conferir os vínculos.', 503);
    const localOwners = (matches ?? []).filter(row => row.recipient_code !== code && involves && clean(row.involves_code).toLowerCase() === involves.toLowerCase())
      .map(row => ({ code: row.recipient_code, name: row.recipient_name }));
    if (involves) {
      const { data: legacy, error: legacyError } = await admin.from('relacao_rota_involves').select('cod_system,cod_involves')
        .eq('tipo', type === 'vendedor' ? 'rca' : 'promotor');
      if (legacyError) throw new IdentityError('Não foi possível conferir o vínculo Involves.', 503);
      for (const row of legacy ?? []) {
        const owner = clean(row.cod_system);
        if (owner && owner !== code && clean(row.cod_involves).toLowerCase() === involves.toLowerCase() && !localOwners.some(x => x.code === owner)) {
          localOwners.push({ code: owner, name: matches?.find(x => x.recipient_code === owner)?.recipient_name ?? owner });
        }
      }
    }
    const { data: impact, error: impactError } = await admin.rpc('commercial_identity_impact', { p_type: type, p_code: code, p_target: target });
    if (impactError) throw new IdentityError('Não foi possível conferir os dados do Evolution.', 503);
    const remoteImpact = await remote(token, { action: 'preview', type, code, target, involves });
    return { record, local_owners: localOwners, impact, remote_impact: remoteImpact };
  }
  if (!['identity_save','identity_delete'].includes(String(body.action))) throw new IdentityError('Ação inválida.');
  const record = await current(admin, type, code);
  if (record && clean(body.expected_updated_at) !== clean(record.updated_at)) throw new IdentityError('O cadastro mudou. Atualize a lista.', 409);
  let payload: Record<string, unknown> = { type, code, expected_updated_at: record?.updated_at ?? null };
  if (body.action === 'identity_save') {
    const person = await lookup(admin, type, code, cpf);
    let phone = digits(body.phone);
    if (phone && (phone.length === 10 || phone.length === 11)) phone = `55${phone}`;
    if (phone && (phone.length < 12 || phone.length > 15)) throw new IdentityError('Confira o telefone comercial.');
    let sourceName = person.name;
    let supervisor = record?.supervisor_code ?? null;
    let branch = record?.branch_code ?? null;
    if (type === 'vendedor') {
      const { data: seller, error } = await admin.from('dim_vendedores').select('nome').eq('codigo', code).maybeSingle();
      if (error || !seller) throw new IdentityError('O RCA precisa existir no cadastro de vendas.');
      sourceName = clean(seller.nome);
      const normalize = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
      if (normalize(sourceName) !== normalize(person.name)) throw new IdentityError('O nome no RH não corresponde ao titular do RCA nas vendas. Confira o CPF.');
      if (!record) {
        const { data: roster, error: rosterError } = await admin.rpc('get_current_month_seller_roster');
        if (rosterError) throw new IdentityError('Não foi possível consultar o supervisor.', 503);
        const match = (roster ?? []).find((row: any) => clean(row.recipient_code) === code);
        supervisor = match?.supervisor_code ?? null;
        branch = match?.branch_code ?? null;
      }
    }
    if (type === 'promotor' && (!clean(body.manager_code) || !clean(body.manager_name) || !clean(body.coordinator_code) || !clean(body.coordinator_name))) {
      throw new IdentityError('Informe gerente e coordenador.');
    }
    payload = { ...payload, cpf, name: person.name, source_name: sourceName, phone: phone ? `+${phone}` : null,
      no_involves: body.no_involves === true,
      branch: clean(body.branch) || branch, involves, supervisor_code: type === 'vendedor' ? supervisor : null,
      manager_code: type === 'promotor' ? clean(body.manager_code) : null, manager_name: type === 'promotor' ? clean(body.manager_name) : null,
      coordinator_code: type === 'promotor' ? clean(body.coordinator_code) : null, coordinator_name: type === 'promotor' ? clean(body.coordinator_name) : null,
      replace_code: body.replace_code === true, transfer_from: Array.isArray(body.transfer_from) ? body.transfer_from.map(clean) : [],
      remote_owners: Array.isArray(body.remote_owners) ? body.remote_owners.map(clean) : [] };
  } else {
    if (!record) throw new IdentityError('Cadastro não encontrado.', 404);
    payload = { ...payload, name: record.recipient_name, target_code: target, confirm_delete: body.confirm_delete === true };
  }
  const id = crypto.randomUUID();
  const { error } = await admin.rpc('commercial_identity_prepare', { p_id: id, p_actor: actor.id, p_action: body.action === 'identity_save' ? 'save' : 'delete', p_payload: payload });
  if (error) throw new IdentityError(error.message, 409);
  try { return await runOperation(admin, token, id, false); }
  catch (error) { throw new IdentityError(`Operação ${id} ficou pendente. Use a opção de retomar ou cancelar. ${error instanceof Error ? error.message : ''}`, 409); }
}

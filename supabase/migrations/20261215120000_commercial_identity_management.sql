alter table public.dim_colaboradores
  add column if not exists involves_code text,
  add column if not exists managed_identity boolean not null default false;
alter table public.dim_colaboradores_history add column if not exists involves_code text;

with candidates as (
  select d.recipient_type, d.recipient_code, btrim(r.cod_involves) as code
  from public.dim_colaboradores d join public.relacao_rota_involves r
    on r.tipo = case when d.recipient_type = 'vendedor' then 'rca' else 'promotor' end
   and lower(btrim(r.cod_system)) = lower(btrim(d.recipient_code))
  where nullif(btrim(r.cod_involves), '') is not null
), unique_codes as (
  select recipient_type, recipient_code, min(code) as code from candidates
  group by recipient_type, recipient_code having count(distinct lower(code)) = 1
), unambiguous as (
  select u.* from unique_codes u join (
    select recipient_type, lower(code) as code from unique_codes
    group by recipient_type, lower(code) having count(*) = 1
  ) x on x.recipient_type = u.recipient_type and x.code = lower(u.code)
)
update public.dim_colaboradores d set involves_code = u.code
from unambiguous u where d.recipient_type = u.recipient_type and d.recipient_code = u.recipient_code;

create unique index if not exists dim_colaboradores_involves_unique
  on public.dim_colaboradores (recipient_type, lower(btrim(involves_code)))
  where nullif(btrim(involves_code), '') is not null;

create table public.commercial_identity_operations (
  id uuid primary key, actor text not null, action text not null check (action in ('save','delete')),
  payload jsonb not null, state text not null default 'prepared' check (state in ('prepared','completed','cancelled')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index commercial_one_pending_operation on public.commercial_identity_operations ((true)) where state = 'prepared';
create table public.commercial_deleted_codes (
  recipient_type text not null, recipient_code text not null, deleted_at timestamptz not null default now(),
  primary key (recipient_type, recipient_code)
);
create table public.commercial_rca_redirects (
  old_code text primary key, new_code text, operation_id uuid not null, created_at timestamptz not null default now()
);
alter table public.commercial_identity_operations enable row level security;
alter table public.commercial_deleted_codes enable row level security;
alter table public.commercial_rca_redirects enable row level security;
revoke all on public.commercial_identity_operations, public.commercial_deleted_codes, public.commercial_rca_redirects from anon, authenticated;
grant all on public.commercial_identity_operations, public.commercial_deleted_codes, public.commercial_rca_redirects to service_role;

create or replace function private.archive_dim_colaborador_identity_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.recipient_name is distinct from new.recipient_name or old.cpf is distinct from new.cpf
     or old.involves_code is distinct from new.involves_code then
    insert into public.dim_colaboradores_history (dim_colaborador_id,recipient_type,recipient_code,recipient_name,cpf,
      branch_code,manager_code,coordinator_code,supervisor_code,commercial_phone,active,identity_verified,
      onboarding_status,source_name,source_system,involves_code,change_reason)
    values(old.id,old.recipient_type,old.recipient_code,old.recipient_name,old.cpf,old.branch_code,old.manager_code,
      old.coordinator_code,old.supervisor_code,old.commercial_phone,old.active,old.identity_verified,
      old.onboarding_status,old.source_name,old.source_system,old.involves_code,'identity_changed');
  end if;
  return new;
end $$;

create or replace function private.archive_commercial_identity_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.dim_colaboradores_history
    (dim_colaborador_id,recipient_type,recipient_code,recipient_name,cpf,branch_code,manager_code,coordinator_code,
     supervisor_code,commercial_phone,active,identity_verified,onboarding_status,source_name,source_system,involves_code,change_reason)
  values (old.id,old.recipient_type,old.recipient_code,old.recipient_name,old.cpf,old.branch_code,old.manager_code,
    old.coordinator_code,old.supervisor_code,old.commercial_phone,old.active,old.identity_verified,old.onboarding_status,
    old.source_name,old.source_system,old.involves_code,'deleted');
  return old;
end $$;
create trigger commercial_identity_archive_delete before delete on public.dim_colaboradores
  for each row execute function private.archive_commercial_identity_delete();

create or replace function private.redirect_commercial_rca() returns trigger
language plpgsql security definer set search_path = '' as $$
declare replacement text;
begin
  if exists(select 1 from public.commercial_rca_redirects where old_code = btrim(new.rca1)) then
    select new_code into replacement from public.commercial_rca_redirects where old_code = btrim(new.rca1);
    new.rca1 := replacement;
  end if;
  return new;
end $$;
create trigger commercial_rca_redirect before insert or update of rca1 on public.data_clients
  for each row execute function private.redirect_commercial_rca();

create or replace function public.commercial_identity_impact(p_type text, p_code text, p_target text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare clients bigint := 0; goals bigint := 0; stars bigint := 0; conflicts bigint := 0;
begin
  if p_type = 'vendedor' then
    select count(*) into clients from public.data_clients where btrim(rca1) = p_code;
    select count(*) into goals from public.metas_sv where btrim(codusur) = p_code;
    select count(*) into stars from public.meta_estrelas where cod_rca::text = p_code;
    if p_target is not null then
      select count(*) into conflicts from public.metas_sv a join public.metas_sv b
        on a.ano=b.ano and a.mes=b.mes and a.categoria=b.categoria and a.metrica=b.metrica
        where btrim(a.codusur)=p_code and b.vendedor_nome=(select recipient_name from public.dim_colaboradores
          where recipient_type='vendedor' and recipient_code=p_target);
      select conflicts + count(*) into conflicts from public.meta_estrelas a join public.meta_estrelas b
        on a.filial=b.filial and a.mes=b.mes and a.ano=b.ano
        where a.cod_rca::text=p_code and b.cod_rca::text=p_target;
    end if;
  elsif p_type <> 'promotor' then raise exception 'Tipo inválido'; end if;
  return jsonb_build_object('clientes',clients,'metas',goals,'estrelas',stars,'conflitos',conflicts);
end $$;

create or replace function public.commercial_identity_prepare(p_id uuid,p_actor text,p_action text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare t text := p_payload->>'type'; c text := p_payload->>'code'; i text := nullif(btrim(p_payload->>'involves'), '');
  d public.dim_colaboradores%rowtype; other_code text; target text := nullif(p_payload->>'target_code','');
begin
  perform pg_advisory_xact_lock(73420911);
  if exists(select 1 from public.commercial_identity_operations where id=p_id) then
    raise exception 'Operação já existente';
  end if;
  if exists(select 1 from public.commercial_identity_operations where state='prepared') then
    raise exception 'Existe uma operação pendente. Conclua ou cancele antes de continuar.';
  end if;
  if t not in ('promotor','vendedor') or c is null or c !~ '^[A-Za-z0-9_-]{1,64}$' or p_action not in ('save','delete') then
    raise exception 'Tipo ou código inválido';
  end if;
  select * into d from public.dim_colaboradores where recipient_type=t and recipient_code=c for update;
  if d.id is not null and (p_payload->>'expected_updated_at')::timestamptz is distinct from d.updated_at then
    raise exception 'O cadastro mudou. Atualize a lista.';
  end if;
  if p_action='save' then
    if coalesce(p_payload->>'cpf','') !~ '^[0-9]{11}$' or nullif(p_payload->>'name','') is null then
      raise exception 'Informe um CPF válido do RH';
    end if;
    if t='vendedor' and (c !~ '^[0-9]+$' or not exists(select 1 from public.dim_vendedores where codigo=c)) then
      raise exception 'O RCA precisa existir no cadastro de vendas';
    end if;
    if t='vendedor' and d.id is null and exists(select 1 from public.commercial_deleted_codes where recipient_type=t and recipient_code=c) then
      raise exception 'Este RCA foi encerrado e não pode ser reutilizado';
    end if;
    if t='vendedor' and exists(select 1 from public.dim_colaboradores_history where recipient_type=t and recipient_code=c
      and cpf is not null and cpf <> p_payload->>'cpf') then
      raise exception 'Este RCA já pertenceu a outro CPF e não pode ser reutilizado';
    end if;
    if d.id is not null and d.cpf is not null and d.cpf <> p_payload->>'cpf' then
      if t='vendedor' then raise exception 'Um RCA não pode trocar de titular'; end if;
      if coalesce(p_payload->>'replace_code','false') <> 'true' then raise exception 'Confirme a substituição do titular'; end if;
    end if;
    if i is not null then
      for other_code in
        select recipient_code from public.dim_colaboradores where recipient_type=t and recipient_code<>c and lower(btrim(involves_code))=lower(i)
        union select cod_system from public.relacao_rota_involves where tipo=case when t='vendedor' then 'rca' else 'promotor' end
          and cod_system<>c and lower(btrim(cod_involves))=lower(i)
      loop
        if not (coalesce(p_payload->'transfer_from','[]'::jsonb) ? other_code) then raise exception 'Confirme a transferência do vínculo Involves'; end if;
      end loop;
    end if;
  else
    if d.id is null then raise exception 'Cadastro não encontrado'; end if;
    if target is null and coalesce(p_payload->>'confirm_delete','false') <> 'true' then raise exception 'Confirme a exclusão'; end if;
    if target is not null and (target=c or not exists(select 1 from public.dim_colaboradores where recipient_type=t and recipient_code=target and active)) then
      raise exception 'Destino inválido';
    end if;
    if target is not null and coalesce((public.commercial_identity_impact(t,c,target)->>'conflitos')::bigint,0)>0 then
      raise exception 'O destino já possui metas no mesmo período';
    end if;
  end if;
  insert into public.commercial_identity_operations(id,actor,action,payload) values(p_id,p_actor,p_action,p_payload);
  return jsonb_build_object('id',p_id,'state','prepared');
end $$;

create or replace function public.commercial_identity_finish(p_id uuid,p_cancel boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare op public.commercial_identity_operations%rowtype; p jsonb; t text; c text; i text; target text; dest_name text;
begin
  perform pg_advisory_xact_lock(73420911);
  select * into op from public.commercial_identity_operations where id=p_id for update;
  if op.id is null then raise exception 'Operação não encontrada'; end if;
  if op.state <> 'prepared' then return jsonb_build_object('id',p_id,'state',op.state); end if;
  if p_cancel then
    update public.commercial_identity_operations set state='cancelled',updated_at=now() where id=p_id;
    return jsonb_build_object('id',p_id,'state','cancelled');
  end if;
  p:=op.payload; t:=p->>'type'; c:=p->>'code'; i:=nullif(btrim(p->>'involves'),''); target:=nullif(p->>'target_code','');
  if op.action='save' then
    if i is not null then
      update public.dim_colaboradores set involves_code=null,updated_at=now(),
        onboarding_status=case when recipient_type='vendedor' then 'pendente' else onboarding_status end
        where recipient_type=t and recipient_code<>c and lower(btrim(involves_code))=lower(i);
    end if;
    insert into public.commercial_contacts(recipient_type,recipient_code,recipient_name,source_name,branch_code,supervisor_code,
      commercial_phone,active,identity_verified,updated_at)
    values(t,c,p->>'name',p->>'source_name',nullif(p->>'branch',''),nullif(p->>'supervisor_code',''),nullif(p->>'phone',''),true,true,now())
    on conflict(recipient_type,recipient_code) do update set recipient_name=excluded.recipient_name,
      source_name=excluded.source_name,branch_code=excluded.branch_code,supervisor_code=excluded.supervisor_code,
      commercial_phone=excluded.commercial_phone,active=true,identity_verified=true,updated_at=now();
    insert into public.dim_colaboradores(recipient_type,recipient_code,recipient_name,cpf,branch_code,manager_code,manager_name,
      coordinator_code,coordinator_name,supervisor_code,commercial_phone,active,identity_verified,onboarding_status,source_name,source_system,involves_code,managed_identity,updated_at)
    values(t,c,p->>'name',p->>'cpf',nullif(p->>'branch',''),nullif(p->>'manager_code',''),nullif(p->>'manager_name',''),
      nullif(p->>'coordinator_code',''),nullif(p->>'coordinator_name',''),nullif(p->>'supervisor_code',''),nullif(p->>'phone',''),
      true,true,case when nullif(p->>'phone','') is null or (t='vendedor' and i is null) then 'pendente' else 'completo' end,
      p->>'source_name',case when t='promotor' then 'promotores_hierarchy' else 'evolution_sales' end,i,true,now())
    on conflict(recipient_type,recipient_code) do update set recipient_name=excluded.recipient_name,cpf=excluded.cpf,
      branch_code=excluded.branch_code,manager_code=excluded.manager_code,manager_name=excluded.manager_name,
      coordinator_code=excluded.coordinator_code,coordinator_name=excluded.coordinator_name,supervisor_code=excluded.supervisor_code,
      commercial_phone=excluded.commercial_phone,active=true,identity_verified=true,onboarding_status=excluded.onboarding_status,
      source_name=excluded.source_name,involves_code=excluded.involves_code,managed_identity=true,updated_at=now();
    delete from public.commercial_deleted_codes where recipient_type=t and recipient_code=c and t='promotor';
    delete from public.relacao_rota_involves where tipo=case when t='vendedor' then 'rca' else 'promotor' end
      and (lower(btrim(cod_system))=lower(c) or (i is not null and lower(btrim(cod_involves))=lower(i)));
    if i is not null then insert into public.relacao_rota_involves(tipo,cod_system,cod_involves)
      values(case when t='vendedor' then 'rca' else 'promotor' end,c,i); end if;
  else
    if t='vendedor' then
      select recipient_name into dest_name from public.dim_colaboradores where recipient_type=t and recipient_code=target;
      update public.commercial_rca_redirects set new_code=target where new_code=c;
      insert into public.commercial_rca_redirects(old_code,new_code,operation_id) values(c,target,p_id)
        on conflict(old_code) do update set new_code=excluded.new_code,operation_id=excluded.operation_id;
      update public.data_clients set rca1=target where btrim(rca1)=c;
      if target is null then
        delete from public.metas_sv where btrim(codusur)=c;
        delete from public.meta_estrelas where cod_rca::text=c;
      else
        update public.metas_sv set codusur=target,vendedor_nome=dest_name,updated_at=now() where btrim(codusur)=c;
        update public.meta_estrelas set cod_rca=target::integer where cod_rca::text=c;
      end if;
    end if;
    delete from public.relacao_rota_involves where tipo=case when t='vendedor' then 'rca' else 'promotor' end and lower(btrim(cod_system))=lower(c);
    delete from public.commercial_contacts where recipient_type=t and recipient_code=c;
    delete from public.dim_colaboradores where recipient_type=t and recipient_code=c;
    insert into public.commercial_deleted_codes(recipient_type,recipient_code) values(t,c) on conflict do nothing;
  end if;
  update public.commercial_identity_operations set state='completed',updated_at=now() where id=p_id;
  return jsonb_build_object('id',p_id,'state','completed');
end $$;

revoke all on function public.commercial_identity_impact(text,text,text), public.commercial_identity_prepare(uuid,text,text,jsonb),
  public.commercial_identity_finish(uuid,boolean) from public, anon, authenticated;
grant execute on function public.commercial_identity_impact(text,text,text), public.commercial_identity_prepare(uuid,text,text,jsonb),
  public.commercial_identity_finish(uuid,boolean) to service_role;

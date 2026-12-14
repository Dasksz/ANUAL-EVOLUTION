alter table public.commercial_contacts
  add column if not exists supervisor_code text;

create table if not exists public.dim_colaboradores (
  id uuid primary key default gen_random_uuid(),
  recipient_type text not null check (recipient_type in ('promotor', 'vendedor')),
  recipient_code text not null,
  recipient_name text not null,
  cpf text,
  branch_code text,
  manager_code text,
  coordinator_code text,
  supervisor_code text,
  commercial_phone text,
  active boolean not null default true,
  identity_verified boolean not null default false,
  onboarding_status text not null default 'pendente'
    check (onboarding_status in ('pendente', 'completo')),
  source_name text,
  source_system text check (source_system in ('promotores_hierarchy', 'evolution_sales', 'manual')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dim_colaboradores_type_code_key unique (recipient_type, recipient_code),
  constraint dim_colaboradores_phone_check check (
    commercial_phone is null
    or (
      left(commercial_phone, 1) = '+'
      and char_length(commercial_phone) between 11 and 16
      and commercial_phone !~ '[^0-9+]'
      and strpos(substr(commercial_phone, 2), '+') = 0
    )
  )
);

comment on table public.dim_colaboradores is
  'Master register of current commercial collaborators in Evolution. commercial_contacts remains the delivery-recipient projection consumed by notification workflows.';

create table if not exists public.dim_colaboradores_history (
  id uuid primary key default gen_random_uuid(),
  dim_colaborador_id uuid not null,
  recipient_type text not null,
  recipient_code text not null,
  recipient_name text not null,
  cpf text,
  branch_code text,
  manager_code text,
  coordinator_code text,
  supervisor_code text,
  commercial_phone text,
  active boolean not null,
  identity_verified boolean not null,
  onboarding_status text not null,
  source_name text,
  source_system text,
  archived_at timestamptz not null default now(),
  change_reason text not null default 'identity_changed'
);

alter table public.dim_colaboradores enable row level security;
alter table public.dim_colaboradores_history enable row level security;
revoke all on public.dim_colaboradores, public.dim_colaboradores_history from anon, authenticated;
grant all on public.dim_colaboradores, public.dim_colaboradores_history to service_role;

create index if not exists dim_colaboradores_active_type_idx
  on public.dim_colaboradores (recipient_type, active, onboarding_status);

create or replace function private.archive_dim_colaborador_identity_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.recipient_name is distinct from new.recipient_name
     or old.cpf is distinct from new.cpf then
    insert into public.dim_colaboradores_history (
      dim_colaborador_id, recipient_type, recipient_code, recipient_name, cpf,
      branch_code, manager_code, coordinator_code, supervisor_code,
      commercial_phone, active, identity_verified, onboarding_status,
      source_name, source_system, change_reason
    ) values (
      old.id, old.recipient_type, old.recipient_code, old.recipient_name, old.cpf,
      old.branch_code, old.manager_code, old.coordinator_code, old.supervisor_code,
      old.commercial_phone, old.active, old.identity_verified, old.onboarding_status,
      old.source_name, old.source_system, 'identity_changed'
    );
  end if;
  return new;
end;
$$;

drop trigger if exists dim_colaboradores_archive_identity on public.dim_colaboradores;
create trigger dim_colaboradores_archive_identity
  before update on public.dim_colaboradores
  for each row execute function private.archive_dim_colaborador_identity_change();

with active_seller_supervisors as (
  select codusur,
         case when count(distinct nullif(btrim(codsupervisor), '')) = 1
              then min(nullif(btrim(codsupervisor), '')) end as supervisor_code
  from public.data_summary_current
  where ano = extract(year from now() at time zone 'America/Bahia')::integer
    and mes = extract(month from now() at time zone 'America/Bahia')::integer
  group by codusur
)
update public.commercial_contacts c
set supervisor_code = s.supervisor_code
from active_seller_supervisors s
where c.recipient_type = 'vendedor'
  and c.recipient_code = s.codusur
  and c.supervisor_code is distinct from s.supervisor_code;

insert into public.dim_colaboradores (
  recipient_type, recipient_code, recipient_name, cpf, branch_code,
  supervisor_code, commercial_phone, active, identity_verified,
  onboarding_status, source_name, source_system, created_at, updated_at
)
select c.recipient_type, c.recipient_code, c.recipient_name,
       case when c.recipient_type = 'vendedor' then v.cpf end,
       c.branch_code, c.supervisor_code, c.commercial_phone, c.active,
       c.identity_verified,
       case when c.active and (c.commercial_phone is null or not c.identity_verified)
            then 'pendente' else 'completo' end,
       c.source_name,
       case when c.recipient_type = 'promotor' then 'promotores_hierarchy' else 'evolution_sales' end,
       c.created_at, c.updated_at
from public.commercial_contacts c
left join public.dim_vendedores v
  on c.recipient_type = 'vendedor' and v.codigo = c.recipient_code
on conflict (recipient_type, recipient_code) do nothing;

create or replace function public.get_current_month_seller_roster()
returns table (
  recipient_code text,
  recipient_name text,
  cpf text,
  branch_code text,
  supervisor_code text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with current_sellers as (
    select s.codusur,
           sum(coalesce(s.vlvenda, 0)) as month_sales,
           string_agg(distinct nullif(btrim(s.filial), ''), ' / ' order by nullif(btrim(s.filial), '')) as branch_code,
           case when count(distinct nullif(btrim(s.codsupervisor), '')) = 1
                then min(nullif(btrim(s.codsupervisor), '')) end as supervisor_code
    from public.data_summary_current s
    where s.ano = extract(year from now() at time zone 'America/Bahia')::integer
      and s.mes = extract(month from now() at time zone 'America/Bahia')::integer
      and s.codusur ~ '^[0-9]+$'
      and ltrim(s.codusur, '0') not in ('', '53')
    group by s.codusur
    having sum(coalesce(s.vlvenda, 0)) > 0
  )
  select s.codusur, coalesce(nullif(btrim(v.nome), ''), s.codusur), v.cpf,
         s.branch_code, s.supervisor_code
  from current_sellers s
  join public.dim_vendedores v on v.codigo = s.codusur
  where upper(btrim(v.nome)) not in ('AMERICANAS', 'BALCAO', 'BALCÃO', 'BH')
    and upper(btrim(v.nome)) not like 'INATIV%';
$$;

revoke all on function public.get_current_month_seller_roster() from public, anon, authenticated;
grant execute on function public.get_current_month_seller_roster() to service_role;

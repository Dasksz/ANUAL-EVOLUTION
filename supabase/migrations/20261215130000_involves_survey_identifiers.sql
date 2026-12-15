-- Keep the previous links for review before replacing promoter identifiers with the values found in surveys.
create table public.commercial_involves_reconciliation (
  recipient_code text primary key, previous_code text, previous_relations jsonb not null,
  survey_code text, reconciled_at timestamptz not null default now()
);
alter table public.commercial_involves_reconciliation enable row level security;
revoke all on public.commercial_involves_reconciliation from anon, authenticated;
grant all on public.commercial_involves_reconciliation to service_role;

insert into public.commercial_involves_reconciliation(recipient_code,previous_code,previous_relations,survey_code)
select d.recipient_code,d.involves_code,
  coalesce((select jsonb_agg(to_jsonb(r)) from public.relacao_rota_involves r
    where r.tipo='promotor' and lower(btrim(r.cod_system))=lower(btrim(d.recipient_code))),'[]'::jsonb),
  (select upper(min(btrim(n.pesquisador))) from public.data_nota_perfeita n
    where upper(btrim(n.pesquisador))=upper(btrim(d.recipient_code)))
from public.dim_colaboradores d where d.recipient_type='promotor' and d.active;

update public.dim_colaboradores d set involves_code=null,updated_at=now()
from public.commercial_involves_reconciliation r where d.recipient_type='promotor' and d.recipient_code=r.recipient_code;
update public.dim_colaboradores d set involves_code=r.survey_code,updated_at=now()
from public.commercial_involves_reconciliation r where d.recipient_type='promotor' and d.recipient_code=r.recipient_code;
delete from public.relacao_rota_involves r using public.commercial_involves_reconciliation s
where r.tipo='promotor' and lower(btrim(r.cod_system))=lower(btrim(s.recipient_code));
insert into public.relacao_rota_involves(tipo,cod_system,cod_involves)
select 'promotor',recipient_code,survey_code from public.commercial_involves_reconciliation where survey_code is not null;

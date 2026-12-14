alter table public.dim_colaboradores
  add column if not exists manager_name text,
  add column if not exists coordinator_name text;

-- Populate CPF from the RH-synchronized employee register already held in Evolution.
-- Only unambiguous, current RH matches are applied; unmatched values remain as they are.
with rh_matches as (
  select d.recipient_type,
         d.recipient_code,
         max(nullif(regexp_replace(coalesce(r.cpf, ''), '\D', '', 'g'), '')) as cpf
  from public.dim_colaboradores d
  join public.n8n_auth_colaboradores r
    on r.origem_rh is true
   and (
     (d.recipient_type = 'promotor'
       and r.promotor_codigo = d.recipient_code
       and upper(r.funcao) like '%PROMOTOR%')
     or
     (d.recipient_type = 'vendedor'
       and upper(r.funcao) like '%VENDEDOR%'
       and upper(regexp_replace(translate(coalesce(r.nome, ''),
         'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç',
         'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'), '[^A-Z0-9]', '', 'g'))
       = upper(regexp_replace(translate(coalesce(d.recipient_name, ''),
         'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç',
         'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc'), '[^A-Z0-9]', '', 'g')))
   )
  where d.active
    and d.recipient_type in ('promotor', 'vendedor')
    and nullif(regexp_replace(coalesce(r.cpf, ''), '\D', '', 'g'), '') is not null
  group by d.recipient_type, d.recipient_code
  having count(distinct nullif(regexp_replace(coalesce(r.cpf, ''), '\D', '', 'g'), '')) = 1
)
update public.dim_colaboradores d
set cpf = r.cpf,
    updated_at = now()
from rh_matches r
where d.recipient_type = r.recipient_type
  and d.recipient_code = r.recipient_code
  and d.cpf is distinct from r.cpf;

-- The promoter hierarchy calls the manager fields cod_coord/nome_coord and
-- the coordinator fields cod_cocoord/nome_cocoord.
with hierarchy(recipient_code, manager_code, manager_name, coordinator_code, coordinator_name) as (
  values
    ('promotor1','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor10','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor11','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor12','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor13','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor14','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor15','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor16','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor17','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor18','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor2','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor3','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor3001','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor3002','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor3003','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor3004','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor3005','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor3006','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor3007','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor3009','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor3010','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promotor4','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor5','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor6','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor7','GERENTE MERCHAN','LEONIR','COORDENADOR 1','LEONARDO'),
    ('promotor9','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER'),
    ('promtor3008','GERENTE MERCHAN','LEONIR','COORDENADOR 2','WANDER')
)
update public.dim_colaboradores d
set manager_code = h.manager_code,
    manager_name = h.manager_name,
    coordinator_code = h.coordinator_code,
    coordinator_name = h.coordinator_name,
    supervisor_code = null,
    updated_at = now()
from hierarchy h
where d.recipient_type = 'promotor'
  and d.recipient_code = h.recipient_code;

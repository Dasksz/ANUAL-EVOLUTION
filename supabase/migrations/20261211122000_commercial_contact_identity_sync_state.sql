alter table public.commercial_contacts
    add column if not exists source_name text,
    add column if not exists identity_verified boolean not null default true;

update public.commercial_contacts c
set source_name = m.source_name,
    identity_verified = true
from public.commercial_contact_name_map m
where m.recipient_type = c.recipient_type
  and m.recipient_code = c.recipient_code
  and ((c.recipient_type = 'promotor' and m.source_system = 'promotores_hierarchy')
    or (c.recipient_type = 'vendedor' and m.source_system = 'evolution_sales'))
  and c.source_name is distinct from m.source_name;

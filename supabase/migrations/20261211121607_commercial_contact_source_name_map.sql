create table if not exists public.commercial_contact_name_map (
    recipient_type text not null check (recipient_type in ('promotor', 'vendedor')),
    recipient_code text not null,
    source_name text not null,
    full_name text not null,
    source_system text not null check (source_system in ('promotores_hierarchy', 'evolution_sales')),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint commercial_contact_name_map_pk primary key (recipient_type, recipient_code, source_name),
    constraint commercial_contact_name_map_contact_fk foreign key (recipient_type, recipient_code)
        references public.commercial_contacts (recipient_type, recipient_code) on delete cascade
);
comment on table public.commercial_contact_name_map is
    'Maps source-system names to full display names for shared commercial contacts in the Evolution project.';
alter table public.commercial_contact_name_map enable row level security;
revoke all on table public.commercial_contact_name_map from anon, authenticated;
grant all on table public.commercial_contact_name_map to service_role;
create index if not exists commercial_contact_name_map_source_lookup_idx
    on public.commercial_contact_name_map (source_system, recipient_code, source_name);

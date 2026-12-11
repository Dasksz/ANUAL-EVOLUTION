create table if not exists public.commercial_contacts (
    id uuid primary key default gen_random_uuid(),
    recipient_type text not null check (recipient_type in ('promotor', 'vendedor')),
    recipient_code text not null,
    recipient_name text not null,
    branch_code text,
    commercial_phone text check (
        commercial_phone is null
        or (
            left(commercial_phone, 1) = '+'
            and char_length(commercial_phone) between 11 and 16
            and commercial_phone !~ '[^0-9+]'
            and strpos(substr(commercial_phone, 2), '+') = 0
        )
    ),
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint commercial_contacts_type_code_key unique (recipient_type, recipient_code)
);

comment on table public.commercial_contacts is
    'Commercial contact numbers shared by the Promotores and Evolution systems; managed through the admin-checked Evolution Edge Function.';

alter table public.commercial_contacts enable row level security;
revoke all on table public.commercial_contacts from anon, authenticated;
grant all on table public.commercial_contacts to service_role;

create index if not exists commercial_contacts_active_type_name_idx
    on public.commercial_contacts (active, recipient_type, recipient_name);

alter table public.commercial_contacts
    drop constraint commercial_contacts_commercial_phone_check;

alter table public.commercial_contacts
    add constraint commercial_contacts_commercial_phone_check
    check (
        commercial_phone is null
        or (
            left(commercial_phone, 1) = '+'
            and char_length(commercial_phone) between 11 and 16
            and commercial_phone !~ '[^0-9+]'
            and strpos(substr(commercial_phone, 2), '+') = 0
        )
    );

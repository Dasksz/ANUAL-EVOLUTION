alter table public.dim_colaboradores add column uses_involves boolean;
update public.dim_colaboradores set uses_involves=true where nullif(btrim(involves_code),'') is not null;
update public.dim_colaboradores set onboarding_status=case
  when identity_verified and nullif(btrim(commercial_phone),'') is not null
    and (uses_involves=false or nullif(btrim(involves_code),'') is not null) then 'completo' else 'pendente' end
where active;
alter table public.dim_colaboradores add constraint dim_colaboradores_involves_choice
  check (uses_involves is distinct from false or nullif(btrim(involves_code),'') is null);

create or replace function private.clear_involves_choice_on_unlink() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.involves_code is distinct from new.involves_code and new.involves_code is null and new.uses_involves=true then
    new.uses_involves:=null;
    if new.active then new.onboarding_status:='pendente'; end if;
  end if;
  return new;
end $$;
create trigger commercial_involves_unlink before update of involves_code on public.dim_colaboradores
  for each row execute function private.clear_involves_choice_on_unlink();

alter function public.commercial_identity_finish(uuid,boolean) rename to commercial_identity_finish_base;
create function public.commercial_identity_finish(p_id uuid,p_cancel boolean default false) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare op public.commercial_identity_operations%rowtype; result jsonb; opted_out boolean; chosen boolean;
begin
  select * into op from public.commercial_identity_operations where id=p_id;
  if op.state='prepared' and op.action='save' and not p_cancel then
    -- An existing opt-out must be cleared before the base operation links a code.
    update public.dim_colaboradores set uses_involves=null
      where recipient_type=op.payload->>'type' and recipient_code=op.payload->>'code' and uses_involves=false;
  end if;
  result:=public.commercial_identity_finish_base(p_id,p_cancel);
  if op.state='prepared' and op.action='save' and result->>'state'='completed' then
    opted_out:=coalesce(op.payload->>'no_involves','false')='true';
    chosen:=case when opted_out then false when nullif(btrim(op.payload->>'involves'),'') is not null then true else null end;
    update public.dim_colaboradores set uses_involves=chosen,
      onboarding_status=case when identity_verified and nullif(btrim(commercial_phone),'') is not null
        and (chosen=false or chosen=true) then 'completo' else 'pendente' end
    where recipient_type=op.payload->>'type' and recipient_code=op.payload->>'code';
  end if;
  return result;
end $$;
revoke all on function public.commercial_identity_finish(uuid,boolean),public.commercial_identity_finish_base(uuid,boolean),
  private.clear_involves_choice_on_unlink() from public,anon,authenticated;
grant execute on function public.commercial_identity_finish(uuid,boolean),public.commercial_identity_finish_base(uuid,boolean) to service_role;

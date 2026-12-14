create table private.evolution_expense_manual_job (
 singleton boolean primary key default true check(singleton),
 id uuid not null,
 status text not null check(status in ('queued','running','done','failed')),
 requested_at timestamptz not null,
 started_at timestamptz,
 finished_at timestamptz
);
revoke all on private.evolution_expense_manual_job from public, anon, authenticated, service_role;
create function public.request_evolution_expense_sync() returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.evolution_expense_manual_job;
begin
 if auth.uid() is null or not coalesce(public.is_approved(),false) or not coalesce(public.is_admin(),false) then
   raise exception 'Acesso não autorizado' using errcode='42501';
 end if;
 perform pg_catalog.pg_advisory_xact_lock(19457821,241114);
 select * into j from private.evolution_expense_manual_job where singleton;
 if not found
 or (j.status='queued' and j.requested_at < now()-interval '5 minutes')
 or (j.status='running' and j.started_at < now()-interval '8 minutes')
 or (j.status in ('done','failed') and j.finished_at < now()-interval '15 seconds') then
   insert into private.evolution_expense_manual_job(singleton,id,status,requested_at)
   values(true,gen_random_uuid(),'queued',now())
   on conflict(singleton) do update set id=excluded.id,status=excluded.status,requested_at=excluded.requested_at,started_at=null,finished_at=null
   returning * into j;
 end if;
 return jsonb_build_object('id',j.id,'status',j.status);
end
$$;
create function public.get_evolution_expense_sync(p_id uuid) returns text language plpgsql security definer set search_path='' as $$
declare result text;
begin
 if auth.uid() is null or not coalesce(public.is_approved(),false) or not coalesce(public.is_admin(),false) then
   raise exception 'Acesso não autorizado' using errcode='42501';
 end if;
 select case when (status='queued' and requested_at < now()-interval '5 minutes') or (status='running' and started_at < now()-interval '8 minutes') then 'failed' else status end into result
 from private.evolution_expense_manual_job where singleton and id=p_id;
 return coalesce(result,'expired');
end
$$;
create function public.claim_evolution_expense_sync() returns uuid language sql security definer set search_path='' as $$
 update private.evolution_expense_manual_job set status='running',started_at=now()
 where singleton and status='queued' and requested_at >= now()-interval '5 minutes'
 returning id
$$;
create function public.finish_evolution_expense_sync(p_id uuid,p_success boolean) returns void language sql security definer set search_path='' as $$
 update private.evolution_expense_manual_job set status=case when p_success then 'done' else 'failed' end,finished_at=now()
 where singleton and id=p_id and status='running'
$$;
revoke all on function public.request_evolution_expense_sync(), public.get_evolution_expense_sync(uuid), public.claim_evolution_expense_sync(), public.finish_evolution_expense_sync(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function public.request_evolution_expense_sync(), public.get_evolution_expense_sync(uuid) to authenticated;
grant execute on function public.claim_evolution_expense_sync(), public.finish_evolution_expense_sync(uuid,boolean) to service_role;

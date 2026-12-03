-- Scoped targets for slides 1 and 2. Reuse the same single-month allocation
-- engine as Metas, without fetching or aggregating the annual series.
CREATE OR REPLACE FUNCTION public.get_closing_presentation_targets(
  p_ano integer, p_mes integer, p_filial text, p_supervisores text[] DEFAULT '{}'::text[]
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
SET statement_timeout='45s'
AS $function$
DECLARE
  base_filters jsonb;
  branch_targets jsonb;
  supervisor_targets jsonb := '[]'::jsonb;
BEGIN
  PERFORM private.evolution_assert_approved();
  IF p_ano IS NULL OR p_ano NOT BETWEEN 2000 AND 2100 OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12
     OR p_filial IS NULL OR p_filial !~ '^[[:alnum:]_-]{1,12}$'
     OR coalesce(cardinality(p_supervisores),0) > 64 THEN
    RAISE EXCEPTION 'Recorte de metas inválido' USING ERRCODE='22023';
  END IF;
  PERFORM private.evolution_sync_meta_period(p_ano,p_mes);
  base_filters := jsonb_build_object('all_metrics',true,'p_filial',ARRAY[p_filial]);
  branch_targets := private.evolution_dashboard_targets_official(p_ano,p_mes,base_filters);
  IF coalesce(cardinality(p_supervisores),0)>0 THEN
    supervisor_targets := private.evolution_dashboard_targets_official(
      p_ano,p_mes,base_filters || jsonb_build_object('p_supervisor',p_supervisores));
  END IF;
  RETURN jsonb_build_object(
    'branch', coalesce((SELECT jsonb_agg(t) FROM jsonb_array_elements(branch_targets) t WHERE t->>'nivel'='empresa'), '[]'::jsonb),
    'supervisors', coalesce((SELECT jsonb_agg(t) FROM jsonb_array_elements(supervisor_targets) t WHERE t->>'nivel'='supervisor'), '[]'::jsonb)
  );
END
$function$;

REVOKE ALL ON FUNCTION public.get_closing_presentation_targets(integer,integer,text,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_closing_presentation_targets(integer,integer,text,text[]) TO authenticated;
NOTIFY pgrst, 'reload schema';

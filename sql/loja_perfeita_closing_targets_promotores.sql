-- Apply to PROMOTORES first. Separate endpoint so the old closing remains usable.
CREATE OR REPLACE FUNCTION public.loja_perfeita_closing_source_v2(p_codes text[], p_ano integer, p_mes integer, p_token text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF p_token IS NULL OR length(p_token)<>64 OR
 (SELECT token_hash FROM private.planning_financial_bridge_config WHERE id=true)
 IS DISTINCT FROM encode(sha256(convert_to(p_token,'UTF8')),'hex')
 THEN RAISE EXCEPTION 'Acesso não autorizado' USING ERRCODE='42501'; END IF;
 IF p_codes IS NULL OR cardinality(p_codes)>5000 OR p_ano IS NULL OR p_ano NOT BETWEEN 2000 AND 2100 OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12
 OR EXISTS(SELECT 1 FROM unnest(p_codes) c WHERE c IS NULL OR c!~'^[0-9]{1,20}$')
 THEN RAISE EXCEPTION 'Recorte inválido' USING ERRCODE='22023'; END IF;

 WITH hierarchy AS MATERIALIZED (
   SELECT DISTINCT lower(btrim(cod_promotor)) owner,
     nullif(btrim(nome_promotor),'') name, nullif(upper(btrim(nome_cocoord)),'') cocood
   FROM public.data_hierarchy WHERE nullif(btrim(cod_promotor),'') IS NOT NULL
 ), wallets AS MATERIALIZED (
   SELECT DISTINCT coalesce(nullif(ltrim(btrim(client_code),'0'),''),'0') code,
     lower(btrim(promoter_code)) owner
   FROM public.data_client_promoters WHERE btrim(client_code) ~ '^[0-9]{1,20}$'
 ), assignments AS (
   SELECT code,jsonb_agg(DISTINCT h.cocood ORDER BY h.cocood) FILTER(WHERE h.cocood IS NOT NULL) names
   FROM wallets w JOIN hierarchy h USING(owner) WHERE code=ANY(p_codes) GROUP BY code
 ), targets AS (
   SELECT lower(btrim(promotor_code)) owner, nullif(ltrim(btrim(cod_vendedor),'0'),'') seller,
     sum(valor_meta) audits, null::numeric perfect
   FROM public.data_metas_pesquisas WHERE ano=p_ano AND mes=p_mes GROUP BY 1,2
   UNION ALL
   SELECT lower(btrim(promotor_code)),nullif(ltrim(btrim(cod_vendedor),'0'),''),
     null::numeric,sum(valor_meta)
   FROM public.data_metas_loja_perfeita WHERE ano=p_ano AND mes=p_mes GROUP BY 1,2
 ), owners AS (
   SELECT owner,seller,sum(audits) audits,sum(perfect) perfect FROM targets
   WHERE nullif(owner,'') IS NOT NULL OR seller IS NOT NULL GROUP BY 1,2
 )
 SELECT jsonb_build_object(
   'assignments',coalesce((SELECT jsonb_object_agg(code,names) FILTER(WHERE names IS NOT NULL) FROM assignments),'{}'::jsonb),
   'targets',coalesce((SELECT jsonb_agg(jsonb_build_object(
     'owner',o.owner,'seller',o.seller,'audits',o.audits,'perfect',o.perfect,
     'names',coalesce((SELECT jsonb_agg(DISTINCT h.name) FILTER(WHERE h.name IS NOT NULL) FROM hierarchy h WHERE h.owner=o.owner AND o.seller IS NULL),'[]'::jsonb),
     'cocoords',coalesce((SELECT jsonb_agg(DISTINCT h.cocood) FILTER(WHERE h.cocood IS NOT NULL) FROM hierarchy h WHERE h.owner=o.owner AND o.seller IS NULL),'[]'::jsonb),
     'clients',coalesce((SELECT jsonb_agg(w.code ORDER BY w.code) FROM wallets w WHERE w.owner=o.owner AND o.seller IS NULL),'[]'::jsonb)
   )) FROM owners o),'[]'::jsonb)
 ) INTO result;
 RETURN result;
END;$$;
REVOKE ALL ON FUNCTION public.loja_perfeita_closing_source_v2(text[],integer,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.loja_perfeita_closing_source_v2(text[],integer,integer,text) TO anon,authenticated;
NOTIFY pgrst, 'reload schema';

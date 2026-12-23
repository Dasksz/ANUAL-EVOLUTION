BEGIN;
SET LOCAL request.jwt.claims='{"sub":"c22e17d7-7bf8-4471-9c47-505fd961c79c","role":"authenticated"}';
SET LOCAL ROLE authenticated;
DO $test$
DECLARE old_all jsonb; new_all jsonb; scoped jsonb; no_match jsonb; detail jsonb; r jsonb;
BEGIN
 old_all:=public.get_commercial_health_month_v2('2026-12','all');
 new_all:=public.get_commercial_health_month_v3('2026-12','all','all');
 IF old_all-'calculatedAt' IS DISTINCT FROM new_all-'calculatedAt'-'category'-'availableCategories' THEN RAISE EXCEPTION 'Unfiltered parity failed';END IF;
 scoped:=public.get_commercial_health_month_v3('2026-12','foods','TODDY');
 no_match:=public.get_commercial_health_month_v3('2026-12','salty','TODDY');
 IF scoped->>'category'<>'TODDY' OR scoped->>'supplier'<>'foods' OR jsonb_array_length(scoped->'rows')=0 OR jsonb_array_length(no_match->'rows')<>0 THEN RAISE EXCEPTION 'Category intersection failed';END IF;
 r:=scoped->'rows'->0;
 detail:=public.get_commercial_health_mix_month_v3(r->>'code','2026-12',NULL,'foods','TODDY');
 IF (detail->>'historicalAverage')::numeric IS DISTINCT FROM (r->>'mixHistorical')::numeric OR (detail->>'previousAverage')::numeric IS DISTINCT FROM (r->>'mixPrevious')::numeric THEN RAISE EXCEPTION 'Mix detail mismatch';END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(detail->'skus') k WHERE NOT EXISTS(SELECT 1 FROM public.dim_produtos d WHERE d.codigo=k->>'code' AND d.categoria_produto='TODDY')) THEN RAISE EXCEPTION 'Out-of-scope SKU';END IF;
END $test$;
SELECT 'category intersection, baseline parity and mix parity verified' AS status;
ROLLBACK;

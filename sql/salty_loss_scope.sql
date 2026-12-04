DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.get_closing_presentation_data(text,text)'::regprocedure)) <> 'c74d75b17d1615a4cc6ea9da237d2d2c' THEN RAISE EXCEPTION 'Rebase Salty loss migration for public.get_closing_presentation_data(text,text)'; END IF;
  IF md5(pg_get_functiondef('public.get_main_dashboard_data(text[],text[],text[],text[],text[],text,text,text[],text[],text[],text[])'::regprocedure)) <> '7ada5b1e72caad6a0db167edfa463064' THEN RAISE EXCEPTION 'Rebase Salty loss migration for public.get_main_dashboard_data(text[],text[],text[],text[],text[],text,text,text[],text[],text[],text[])'; END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_closing_presentation_data(p_ano text DEFAULT NULL::text, p_mes text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET work_mem TO '24MB'
AS $function$
DECLARE
    v_result JSON;
    v_target_year int;
    v_target_month int;
    v_target_date date;
    
    v_prev_q1_year int; v_prev_q1_month int;
    v_prev_q2_year int; v_prev_q2_month int;
    v_prev_q3_year int; v_prev_q3_month int;
    
    v_prev_year_year int; v_prev_year_month int;
BEGIN
    PERFORM private.evolution_assert_approved();
    -- Determine target period if not provided
    IF p_ano IS NULL OR p_mes IS NULL THEN
        SELECT ano, mes INTO v_target_year, v_target_month
        FROM public.data_summary_current
        ORDER BY ano DESC, mes DESC
        LIMIT 1;
    ELSE
        v_target_year := p_ano::int;
        v_target_month := p_mes::int;
    END IF;

    -- If still null, return empty
    IF v_target_year IS NULL THEN
        RETURN '{}'::json;
    END IF;
    
    v_target_date := make_date(v_target_year, v_target_month, 1);
    
    -- Calculate previous 3 months for quarterly average
    v_prev_q1_year := EXTRACT(YEAR FROM v_target_date - INTERVAL '1 month')::int;
    v_prev_q1_month := EXTRACT(MONTH FROM v_target_date - INTERVAL '1 month')::int;
    
    v_prev_q2_year := EXTRACT(YEAR FROM v_target_date - INTERVAL '2 months')::int;
    v_prev_q2_month := EXTRACT(MONTH FROM v_target_date - INTERVAL '2 months')::int;
    
    v_prev_q3_year := EXTRACT(YEAR FROM v_target_date - INTERVAL '3 months')::int;
    v_prev_q3_month := EXTRACT(MONTH FROM v_target_date - INTERVAL '3 months')::int;

    -- Calculate previous year (-12 months)
    v_prev_year_year := v_target_year - 1;
    v_prev_year_month := v_target_month;

    -- We use dynamic SQL for extremely fast execution plan caching via CTEs
    EXECUTE $dyn$
    WITH base_data AS MATERIALIZED (
        SELECT
            ds.codcli COLLATE "C" AS codcli,
            ds.filial COLLATE "C" AS filial,
            ds.codusur COLLATE "C" AS codusur,
            ds.codsupervisor COLLATE "C" AS codsupervisor,
            ds.ano,
            ds.mes,
            ds.vlvenda,
            ds.peso,
            ds.tipovenda,
            ds.codfor
        , ds.categoria_produto,
            ds.devolucao,
            ds.bonificacao
        FROM public.data_summary_current ds
        WHERE (ds.ano, ds.mes) IN ( ($1, $2), ($3, $4), ($5, $6), ($7, $8), ($9, $10) )
    ),
    classified_data AS MATERIALIZED (
        SELECT
            b.codcli,
            b.filial,
            b.codusur,
            b.codsupervisor,
            b.ano,
            b.mes,
            b.vlvenda,
            b.peso,
            b.tipovenda,
            b.devolucao,
            CASE WHEN b.tipovenda = '11' THEN b.bonificacao ELSE 0 END as bonificacao,
            CASE WHEN b.tipovenda = '5' AND LTRIM(b.codfor::text, '0') IN ('707','708','752') THEN b.bonificacao ELSE 0 END as perdas,
            CASE 
                WHEN LTRIM(b.codfor::text, '0') IN ('707', '708', '752') THEN 'Salty'
                WHEN LTRIM(b.codfor::text, '0') ~ '^1119($|_)' THEN 'Foods'
                ELSE 'Outros'
            END as line_group
        FROM base_data b
    ),

    grouped_pos AS MATERIALIZED (
        SELECT
            codusur,
            codcli,
            ano,
            mes,
            SUM(vlvenda) as sum_vlvenda,
            SUM(CASE WHEN line_group = 'Salty' THEN vlvenda ELSE 0 END) as sum_vlvenda_salty,
            SUM(CASE WHEN line_group = 'Foods' THEN vlvenda ELSE 0 END) as sum_vlvenda_foods
        FROM classified_data
        GROUP BY codusur, codcli, ano, mes
    ),

    -- Closing KPI: use the same rule as the main dashboard. Sum eligible
    -- sales and returns by PDV/month at the selected scope before testing R$1.
    closing_kpi_monthly_clients AS (
        SELECT ano, mes, filial, line_group, codcli, GROUPING(filial, line_group) as scope
        FROM classified_data
        WHERE tipovenda NOT IN ('5','11') AND codcli IS NOT NULL
        GROUP BY ano, mes, codcli, GROUPING SETS ((), (line_group), (filial), (filial, line_group))
        HAVING SUM(vlvenda) >= 1
    ),
    closing_kpi_pos AS MATERIALIZED (
        SELECT scope, filial, line_group,
            COUNT(*) FILTER (WHERE (ano,mes) = ($1,$2)) AS pos_atual,
            COUNT(*) FILTER (WHERE (ano,mes) IN (($5,$6),($7,$8),($9,$10))) / 3.0 AS pos_trim,
            COUNT(*) FILTER (WHERE (ano,mes) = ($3,$4)) AS pos_ant
        FROM closing_kpi_monthly_clients
        GROUP BY scope, filial, line_group
    ),

    -- AGGREGATES GLOBALS
    agg_global AS (
        SELECT
            'Geral' as group_name,
            'Global' as dimension,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 AND tipovenda NOT IN ('5', '11') AND line_group IN ('Salty','Foods')
           THEN peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10)) AND tipovenda NOT IN ('5', '11') AND line_group IN ('Salty','Foods')
           THEN peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 AND tipovenda NOT IN ('5', '11') AND line_group IN ('Salty','Foods')
           THEN peso ELSE 0 END) as ton_ant,
            COALESCE((SELECT k.pos_atual FROM closing_kpi_pos k WHERE k.scope = 3), 0) as pos_atual,
            COALESCE((SELECT k.pos_trim FROM closing_kpi_pos k WHERE k.scope = 3), 0) as pos_trim,
            COALESCE((SELECT k.pos_ant FROM closing_kpi_pos k WHERE k.scope = 3), 0) as pos_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN devolucao ELSE 0 END) as dev_atual,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN bonificacao ELSE 0 END) as bonificacao_atual,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN devolucao ELSE 0 END) as dev_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN devolucao ELSE 0 END) / 3.0 as dev_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN bonificacao ELSE 0 END) as bonificacao_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN bonificacao ELSE 0 END) / 3.0 as bonificacao_trim,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN perdas ELSE 0 END) as perdas_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN perdas ELSE 0 END) / 3.0 as perdas_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN perdas ELSE 0 END) as perdas_ant
        FROM classified_data
        UNION ALL
        SELECT
            line_group as group_name,
            'Global' as dimension,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 AND tipovenda NOT IN ('5', '11')
           THEN peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10)) AND tipovenda NOT IN ('5', '11')
           THEN peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 AND tipovenda NOT IN ('5', '11')
           THEN peso ELSE 0 END) as ton_ant,
            COALESCE((SELECT k.pos_atual FROM closing_kpi_pos k WHERE k.scope = 2 AND k.line_group = classified_data.line_group), 0) as pos_atual,
            COALESCE((SELECT k.pos_trim FROM closing_kpi_pos k WHERE k.scope = 2 AND k.line_group = classified_data.line_group), 0) as pos_trim,
            COALESCE((SELECT k.pos_ant FROM closing_kpi_pos k WHERE k.scope = 2 AND k.line_group = classified_data.line_group), 0) as pos_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN devolucao ELSE 0 END) as dev_atual,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN bonificacao ELSE 0 END) as bonificacao_atual,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN devolucao ELSE 0 END) as dev_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN devolucao ELSE 0 END) / 3.0 as dev_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN bonificacao ELSE 0 END) as bonificacao_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN bonificacao ELSE 0 END) / 3.0 as bonificacao_trim,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN perdas ELSE 0 END) as perdas_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN perdas ELSE 0 END) / 3.0 as perdas_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN perdas ELSE 0 END) as perdas_ant
        FROM classified_data
        WHERE line_group IN ('Salty','Foods')
        GROUP BY line_group
    ),

    -- AGGREGATES PER FILIAL
    agg_filial AS (
        SELECT
            'Geral' as group_name,
            filial as dimension,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 AND tipovenda NOT IN ('5', '11') AND line_group IN ('Salty','Foods')
           THEN peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10)) AND tipovenda NOT IN ('5', '11') AND line_group IN ('Salty','Foods')
           THEN peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 AND tipovenda NOT IN ('5', '11') AND line_group IN ('Salty','Foods')
           THEN peso ELSE 0 END) as ton_ant,
            COALESCE((SELECT k.pos_atual FROM closing_kpi_pos k WHERE k.scope = 1 AND k.filial IS NOT DISTINCT FROM classified_data.filial), 0) as pos_atual,
            COALESCE((SELECT k.pos_trim FROM closing_kpi_pos k WHERE k.scope = 1 AND k.filial IS NOT DISTINCT FROM classified_data.filial), 0) as pos_trim,
            COALESCE((SELECT k.pos_ant FROM closing_kpi_pos k WHERE k.scope = 1 AND k.filial IS NOT DISTINCT FROM classified_data.filial), 0) as pos_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN devolucao ELSE 0 END) as dev_atual,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN bonificacao ELSE 0 END) as bonificacao_atual,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN devolucao ELSE 0 END) as dev_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN devolucao ELSE 0 END) / 3.0 as dev_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN bonificacao ELSE 0 END) as bonificacao_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN bonificacao ELSE 0 END) / 3.0 as bonificacao_trim,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN perdas ELSE 0 END) as perdas_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN perdas ELSE 0 END) / 3.0 as perdas_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN perdas ELSE 0 END) as perdas_ant
        FROM classified_data
        GROUP BY filial
        UNION ALL
        SELECT
            line_group as group_name,
            filial as dimension,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 AND tipovenda NOT IN ('5', '11')
           THEN peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10)) AND tipovenda NOT IN ('5', '11')
           THEN peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 AND tipovenda NOT IN ('5', '11')
           THEN peso ELSE 0 END) as ton_ant,
            COALESCE((SELECT k.pos_atual FROM closing_kpi_pos k WHERE k.scope = 0 AND k.filial IS NOT DISTINCT FROM classified_data.filial AND k.line_group = classified_data.line_group), 0) as pos_atual,
            COALESCE((SELECT k.pos_trim FROM closing_kpi_pos k WHERE k.scope = 0 AND k.filial IS NOT DISTINCT FROM classified_data.filial AND k.line_group = classified_data.line_group), 0) as pos_trim,
            COALESCE((SELECT k.pos_ant FROM closing_kpi_pos k WHERE k.scope = 0 AND k.filial IS NOT DISTINCT FROM classified_data.filial AND k.line_group = classified_data.line_group), 0) as pos_ant,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN devolucao ELSE 0 END) as dev_atual,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN bonificacao ELSE 0 END) as bonificacao_atual,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN devolucao ELSE 0 END) as dev_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN devolucao ELSE 0 END) / 3.0 as dev_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN bonificacao ELSE 0 END) as bonificacao_ant,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN bonificacao ELSE 0 END) / 3.0 as bonificacao_trim,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN perdas ELSE 0 END) as perdas_atual,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN perdas ELSE 0 END) / 3.0 as perdas_trim,
            SUM(CASE WHEN ano = $3 AND mes = $4 THEN perdas ELSE 0 END) as perdas_ant
        FROM classified_data
        WHERE line_group IN ('Salty','Foods')
        GROUP BY filial, line_group
    ),

    -- AGGREGATES PER SUPERVISOR
    agg_supervisor AS (
        SELECT
            'Geral' as group_name,
            c.filial as filial, c.codsupervisor as codsupervisor,
            c.filial || ' - ' || COALESCE(
                CASE 
                    WHEN MAX(ds.nome) ILIKE 'SV %' OR MAX(ds.nome) ILIKE 'SV_%' 
                    THEN SPLIT_PART(REPLACE(MAX(ds.nome), '_', ' '), ' ', 1) || ' ' || SPLIT_PART(REPLACE(MAX(ds.nome), '_', ' '), ' ', 2)
                    ELSE SPLIT_PART(MAX(ds.nome), ' ', 1) 
                END, 
                c.codsupervisor
            ) as dimension,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10) THEN c.vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.tipovenda NOT IN ('5', '11') AND c.line_group IN ('Salty','Foods') THEN c.peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.tipovenda NOT IN ('5', '11') AND c.line_group IN ('Salty','Foods') THEN c.peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.tipovenda NOT IN ('5', '11') AND c.line_group IN ('Salty','Foods') THEN c.peso ELSE 0 END) as ton_ant,
            COUNT(DISTINCT CASE WHEN c.ano = $1 AND c.mes = $2 AND c.vlvenda >= 1 THEN c.codcli END) as pos_atual,
            (COUNT(DISTINCT CASE WHEN c.ano = $5 AND c.mes = $6 AND c.vlvenda >= 1 THEN c.codcli END) + COUNT(DISTINCT CASE WHEN c.ano = $7 AND c.mes = $8 AND c.vlvenda >= 1 THEN c.codcli END) + COUNT(DISTINCT CASE WHEN c.ano = $9 AND c.mes = $10 AND c.vlvenda >= 1 THEN c.codcli END)) / 3.0 as pos_trim,
            COUNT(DISTINCT CASE WHEN c.ano = $3 AND c.mes = $4 AND c.vlvenda >= 1 THEN c.codcli END) as pos_ant
        FROM classified_data c
        LEFT JOIN dim_supervisores ds ON c.codsupervisor = ds.codigo
        GROUP BY c.filial, c.codsupervisor
        HAVING SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.vlvenda ELSE 0 END) > 0
        UNION ALL
        SELECT
            c.line_group as group_name,
            c.filial as filial, c.codsupervisor as codsupervisor,
            c.filial || ' - ' || COALESCE(
                CASE 
                    WHEN MAX(ds.nome) ILIKE 'SV %' OR MAX(ds.nome) ILIKE 'SV_%' 
                    THEN SPLIT_PART(REPLACE(MAX(ds.nome), '_', ' '), ' ', 1) || ' ' || SPLIT_PART(REPLACE(MAX(ds.nome), '_', ' '), ' ', 2)
                    ELSE SPLIT_PART(MAX(ds.nome), ' ', 1) 
                END, 
                c.codsupervisor
            ) as dimension,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10) THEN c.vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) as ton_ant,
            COUNT(DISTINCT CASE WHEN c.ano = $1 AND c.mes = $2 AND c.vlvenda >= 1 THEN c.codcli END) as pos_atual,
            (COUNT(DISTINCT CASE WHEN c.ano = $5 AND c.mes = $6 AND c.vlvenda >= 1 THEN c.codcli END) + COUNT(DISTINCT CASE WHEN c.ano = $7 AND c.mes = $8 AND c.vlvenda >= 1 THEN c.codcli END) + COUNT(DISTINCT CASE WHEN c.ano = $9 AND c.mes = $10 AND c.vlvenda >= 1 THEN c.codcli END)) / 3.0 as pos_trim,
            COUNT(DISTINCT CASE WHEN c.ano = $3 AND c.mes = $4 AND c.vlvenda >= 1 THEN c.codcli END) as pos_ant
        FROM classified_data c
        LEFT JOIN dim_supervisores ds ON c.codsupervisor = ds.codigo
        WHERE c.line_group IN ('Salty','Foods')
        GROUP BY c.filial, c.codsupervisor, c.line_group
        HAVING SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.vlvenda ELSE 0 END) > 0
    ),

    -- REDES AGGREGATION
    agg_redes AS (
         SELECT
            'Geral' as group_name,
            'Rede: ' || dc.ramo as dimension,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10) THEN c.vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) as ton_ant,
            COUNT(DISTINCT CASE WHEN c.ano = $1 AND c.mes = $2 AND c.vlvenda >= 1 THEN c.codcli END) as pos_atual,
            (COUNT(DISTINCT CASE WHEN c.ano = $5 AND c.mes = $6 AND c.vlvenda >= 1 THEN c.codcli END) + COUNT(DISTINCT CASE WHEN c.ano = $7 AND c.mes = $8 AND c.vlvenda >= 1 THEN c.codcli END) + COUNT(DISTINCT CASE WHEN c.ano = $9 AND c.mes = $10 AND c.vlvenda >= 1 THEN c.codcli END)) / 3.0 as pos_trim,
            COUNT(DISTINCT CASE WHEN c.ano = $3 AND c.mes = $4 AND c.vlvenda >= 1 THEN c.codcli END) as pos_ant
        FROM classified_data c
        INNER JOIN data_clients dc ON c.codcli = dc.codigo_cliente
        WHERE dc.ramo IS NOT NULL AND dc.ramo != ''
        GROUP BY dc.ramo
    ),

    -- TOP VENDEDORES WITH FULL BREAKDOWN
    top_vendedores_base AS (
        SELECT
            COALESCE(SPLIT_PART(MAX(dv.nome), ' ', 1), c.codusur) as vendedor,
            MAX(c.codsupervisor) as codsupervisor,
            COALESCE(
                CASE 
                    WHEN MAX(ds.nome) ILIKE 'SV %' OR MAX(ds.nome) ILIKE 'SV_%' 
                    THEN SPLIT_PART(REPLACE(MAX(ds.nome), '_', ' '), ' ', 1) || ' ' || SPLIT_PART(REPLACE(MAX(ds.nome), '_', ' '), ' ', 2)
                    ELSE SPLIT_PART(MAX(ds.nome), ' ', 1) 
                END, 
                MAX(c.codsupervisor)
            ) as supervisor_nome,
            c.codusur,
            
            -- GERAL
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10) THEN c.vlvenda ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.vlvenda ELSE 0 END) as fat_ant,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.tipovenda NOT IN ('5', '11') THEN c.peso ELSE 0 END) as ton_ant,
            
            -- SALTY
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.line_group = 'Salty' THEN c.vlvenda ELSE 0 END) as fat_atual_salty,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.line_group = 'Salty' THEN c.vlvenda ELSE 0 END) / 3.0 as fat_trim_salty,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.line_group = 'Salty' THEN c.vlvenda ELSE 0 END) as fat_ant_salty,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.tipovenda NOT IN ('5', '11') AND c.line_group = 'Salty' THEN c.peso ELSE 0 END) as ton_atual_salty,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.tipovenda NOT IN ('5', '11') AND c.line_group = 'Salty' THEN c.peso ELSE 0 END) / 3.0 as ton_trim_salty,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.tipovenda NOT IN ('5', '11') AND c.line_group = 'Salty' THEN c.peso ELSE 0 END) as ton_ant_salty,

            -- FOODS
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.line_group = 'Foods' THEN c.vlvenda ELSE 0 END) as fat_atual_foods,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.line_group = 'Foods' THEN c.vlvenda ELSE 0 END) / 3.0 as fat_trim_foods,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.line_group = 'Foods' THEN c.vlvenda ELSE 0 END) as fat_ant_foods,
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 AND c.tipovenda NOT IN ('5', '11') AND c.line_group = 'Foods' THEN c.peso ELSE 0 END) as ton_atual_foods,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) AND c.tipovenda NOT IN ('5', '11') AND c.line_group = 'Foods' THEN c.peso ELSE 0 END) / 3.0 as ton_trim_foods,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 AND c.tipovenda NOT IN ('5', '11') AND c.line_group = 'Foods' THEN c.peso ELSE 0 END) as ton_ant_foods,

            -- DEVOLUCAO E BONIFICACAO
            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.devolucao ELSE 0 END) as dev_atual,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) THEN c.devolucao ELSE 0 END) / 3.0 as dev_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.devolucao ELSE 0 END) as dev_ant,

            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.bonificacao ELSE 0 END) as bon_atual,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) THEN c.bonificacao ELSE 0 END) / 3.0 as bon_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.bonificacao ELSE 0 END) as bon_ant,

            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.perdas ELSE 0 END) as per_atual,
            SUM(CASE WHEN ((c.ano = $5 AND c.mes = $6) OR (c.ano = $7 AND c.mes = $8) OR (c.ano = $9 AND c.mes = $10)) THEN c.perdas ELSE 0 END) / 3.0 as per_trim,
            SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.perdas ELSE 0 END) as per_ant,

            SUM(CASE WHEN c.ano = $1 AND c.mes = $2 THEN c.vlvenda ELSE 0 END) - SUM(CASE WHEN c.ano = $3 AND c.mes = $4 THEN c.vlvenda ELSE 0 END) as var_abs
        FROM classified_data c
        LEFT JOIN dim_vendedores dv ON c.codusur = dv.codigo
        LEFT JOIN dim_supervisores ds ON c.codsupervisor = ds.codigo
        WHERE c.codusur IS NOT NULL AND c.codusur != ''
          AND c.codsupervisor != '8'
          AND c.codusur NOT ILIKE 'INAT_%'
          AND c.codusur NOT ILIKE '%BALCÃO%'
          AND c.codusur NOT ILIKE '%VENDAS DIRETAS%'
        GROUP BY c.codusur, c.codsupervisor
    ),
    
    top_vendedores_pos AS (
        SELECT 
            codusur,
            COUNT(CASE WHEN ano = $1 AND mes = $2 AND sum_vlvenda >= 1 THEN 1 END) as pos_atual,
            (COUNT(CASE WHEN ano = $5 AND mes = $6 AND sum_vlvenda >= 1 THEN 1 END) + COUNT(CASE WHEN ano = $7 AND mes = $8 AND sum_vlvenda >= 1 THEN 1 END) + COUNT(CASE WHEN ano = $9 AND mes = $10 AND sum_vlvenda >= 1 THEN 1 END)) / 3.0 as pos_trim,
            COUNT(CASE WHEN ano = $3 AND mes = $4 AND sum_vlvenda >= 1 THEN 1 END) as pos_ant,

            COUNT(CASE WHEN ano = $1 AND mes = $2 AND sum_vlvenda_salty >= 1 THEN 1 END) as pos_atual_salty,
            (COUNT(CASE WHEN ano = $5 AND mes = $6 AND sum_vlvenda_salty >= 1 THEN 1 END) + COUNT(CASE WHEN ano = $7 AND mes = $8 AND sum_vlvenda_salty >= 1 THEN 1 END) + COUNT(CASE WHEN ano = $9 AND mes = $10 AND sum_vlvenda_salty >= 1 THEN 1 END)) / 3.0 as pos_trim_salty,
            COUNT(CASE WHEN ano = $3 AND mes = $4 AND sum_vlvenda_salty >= 1 THEN 1 END) as pos_ant_salty,

            COUNT(CASE WHEN ano = $1 AND mes = $2 AND sum_vlvenda_foods >= 1 THEN 1 END) as pos_atual_foods,
            (COUNT(CASE WHEN ano = $5 AND mes = $6 AND sum_vlvenda_foods >= 1 THEN 1 END) + COUNT(CASE WHEN ano = $7 AND mes = $8 AND sum_vlvenda_foods >= 1 THEN 1 END) + COUNT(CASE WHEN ano = $9 AND mes = $10 AND sum_vlvenda_foods >= 1 THEN 1 END)) / 3.0 as pos_trim_foods,
            COUNT(CASE WHEN ano = $3 AND mes = $4 AND sum_vlvenda_foods >= 1 THEN 1 END) as pos_ant_foods
        FROM grouped_pos
        GROUP BY codusur
    ),
    
    top_vendedores AS (
        SELECT 
            b.codusur, b.vendedor, b.codsupervisor, b.supervisor_nome,
            b.fat_atual, b.fat_trim, b.fat_ant, b.ton_atual, b.ton_trim, b.ton_ant,
            b.fat_atual_salty, b.fat_trim_salty, b.fat_ant_salty, b.ton_atual_salty, b.ton_trim_salty, b.ton_ant_salty,
            b.fat_atual_foods, b.fat_trim_foods, b.fat_ant_foods, b.ton_atual_foods, b.ton_trim_foods, b.ton_ant_foods, b.var_abs, b.dev_atual, b.dev_trim, b.dev_ant, b.bon_atual, b.bon_trim, b.bon_ant, b.per_atual, b.per_trim, b.per_ant,
            COALESCE(p.pos_atual, 0) as pos_atual, COALESCE(p.pos_trim, 0) as pos_trim, COALESCE(p.pos_ant, 0) as pos_ant,
            COALESCE(p.pos_atual_salty, 0) as pos_atual_salty, COALESCE(p.pos_trim_salty, 0) as pos_trim_salty, COALESCE(p.pos_ant_salty, 0) as pos_ant_salty,
            COALESCE(p.pos_atual_foods, 0) as pos_atual_foods, COALESCE(p.pos_trim_foods, 0) as pos_trim_foods, COALESCE(p.pos_ant_foods, 0) as pos_ant_foods
        FROM top_vendedores_base b
        LEFT JOIN top_vendedores_pos p ON b.codusur = p.codusur
        WHERE ltrim(b.codusur::text, '0') <> '190'
    ),

    -- CATEGORIAS
    agg_categorias AS (
        SELECT
            b.filial,
            CASE
                WHEN b.categoria_produto = 'TODDY' THEN 'TODDY'
                WHEN b.categoria_produto = 'TODDYNHO' THEN 'TODDYNHO'
                WHEN b.categoria_produto ILIKE '%SKINY%' THEN 'SKINY'
                WHEN b.categoria_produto ILIKE '%CHEETOS%' THEN 'CHEETOS'
                WHEN b.categoria_produto ILIKE '%FANDANGOS%' THEN 'FANDANGOS'
                WHEN b.categoria_produto ILIKE '%DORITOS%' THEN 'DORITOS'
                WHEN b.categoria_produto ILIKE '%CEBOLITOS%' THEN 'CEBOLITOS'
                WHEN b.categoria_produto ILIKE '%RUFFLES%' THEN 'RUFFLES'
                WHEN b.categoria_produto ILIKE '%QUAKER%' THEN 'QUAKER'
                WHEN b.categoria_produto ILIKE '%KEROCOCO%' THEN 'KEROCOCO'
                ELSE NULL
            END as cat_name,
            SUM(CASE WHEN b.ano = $1 AND b.mes = $2 THEN b.vlvenda ELSE 0 END) as fat_atual,
            SUM(CASE WHEN (b.ano = $5 AND b.mes = $6) OR (b.ano = $7 AND b.mes = $8) OR (b.ano = $9 AND b.mes = $10) THEN b.vlvenda ELSE 0 END) / 3.0 as fat_trim
        FROM base_data b
        WHERE b.categoria_produto IS NOT NULL
        GROUP BY 1, 2
        HAVING CASE
                WHEN b.categoria_produto = 'TODDY' THEN 'TODDY'
                WHEN b.categoria_produto = 'TODDYNHO' THEN 'TODDYNHO'
                WHEN b.categoria_produto ILIKE '%SKINY%' THEN 'SKINY'
                WHEN b.categoria_produto ILIKE '%CHEETOS%' THEN 'CHEETOS'
                WHEN b.categoria_produto ILIKE '%FANDANGOS%' THEN 'FANDANGOS'
                WHEN b.categoria_produto ILIKE '%DORITOS%' THEN 'DORITOS'
                WHEN b.categoria_produto ILIKE '%CEBOLITOS%' THEN 'CEBOLITOS'
                WHEN b.categoria_produto ILIKE '%RUFFLES%' THEN 'RUFFLES'
                WHEN b.categoria_produto ILIKE '%QUAKER%' THEN 'QUAKER'
                WHEN b.categoria_produto ILIKE '%KEROCOCO%' THEN 'KEROCOCO'
                ELSE NULL
            END IS NOT NULL
    ),
    agg_chart AS (
        SELECT CASE WHEN GROUPING(seg.line_group) = 1 THEN 'Geral' ELSE seg.line_group END AS group_name,
               ds.ano, ds.mes, SUM(ds.vlvenda) AS faturamento
        FROM public.data_summary ds
        CROSS JOIN LATERAL (SELECT CASE WHEN LTRIM(ds.codfor::text, '0') IN ('707', '708', '752')
                                   THEN 'Salty' ELSE 'Foods' END AS line_group) seg
        WHERE ds.ano IN ($1, $3)
        GROUP BY GROUPING SETS ((ds.ano, ds.mes), (ds.ano, ds.mes, seg.line_group))
    )


    -- CTE: categorias_base
    , categorias_base AS (
        SELECT
            ce.equipe COLLATE "C" AS equipe,
            ds.codusur COLLATE "C" AS codusur,
            ds.categoria_produto COLLATE "C" as categoria,
            ds.codcli COLLATE "C" AS codcli,
            ds.ano,
            ds.mes,
            ds.vlvenda,
            ds.peso,
            ds.codfor
        FROM public.data_summary_current ds
        JOIN public.config_equipes ce ON LTRIM(ds.codsupervisor::text, '0') = ce.codsupervisor
        WHERE ds.ano IN ($1, $5, $7, $9)
          AND ds.categoria_produto IS NOT NULL
          AND ds.categoria_produto != ''
    )
    -- CTE: categorias_disputa_raw
    , categorias_disputa_raw AS (
        SELECT
            cb.categoria,
            cb.equipe,
            cb.ano,
            cb.mes,
            SUM(cb.vlvenda) as faturamento,
            SUM(cb.peso) as tonelada,
            COUNT(DISTINCT cb.codcli) as posituacoes
        FROM categorias_base cb
        GROUP BY cb.categoria, cb.equipe, cb.ano, cb.mes
    )
    -- CTE: categorias_disputa_aggregated
    , categorias_disputa_aggregated AS (
        SELECT
            categoria,
            equipe,
            -- Current Month
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN faturamento ELSE 0 END) as fat_atual,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN tonelada ELSE 0 END) as ton_atual,
            SUM(CASE WHEN ano = $1 AND mes = $2 THEN posituacoes ELSE 0 END) as pos_atual,
            -- Previous Quarter (Average)
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN faturamento ELSE 0 END) / 3.0 as fat_trim,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN tonelada ELSE 0 END) / 3.0 as ton_trim,
            SUM(CASE WHEN (ano = $5 AND mes = $6) OR (ano = $7 AND mes = $8) OR (ano = $9 AND mes = $10) THEN posituacoes ELSE 0 END) / 3.0 as pos_trim
        FROM categorias_disputa_raw
        GROUP BY categoria, equipe
    )
    -- Monthly distinct clients must be counted before averaging the previous three months.
    , vendedores_categorias_mensal AS (
        SELECT cb.equipe, cb.codusur, cb.ano, cb.mes,
            MAX(dv.nome) as vendedor,
            COUNT(DISTINCT cb.categoria) as categorias_distintas,
            SUM(cb.vlvenda) as faturamento,
            SUM(cb.peso) as tonelada,
            COUNT(DISTINCT cb.codcli) as posituacoes
        FROM categorias_base cb
        LEFT JOIN public.dim_vendedores dv ON LTRIM(cb.codusur::text, '0') = dv.codigo
        WHERE (cb.ano = $1 AND cb.mes = $2)
           OR (cb.ano = $5 AND cb.mes = $6)
           OR (cb.ano = $7 AND cb.mes = $8)
           OR (cb.ano = $9 AND cb.mes = $10)
        GROUP BY cb.equipe, cb.codusur, cb.ano, cb.mes
    ),
    vendedores_categorias AS (
        SELECT equipe, codusur, MAX(vendedor) as vendedor,
            COALESCE(MAX(categorias_distintas) FILTER (WHERE ano = $1 AND mes = $2), 0) as categorias_distintas,
            COALESCE(SUM(faturamento) FILTER (WHERE ano = $1 AND mes = $2), 0) as faturamento,
            COALESCE(SUM(tonelada) FILTER (WHERE ano = $1 AND mes = $2), 0) as tonelada,
            COALESCE(SUM(posituacoes) FILTER (WHERE ano = $1 AND mes = $2), 0) as posituacoes,
            COALESCE(SUM(faturamento) FILTER (WHERE NOT (ano = $1 AND mes = $2)), 0) / 3.0 as fat_trim,
            COALESCE(SUM(tonelada) FILTER (WHERE NOT (ano = $1 AND mes = $2)), 0) / 3.0 as ton_trim,
            COALESCE(SUM(posituacoes) FILTER (WHERE NOT (ano = $1 AND mes = $2)), 0) / 3.0 as pos_trim
        FROM vendedores_categorias_mensal
        GROUP BY equipe, codusur
    )
    -- CTE: kpi_salty
    , kpi_salty AS (
        SELECT
            cb.equipe,
            COUNT(DISTINCT cb.codcli) as clientes_salty
        FROM categorias_base cb
        WHERE cb.ano = $1 AND cb.mes = $2
          AND LTRIM(cb.codfor::text, '0') IN ('707', '708', '752')
        GROUP BY cb.equipe
    )


    SELECT json_build_object(
        'meta', json_build_object(
            'curr', json_build_object('ano', $1, 'mes', $2),
            'prev_y', json_build_object('ano', $3, 'mes', $4),
            'prev_q', json_build_object('q1_ano', $5, 'q1_mes', $6, 'q2_ano', $7, 'q2_mes', $8, 'q3_ano', $9, 'q3_mes', $10)
        ),
        'global', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM agg_global a),
        'filiais', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM agg_filial a),
        'supervisores', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM agg_supervisor a),
        'redes', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM agg_redes a),
        'top_vendedores', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM top_vendedores a),
        'categorias', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM agg_categorias a),
        'chart_data', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM agg_chart a),
        'categorias_disputa', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM categorias_disputa_aggregated a),
        'vendedores_categorias', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM vendedores_categorias a),
        'kpi_salty', (SELECT COALESCE(json_agg(row_to_json(a)), '[]'::json) FROM kpi_salty a)
    )
    $dyn$ INTO v_result
    USING
        v_target_year, v_target_month,        -- $1, $2
        v_prev_year_year, v_prev_year_month,  -- $3, $4
        v_prev_q1_year, v_prev_q1_month,      -- $5, $6
        v_prev_q2_year, v_prev_q2_month,      -- $7, $8
        v_prev_q3_year, v_prev_q3_month;      -- $9, $10

    RETURN COALESCE(v_result, '{}'::json);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_main_dashboard_data(p_filial text[] DEFAULT NULL::text[], p_cidade text[] DEFAULT NULL::text[], p_supervisor text[] DEFAULT NULL::text[], p_vendedor text[] DEFAULT NULL::text[], p_fornecedor text[] DEFAULT NULL::text[], p_ano text DEFAULT NULL::text, p_mes text DEFAULT NULL::text, p_tipovenda text[] DEFAULT NULL::text[], p_rede text[] DEFAULT NULL::text[], p_produto text[] DEFAULT NULL::text[], p_categoria text[] DEFAULT NULL::text[])
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '30s'
AS $function$
DECLARE
    v_current_year int;
    v_previous_year int;
    v_target_month int;
    v_eval_target_month int;
    
    -- Trend Vars
    v_max_sale_date date;
    v_trend_allowed boolean;
    v_work_days_passed int;
    v_work_days_total int;
    v_trend_factor numeric := 0;
    v_trend_data json;
    v_month_start date;
    v_month_end date;
    v_holidays json;
    
    -- Dynamic SQL
    
    v_where_base text := ' WHERE 1=1 ';
    v_where_kpi text := ' WHERE 1=1 ';
    v_result json;
    v_sql text;
    
    -- Execution Context
    v_kpi_clients_attended int;
    v_kpi_clients_base int;
    v_monthly_chart_current json;
    v_monthly_chart_previous json;
    v_curr_month_idx int;
    
    -- Rede Logic Vars
    v_has_com_rede boolean;
    v_has_sem_rede boolean;
    v_specific_redes text[];
    v_rede_condition text := '';
    v_is_month_filtered boolean := false;
    
    -- Mix Logic Vars
    v_mix_constraint text;

    -- New KPI Logic Vars
    v_filial_cities text[];
    v_supervisor_rcas text[];
    v_vendedor_rcas text[];
BEGIN
    PERFORM private.evolution_assert_approved();
    IF NOT public.is_approved() THEN RAISE EXCEPTION 'Acesso negado'; END IF;

    SET LOCAL work_mem = '90MB';
    SET LOCAL statement_timeout = '600s';

    -- 1. Determine Date Ranges
    IF p_ano IS NULL OR p_ano = 'todos' OR p_ano = '' THEN
        v_current_year := (SELECT COALESCE(MAX(ano), EXTRACT(YEAR FROM CURRENT_DATE)::int) FROM public.data_summary_current);
    ELSE
        v_current_year := p_ano::int;
    END IF;
    v_previous_year := v_current_year - 1;

    IF p_mes IS NOT NULL AND p_mes != '' AND p_mes != 'todos' THEN
        v_target_month := p_mes::int + 1;
        v_is_month_filtered := true;
    ELSE
         v_target_month := (SELECT COALESCE(MAX(mes), 12) FROM public.data_summary_current WHERE ano = v_current_year);
         v_is_month_filtered := false;
    END IF;

    -- 2. Trend Logic Calculation
    v_max_sale_date := (SELECT MAX(dtped)::date FROM public.data_detailed_current);
    IF v_max_sale_date IS NULL THEN v_max_sale_date := CURRENT_DATE; END IF;

    v_trend_allowed := (v_current_year = EXTRACT(YEAR FROM v_max_sale_date)::int);
    
    IF p_mes IS NOT NULL AND p_mes != '' AND p_mes != 'todos' THEN
       IF (p_mes::int + 1) != EXTRACT(MONTH FROM v_max_sale_date)::int THEN
           v_trend_allowed := false;
       END IF;
    END IF;

    IF v_trend_allowed THEN
        v_month_start := make_date(v_current_year, EXTRACT(MONTH FROM v_max_sale_date)::int, 1);
        v_month_end := (v_month_start + interval '1 month' - interval '1 day')::date;
        IF v_max_sale_date > v_month_end THEN v_max_sale_date := v_month_end; END IF;
        
        v_work_days_passed := public.calc_working_days(v_month_start, v_max_sale_date);
        v_work_days_total := public.calc_working_days(v_month_start, v_month_end);
        
        IF v_work_days_passed > 0 AND v_work_days_total > 0 THEN
            v_trend_factor := v_work_days_total::numeric / v_work_days_passed::numeric;
        ELSE
            v_trend_factor := 1;
        END IF;
    END IF;

    -- 3. Construct Dynamic WHERE Clause
    
    v_where_base := v_where_base || format(' AND ano IN (%L, %L) ', v_current_year, v_previous_year);

    IF p_filial IS NOT NULL AND array_length(p_filial, 1) > 0 THEN
        IF NOT EXISTS (SELECT 1 FROM unnest(p_filial) f WHERE LOWER(f) IN ('todas', 'ambas')) THEN
            v_where_base := v_where_base || format(' AND filial = ANY(%L::text[]) ', p_filial);
        END IF;
    END IF;
    IF p_cidade IS NOT NULL AND array_length(p_cidade, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
    END IF;
    IF p_supervisor IS NOT NULL AND array_length(p_supervisor, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND codsupervisor IN (SELECT codigo FROM public.dim_supervisores WHERE nome = ANY(%L::text[])) ', p_supervisor);
    END IF;
    IF p_vendedor IS NOT NULL AND array_length(p_vendedor, 1) > 0 THEN
         v_where_base := v_where_base || format(' AND codusur IN (SELECT codigo FROM public.dim_vendedores WHERE nome = ANY(%L::text[])) ', p_vendedor);
    END IF;
    IF p_fornecedor IS NOT NULL AND array_length(p_fornecedor, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND codfor = ANY(%L::text[]) ', p_fornecedor);
    END IF;
    IF p_categoria IS NOT NULL AND array_length(p_categoria, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
    END IF;
    
    -- REDE Logic
    IF p_rede IS NOT NULL AND array_length(p_rede, 1) > 0 THEN
       v_has_com_rede := ('C/ REDE' = ANY(p_rede));
       v_has_sem_rede := ('S/ REDE' = ANY(p_rede));
       v_specific_redes := array_remove(array_remove(p_rede, 'C/ REDE'), 'S/ REDE');
       
       IF array_length(v_specific_redes, 1) > 0 THEN
           v_rede_condition := format('UPPER(ramo) = ANY(ARRAY(SELECT UPPER(x) FROM unnest(%L::text[]) x))', v_specific_redes);
       END IF;
       
       IF v_has_com_rede THEN
           IF v_rede_condition != '' THEN v_rede_condition := v_rede_condition || ' OR '; END IF;
           v_rede_condition := v_rede_condition || ' (ramo IS NOT NULL AND ramo NOT IN (''N/A'', ''N/D'')) ';
       END IF;
       
       IF v_has_sem_rede THEN
           IF v_rede_condition != '' THEN v_rede_condition := v_rede_condition || ' OR '; END IF;
           v_rede_condition := v_rede_condition || ' (ramo IS NULL OR ramo IN (''N/A'', ''N/D'')) ';
       END IF;
       
       IF v_rede_condition != '' THEN
           v_where_base := v_where_base || ' AND (' || v_rede_condition || ') ';
       END IF;
    END IF;

    -- MIX Constraint Logic
    IF p_fornecedor IS NOT NULL AND array_length(p_fornecedor, 1) > 0 THEN
        v_mix_constraint := ' 1=1 ';
    ELSE
        v_mix_constraint := ' LTRIM(fs.codfor::text, ''0'') IN (''707'', ''708'', ''752'') ';
    END IF;

    -- KPI Base Filter (Table: data_clients)
    v_where_kpi := ' WHERE bloqueio != ''S'' ';
    IF p_cidade IS NOT NULL AND array_length(p_cidade, 1) > 0 THEN
        v_where_kpi := v_where_kpi || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
    END IF;

    -- FILIAL LOGIC FOR KPI
    IF p_filial IS NOT NULL AND array_length(p_filial, 1) > 0 THEN
        IF NOT EXISTS (SELECT 1 FROM unnest(p_filial) f WHERE LOWER(f) IN ('todas', 'ambas')) THEN
            SELECT array_agg(DISTINCT cidade) INTO v_filial_cities
            FROM public.config_city_branches
            WHERE filial = ANY(p_filial);

            IF v_filial_cities IS NOT NULL THEN
                 v_where_kpi := v_where_kpi || format(' AND cidade = ANY(%L::text[]) ', v_filial_cities);
            ELSE
                 v_where_kpi := v_where_kpi || ' AND 1=0 ';
            END IF;
        END IF;
    END IF;

    -- SUPERVISOR LOGIC FOR KPI
    IF p_supervisor IS NOT NULL AND array_length(p_supervisor, 1) > 0 THEN
        SELECT array_agg(DISTINCT
            CASE COALESCE(NULLIF(c.rca1,''),d.codusur)
                WHEN '53' THEN 'BALCAO_SP' WHEN '1001' THEN 'AMERICANAS'
                ELSE COALESCE(NULLIF(c.rca1,''),d.codusur) END)
        INTO v_supervisor_rcas
        FROM (SELECT DISTINCT codcli,codsupervisor,codusur
              FROM public.data_summary_frequency) d
        LEFT JOIN public.data_clients c ON c.codigo_cliente=d.codcli
        WHERE COALESCE(NULLIF(c.codsupervisor,''),d.codsupervisor) IN
            (SELECT codigo FROM public.dim_supervisores WHERE nome=ANY(p_supervisor));

        IF v_supervisor_rcas IS NOT NULL THEN
            v_where_kpi := v_where_kpi || format(' AND rca1 = ANY(%L::text[]) ', v_supervisor_rcas);
        ELSE
             v_where_kpi := v_where_kpi || ' AND 1=0 ';
        END IF;
    END IF;

    -- VENDEDOR LOGIC FOR KPI
    IF p_vendedor IS NOT NULL AND array_length(p_vendedor, 1) > 0 THEN
        SELECT array_agg(DISTINCT codigo) INTO v_vendedor_rcas
        FROM public.dim_vendedores
        WHERE nome = ANY(p_vendedor);

        IF v_vendedor_rcas IS NOT NULL THEN
            v_where_kpi := v_where_kpi || format(' AND rca1 = ANY(%L::text[]) ', v_vendedor_rcas);
        ELSE
            v_where_kpi := v_where_kpi || ' AND 1=0 ';
        END IF;
    END IF;

    -- REDE KPI
    IF p_rede IS NOT NULL AND array_length(p_rede, 1) > 0 THEN
        v_rede_condition := ''; -- reset
        IF array_length(v_specific_redes, 1) > 0 THEN
           v_rede_condition := format('UPPER(ramo) = ANY(ARRAY(SELECT UPPER(x) FROM unnest(%L::text[]) x))', v_specific_redes);
        END IF;
        IF v_has_com_rede THEN
           IF v_rede_condition != '' THEN v_rede_condition := v_rede_condition || ' OR '; END IF;
           v_rede_condition := v_rede_condition || ' (ramo IS NOT NULL AND ramo NOT IN (''N/A'', ''N/D'')) ';
        END IF;
        IF v_has_sem_rede THEN
           IF v_rede_condition != '' THEN v_rede_condition := v_rede_condition || ' OR '; END IF;
           v_rede_condition := v_rede_condition || ' (ramo IS NULL OR ramo IN (''N/A'', ''N/D'')) ';
        END IF;
        IF v_rede_condition != '' THEN
            v_where_kpi := v_where_kpi || ' AND (' || v_rede_condition || ') ';
        END IF;
    END IF;

    -- 4. Execute Main Aggregation Query
    v_sql := '
    WITH filtered_summary AS (
        SELECT ano, mes, vlvenda, peso, bonificacao, devolucao, pre_positivacao_val, pre_mix_count, codcli, tipovenda, codfor, categoria_produto
        FROM public.data_summary_current
        ' || v_where_base || '
    ),
    monthly_counts AS (
        SELECT ano, mes, COUNT(*) as active_count
        FROM (
            SELECT ano, mes, codcli, SUM(vlvenda) as total_vlvenda, SUM(bonificacao) as total_bonificacao
            FROM filtered_summary
            WHERE CASE
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN tipovenda = ANY($1)
                ELSE tipovenda NOT IN (''5'', ''11'')
            END
            GROUP BY ano, mes, codcli
            HAVING (
                CASE
                    WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN
                        ( ($1 <@ ARRAY[''5'', ''11'']) AND SUM(bonificacao) > 0 ) OR
                        ( NOT ($1 <@ ARRAY[''5'', ''11'']) AND NOT ($1 && ARRAY[''5'', ''11'']) AND SUM(vlvenda) >= 1 ) OR
                        ( ($1 && ARRAY[''5'', ''11'']) AND NOT ($1 <@ ARRAY[''5'', ''11'']) AND (SUM(vlvenda) >= 1 OR SUM(bonificacao) > 0) )
                    ELSE
                        SUM(vlvenda) >= 1
                END
            )
        ) grouped_clients
        GROUP BY ano, mes
    ),
    agg_data AS (
        SELECT
            fs.ano,
            fs.mes,
            SUM(CASE 
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN
                    CASE WHEN fs.tipovenda = ANY($1) THEN fs.vlvenda ELSE 0 END
                WHEN fs.tipovenda IN (''1'', ''9'') THEN fs.vlvenda
                ELSE 0 
            END) as faturamento,

            SUM(CASE
                WHEN fs.tipovenda NOT IN (''5'', ''11'') THEN fs.vlvenda
                ELSE 0
            END) as total_sold_base,

            SUM(CASE
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN
                     CASE WHEN fs.tipovenda = ANY($1) THEN fs.peso ELSE 0 END
                WHEN fs.tipovenda NOT IN (''5'', ''11'') THEN fs.peso
                ELSE 0
            END) as peso,

            SUM(CASE
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0 AND $1 && ARRAY[''5'',''11'']) THEN
                     CASE WHEN fs.tipovenda = ANY($1) AND fs.tipovenda IN (''5'', ''11'') THEN fs.bonificacao ELSE 0 END
                ELSE
                     CASE WHEN fs.tipovenda IN (''5'', ''11'') THEN fs.bonificacao ELSE 0 END
            END) as bonificacao,
            SUM(CASE WHEN fs.tipovenda = ''5'' AND LTRIM(fs.codfor::text, ''0'') IN (''707'',''708'',''752'')
                 THEN COALESCE(fs.bonificacao,0) ELSE 0 END) as perdas,

            SUM(CASE
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN
                    CASE WHEN fs.tipovenda = ANY($1) THEN fs.devolucao ELSE 0 END
                ELSE fs.devolucao
            END) as devolucao,

            COALESCE(MAX(mc.active_count), 0) as positivacao_count,

            SUM(CASE 
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN
                    CASE WHEN fs.tipovenda = ANY($1) AND (' || v_mix_constraint || ') THEN fs.pre_mix_count ELSE 0 END
                WHEN fs.tipovenda IN (''1'', ''9'') AND (' || v_mix_constraint || ') THEN fs.pre_mix_count
                ELSE 0 
            END) as total_mix_sum,

            COUNT(DISTINCT CASE 
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) AND fs.pre_mix_count > 0 THEN
                    CASE WHEN fs.tipovenda = ANY($1) AND (' || v_mix_constraint || ') THEN fs.codcli ELSE NULL END
                WHEN fs.tipovenda IN (''1'', ''9'') AND fs.pre_mix_count > 0 AND (' || v_mix_constraint || ') THEN fs.codcli
                ELSE NULL 
            END) as mix_client_count
        FROM filtered_summary fs
        LEFT JOIN monthly_counts mc ON fs.ano = mc.ano AND fs.mes = mc.mes
        GROUP BY fs.ano, fs.mes
    ),
    kpi_active_count AS (
        SELECT COUNT(*) as val
        FROM (
            SELECT codcli
            FROM filtered_summary
            WHERE ano = $2
            ' || CASE WHEN v_is_month_filtered THEN ' AND mes = $3 ' ELSE '' END || '
            AND CASE
                WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN tipovenda = ANY($1)
                ELSE tipovenda NOT IN (''5'', ''11'')
            END
            GROUP BY codcli
            HAVING (
                CASE
                    WHEN ($1 IS NOT NULL AND COALESCE(array_length($1, 1), 0) > 0) THEN
                        ( ($1 <@ ARRAY[''5'', ''11'']) AND SUM(bonificacao) > 0 ) OR
                        ( NOT ($1 <@ ARRAY[''5'', ''11'']) AND NOT ($1 && ARRAY[''5'', ''11'']) AND SUM(vlvenda) >= 1 ) OR
                        ( ($1 && ARRAY[''5'', ''11'']) AND NOT ($1 <@ ARRAY[''5'', ''11'']) AND (SUM(vlvenda) >= 1 OR SUM(bonificacao) > 0) )
                    ELSE
                        SUM(vlvenda) >= 1
                END
            )
        ) grouped_active_clients
    ),
    kpi_base_count AS (
        SELECT COUNT(*) as val FROM public.data_clients
        ' || v_where_kpi || '
    )
    SELECT
        (SELECT val FROM kpi_active_count),
        (SELECT val FROM kpi_base_count),
        COALESCE(json_agg(json_build_object(
            ''month_index'', a.mes - 1, 
            ''faturamento'', a.faturamento, 
            ''total_sold_base'', a.total_sold_base,
            ''peso'', a.peso, 
            ''bonificacao'', a.bonificacao,
            ''perdas'', a.perdas, 
            ''devolucao'', a.devolucao, 
            ''positivacao'', a.positivacao_count, 
            ''mix_pdv'', CASE WHEN a.mix_client_count > 0 THEN a.total_mix_sum::numeric / a.mix_client_count ELSE 0 END, 
            ''ticket_medio'', CASE WHEN a.positivacao_count > 0 THEN a.faturamento / a.positivacao_count ELSE 0 END,
            ''total_mix_sum'', a.total_mix_sum,
            ''mix_client_count'', a.mix_client_count
        ) ORDER BY a.mes) FILTER (WHERE a.ano = $2), ''[]''::json),
        
        COALESCE(json_agg(json_build_object(
            ''month_index'', a.mes - 1, 
            ''faturamento'', a.faturamento, 
            ''total_sold_base'', a.total_sold_base,
            ''peso'', a.peso, 
            ''bonificacao'', a.bonificacao,
            ''perdas'', a.perdas, 
            ''devolucao'', a.devolucao, 
            ''positivacao'', a.positivacao_count, 
            ''mix_pdv'', CASE WHEN a.mix_client_count > 0 THEN a.total_mix_sum::numeric / a.mix_client_count ELSE 0 END, 
            ''ticket_medio'', CASE WHEN a.positivacao_count > 0 THEN a.faturamento / a.positivacao_count ELSE 0 END,
            ''total_mix_sum'', a.total_mix_sum,
            ''mix_client_count'', a.mix_client_count
        ) ORDER BY a.mes) FILTER (WHERE a.ano = $4), ''[]''::json)
    FROM agg_data a
    ';

    EXECUTE v_sql 
    INTO v_kpi_clients_attended, v_kpi_clients_base, v_monthly_chart_current, v_monthly_chart_previous
    USING p_tipovenda, v_current_year, v_target_month, v_previous_year;

    -- 5. Calculate Trend (Post-Processing)
    IF v_trend_allowed THEN
        v_curr_month_idx := EXTRACT(MONTH FROM v_max_sale_date)::int - 1;
        
        DECLARE
             v_elem json;
        BEGIN
            FOR v_elem IN SELECT * FROM json_array_elements(v_monthly_chart_current)
            LOOP
                IF (v_elem->>'month_index')::int = v_curr_month_idx THEN
                    v_trend_data := json_build_object(
                        'month_index', v_curr_month_idx,
                        'faturamento', (v_elem->>'faturamento')::numeric * v_trend_factor,
                        'peso', (v_elem->>'peso')::numeric * v_trend_factor,
                        'bonificacao', (v_elem->>'bonificacao')::numeric * v_trend_factor,
                        'perdas', (v_elem->>'perdas')::numeric * v_trend_factor,
                        'devolucao', (v_elem->>'devolucao')::numeric * v_trend_factor,
                        'positivacao', ((v_elem->>'positivacao')::numeric * v_trend_factor)::int,
                        'mix_pdv', (v_elem->>'mix_pdv')::numeric,
                        'ticket_medio', (v_elem->>'ticket_medio')::numeric,
                        'total_mix_sum', (v_elem->>'total_mix_sum')::numeric * v_trend_factor,
                        'mix_client_count', (v_elem->>'mix_client_count')::numeric * v_trend_factor
                    );
                END IF;
            END LOOP;
        END;
    END IF;

    v_holidays := (SELECT json_agg(date) FROM public.data_holidays);

    v_result := json_build_object(
        'current_year', v_current_year,
        'previous_year', v_previous_year,
        'target_month_index', v_target_month - 1,
        'kpi_clients_attended', COALESCE(v_kpi_clients_attended, 0),
        'kpi_clients_base', COALESCE(v_kpi_clients_base, 0),
        'monthly_data_current', v_monthly_chart_current,
        'monthly_data_previous', v_monthly_chart_previous,
        'trend_data', v_trend_data,
        'trend_allowed', v_trend_allowed,
        'holidays', COALESCE(v_holidays, '[]'::json)
    );
    RETURN v_result;
END;
$function$;

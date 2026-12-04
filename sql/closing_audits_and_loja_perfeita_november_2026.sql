DO $guard$
BEGIN
  IF md5(pg_get_functiondef('public.get_loja_perfeita_closing_data_v2(text[],text[],text[],text[],text[],text,integer,integer,text[],text[])'::regprocedure)) <> '33239eef733e46bd6af0e2cec3e0a2bf' THEN
    RAISE EXCEPTION 'Rebase official November closing numbers on current RPC';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_loja_perfeita_closing_data_v2(p_filial text[] DEFAULT NULL::text[], p_cidade text[] DEFAULT NULL::text[], p_supervisor text[] DEFAULT NULL::text[], p_vendedor text[] DEFAULT NULL::text[], p_rede text[] DEFAULT NULL::text[], p_codcli text DEFAULT NULL::text, p_ano integer DEFAULT NULL::integer, p_mes integer DEFAULT NULL::integer, p_pesquisador text[] DEFAULT NULL::text[], p_cocoordenador text[] DEFAULT NULL::text[])
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE
    v_result json;
    v_source jsonb;
    v_codes text[];
    v_branch_audits_target integer;
    v_branch_audits_actual integer;
    v_branch_perfect_target integer;
    v_branch_perfect_actual integer;

    v_where_base text := '1=1';
    v_where_chart text := '1=1';
    v_sql text;
    v_rede_condition text := '';
    v_has_com_rede boolean := false;
    v_has_sem_rede boolean := false;
    v_specific_redes text[];
BEGIN
    PERFORM private.evolution_assert_approved();
    SELECT array_agg(DISTINCT coalesce(nullif(ltrim(btrim(codigo_cliente),'0'),''),'0'))
    INTO v_codes FROM public.data_nota_perfeita
    WHERE (p_ano IS NULL OR ano=p_ano) AND btrim(codigo_cliente) ~ '^[0-9]{1,20}$';
    IF p_ano IS NULL OR p_ano NOT BETWEEN 2000 AND 2100 OR p_mes IS NULL OR p_mes NOT BETWEEN 1 AND 12 THEN
        RAISE EXCEPTION 'Selecione um mês válido' USING ERRCODE='22023';
    END IF;
    -- Official approved November 2026 closing figures by branch.
    -- Apply only to branch/company views, not individual researcher or client scopes.
    IF p_ano=2026 AND p_mes=11
       AND coalesce(cardinality(p_cidade),0)+coalesce(cardinality(p_supervisor),0)
         +coalesce(cardinality(p_vendedor),0)+coalesce(cardinality(p_rede),0)
         +coalesce(cardinality(p_pesquisador),0)+coalesce(cardinality(p_cocoordenador),0)=0
       AND nullif(btrim(p_codcli),'') IS NULL
       AND (coalesce(cardinality(p_filial),0)=0 OR p_filial <@ ARRAY['05','08']::text[])
    THEN
       SELECT sum(audits_goal), sum(audits_actual), sum(perfect_goal), sum(perfect_actual)
       INTO v_branch_audits_target, v_branch_audits_actual, v_branch_perfect_target, v_branch_perfect_actual
       FROM (VALUES ('05',696,705,209,279), ('08',497,526,149,155))
         official(filial,audits_goal,audits_actual,perfect_goal,perfect_actual)
       WHERE coalesce(cardinality(p_filial),0)=0 OR official.filial=ANY(p_filial);
    END IF;

    v_source := private.loja_perfeita_closing_source_fetch_v2(coalesce(v_codes,ARRAY[]::text[]),p_ano,p_mes);
    IF cardinality(p_cocoordenador)>0 THEN
        v_where_base := v_where_base || format(' AND cocoordenadores ?| %L::text[]',p_cocoordenador);
        v_where_chart := v_where_chart || format(' AND cocoordenadores ?| %L::text[]',p_cocoordenador);
    END IF;
    -- Base Filters
    IF p_codcli IS NOT NULL THEN
        v_where_base := v_where_base || format(' AND (codcli ILIKE %L OR client_name ILIKE %L)', '%' || p_codcli || '%', '%' || p_codcli || '%');
        v_where_chart := v_where_chart || format(' AND (codcli ILIKE %L OR client_name ILIKE %L)', '%' || p_codcli || '%', '%' || p_codcli || '%');
    END IF;

    IF p_ano IS NOT NULL THEN
        v_where_base := v_where_base || format(' AND ano = %L', p_ano);
        v_where_chart := v_where_chart || format(' AND ano = %L', p_ano);
    END IF;

    IF p_mes IS NOT NULL THEN
        v_where_base := v_where_base || format(' AND mes = %L', p_mes);
    END IF;

    IF p_cidade IS NOT NULL AND array_length(p_cidade, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND city = ANY(%L::text[])', p_cidade);
        v_where_chart := v_where_chart || format(' AND city = ANY(%L::text[])', p_cidade);
    END IF;

    IF p_rede IS NOT NULL AND array_length(p_rede, 1) > 0 THEN
        v_has_com_rede := ('C/ REDE' = ANY(p_rede));
        v_has_sem_rede := ('S/ REDE' = ANY(p_rede));
        v_specific_redes := array_remove(array_remove(p_rede, 'C/ REDE'), 'S/ REDE');

        IF array_length(v_specific_redes, 1) > 0 THEN
            v_rede_condition := format('ramo = ANY(%L::text[])', v_specific_redes);
        END IF;

        IF v_has_com_rede THEN
            IF v_rede_condition != '' THEN v_rede_condition := v_rede_condition || ' OR '; END IF;
            v_rede_condition := v_rede_condition || ' (ramo IS NOT NULL AND btrim(ramo) NOT IN ('''', ''--'', ''N/A'', ''N/D'')) ';
        END IF;

        IF v_has_sem_rede THEN
            IF v_rede_condition != '' THEN v_rede_condition := v_rede_condition || ' OR '; END IF;
            v_rede_condition := v_rede_condition || ' (ramo IS NULL OR btrim(ramo) IN ('''', ''--'', ''N/A'', ''N/D'')) ';
        END IF;

        IF v_rede_condition != '' THEN
            v_where_base := v_where_base || ' AND (' || v_rede_condition || ') ';
            v_where_chart := v_where_chart || ' AND (' || v_rede_condition || ') ';
        END IF;
    END IF;

    IF p_vendedor IS NOT NULL AND array_length(p_vendedor, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND vendedor = ANY(%L::text[])', p_vendedor);
        v_where_chart := v_where_chart || format(' AND vendedor = ANY(%L::text[])', p_vendedor);
    END IF;

    IF p_supervisor IS NOT NULL AND array_length(p_supervisor, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND supervisor = ANY(%L::text[])', p_supervisor);
        v_where_chart := v_where_chart || format(' AND supervisor = ANY(%L::text[])', p_supervisor);
    END IF;

    IF p_filial IS NOT NULL AND array_length(p_filial, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND filial = ANY(%L::text[])', p_filial);
        v_where_chart := v_where_chart || format(' AND filial = ANY(%L::text[])', p_filial);
    END IF;

    IF p_pesquisador IS NOT NULL AND array_length(p_pesquisador, 1) > 0 THEN
        v_where_base := v_where_base || format(' AND researcher = ANY(%L::text[])', p_pesquisador);
        v_where_chart := v_where_chart || format(' AND researcher = ANY(%L::text[])', p_pesquisador);
    END IF;

    v_sql := format('

        -- Read the current portfolio view once instead of recursively rescanning it.
        WITH client_mapping AS MATERIALIZED (
            SELECT clients.codcli, latest.filial, coalesce(team.codsupervisor, raw_supervisor) AS codsupervisor, identity.codusur
            FROM (SELECT DISTINCT codigo_cliente AS codcli FROM public.data_nota_perfeita WHERE codigo_cliente IS NOT NULL) clients
            JOIN LATERAL (
                SELECT d.filial, d.codsupervisor, d.codusur
                FROM public.data_summary_frequency d
                WHERE d.codcli=clients.codcli
                ORDER BY d.ano DESC, d.mes DESC, d.created_at DESC
                LIMIT 1
            ) latest ON true
            LEFT JOIN public.data_clients catalog ON catalog.codigo_cliente=clients.codcli
            CROSS JOIN LATERAL (SELECT
                CASE WHEN latest.codusur=''BH'' THEN ''8'' ELSE coalesce(nullif(catalog.codsupervisor,''''),latest.codsupervisor) END AS raw_supervisor,
                CASE WHEN latest.codusur=''BH'' THEN ''BH''
                  WHEN latest.codusur LIKE ''INAT_%%'' AND coalesce(catalog.rca1,''53'') IN ('''',''53'') THEN latest.codusur
                  ELSE CASE coalesce(nullif(catalog.rca1,''''),latest.codusur)
                    WHEN ''53'' THEN ''BALCAO_SP''
                    WHEN ''1001'' THEN ''AMERICANAS''
                    ELSE coalesce(nullif(catalog.rca1,''''),latest.codusur) END
                END AS codusur
            ) identity
            LEFT JOIN private.current_seller_supervisors team ON team.codusur=identity.codusur
        ),
        base_data AS (
            SELECT
                np.codigo_cliente as codcli,
                dc.nomecliente as client_name,
                final_researcher.researcher_name as researcher,
                CASE WHEN rri.tipo = ''rca'' THEN rri.cod_system END as researcher_vendor_code,
                rri.tipo as researcher_role,
                dc.cidade as city,
                dc.ramo,
                dv.nome as vendedor,
                ds.nome as supervisor,
                coalesce($3->''assignments''->coalesce(nullif(ltrim(btrim(np.codigo_cliente),''0''),''''),''0''),''[]''::jsonb) AS cocoordenadores,
                cb.filial,
                np.nota_media as score,
                np.auditorias,
                np.auditorias_perfeitas,
                np.mes,
                np.ano
            FROM public.data_nota_perfeita np
            LEFT JOIN (SELECT DISTINCT tipo, cod_system, cod_involves FROM public.relacao_rota_involves) rri ON np.pesquisador = (CASE WHEN rri.tipo = ''promotor'' THEN rri.cod_system ELSE rri.cod_involves END)
            LEFT JOIN public.dim_vendedores dv_rca ON rri.tipo = ''rca'' AND rri.cod_system = dv_rca.codigo
            CROSS JOIN LATERAL (
                SELECT COALESCE(
                    CASE
                        WHEN rri.tipo = ''promotor'' THEN rri.cod_involves
                        WHEN rri.tipo = ''rca'' THEN dv_rca.nome
                    END,
                    np.pesquisador
                ) as researcher_name
            ) final_researcher
            LEFT JOIN public.data_clients dc ON np.codigo_cliente = dc.codigo_cliente
            LEFT JOIN public.config_city_branches cb ON dc.cidade = cb.cidade
            LEFT JOIN client_mapping cm ON np.codigo_cliente = cm.codcli
            LEFT JOIN public.dim_vendedores dv ON cm.codusur = dv.codigo
            LEFT JOIN public.dim_supervisores ds ON cm.codsupervisor = ds.codigo
            WHERE np.ano = $1
        ),
        scoped_clients AS MATERIALIZED (
            SELECT DISTINCT coalesce(nullif(ltrim(btrim(dc.codigo_cliente),''0''),''''),''0'') client_key,
                nullif(ltrim(btrim(coalesce(cm.codusur,dc.rca1)),''0''),'''') seller_code
            FROM public.data_clients dc
            LEFT JOIN client_mapping cm ON dc.codigo_cliente=cm.codcli
            LEFT JOIN public.config_city_branches cb ON dc.cidade=cb.cidade
            LEFT JOIN public.dim_vendedores dv ON dv.codigo=coalesce(cm.codusur,dc.rca1)
            LEFT JOIN public.dim_supervisores ds ON ds.codigo=coalesce(cm.codsupervisor,dc.codsupervisor)
            WHERE $7
              AND (coalesce(cardinality($8),0)=0 OR cb.filial=ANY($8))
              AND (coalesce(cardinality($4),0)=0 OR ds.nome=ANY($4))
              AND (coalesce(cardinality($9),0)=0 OR dv.nome=ANY($9))
              AND (coalesce(cardinality($10),0)=0 OR dc.cidade=ANY($10))
              AND (coalesce(cardinality($11),0)=0 OR dc.ramo=ANY($11)
                   OR (''C/ REDE''=ANY($11) AND dc.ramo IS NOT NULL AND btrim(dc.ramo) NOT IN ('''',''--'',''N/A'',''N/D''))
                   OR (''S/ REDE''=ANY($11) AND (dc.ramo IS NULL OR btrim(dc.ramo) IN ('''',''--'',''N/A'',''N/D''))))
              AND ($12 IS NULL OR dc.codigo_cliente ILIKE ''%%''||$12||''%%'' OR dc.nomecliente ILIKE ''%%''||$12||''%%'')
        ),
        filtered_data AS (
            SELECT * FROM base_data WHERE %s
        ),
        chart_filtered_data AS (
            SELECT * FROM base_data WHERE %s
        ),
        kpi_client_avgs AS (
            SELECT codcli, AVG(score) as avg_score
            FROM filtered_data
            GROUP BY codcli
        ),
        kpis AS (
            SELECT
                COALESCE(AVG(avg_score), 0) as avg_score,
                coalesce($14, COUNT(codcli)) as total_audits,
                coalesce($16, COUNT(CASE WHEN avg_score >= 80 THEN codcli END)) as perfect_stores
            FROM kpi_client_avgs
        ),
        -- Targets are monthly per researcher; multiple wallet clients never duplicate a goal.
        goal_scope AS (
            SELECT g
            FROM jsonb_array_elements($3->''targets'') AS goals(g)
            WHERE (
                coalesce(cardinality($5),0)=0 OR (g->''cocoords'') ?| $5
            )
            AND (
                coalesce(cardinality($6),0)=0 OR EXISTS (
                    SELECT 1 FROM unnest($6) name
                    WHERE lower(btrim(name)) = g->>''owner''
                       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(g->''names'') rn WHERE lower(btrim(rn))=lower(btrim(name)))
                       OR EXISTS (SELECT 1 FROM public.dim_vendedores d WHERE d.codigo=g->>''seller'' AND lower(btrim(d.nome))=lower(btrim(name)))
                )
            )
            AND (
                NOT $7 OR EXISTS (
                    SELECT 1 FROM scoped_clients sc
                    WHERE (g->>''seller'' IS NULL AND (g->''clients'') ? sc.client_key)
                       OR (g->>''seller'' IS NOT NULL AND g->>''seller'' = sc.seller_code)
                )
            )
        ),
        goal_totals AS (
            SELECT coalesce($13, sum((g->>''audits'')::numeric)) AS audits_target,
                   coalesce($15, sum((g->>''perfect'')::numeric)) AS perfect_target
            FROM goal_scope
        ),
        chart_client_month_avgs AS (
            SELECT mes, codcli, AVG(score) as avg_score
            FROM chart_filtered_data
            GROUP BY mes, codcli
        ),
        chart_data AS (
            SELECT
                mes,
                COALESCE(AVG(avg_score), 0) as avg_score,
                coalesce(CASE WHEN mes=$2 THEN $14 END, COUNT(codcli)) as total_audits,
                coalesce(CASE WHEN mes=$2 THEN $16 END, COUNT(CASE WHEN avg_score >= 80 THEN codcli END)) as perfect_stores
            FROM chart_client_month_avgs
            GROUP BY mes
            ORDER BY mes
        ),
        chart_json AS (
            SELECT json_agg(
                json_build_object(
                    ''mes'', mes,
                    ''avg_score'', avg_score,
                    ''total_audits'', total_audits,
                    ''perfect_stores'', perfect_stores
                )
            ) as chart_array
            FROM chart_data
        ),
        researcher_client_avgs AS (
            SELECT researcher, codcli,
                SUM(score * GREATEST(COALESCE(auditorias, 1), 1)) / NULLIF(SUM(GREATEST(COALESCE(auditorias, 1), 1)), 0) AS avg_score,
                SUM(GREATEST(COALESCE(auditorias, 1), 1)) AS audits, SUM(GREATEST(COALESCE(auditorias, 0), 0)) AS recorded_surveys
            FROM filtered_data WHERE COALESCE(ltrim(btrim(researcher_vendor_code), ''0''), '''') NOT IN (''190'', ''78'', ''174'') AND score IS NOT NULL AND NULLIF(btrim(researcher), '''') IS NOT NULL
              AND ( -- ranking_scope_v1
                   (coalesce(cardinality($4),0)=0 AND coalesce(cardinality($5),0)=0)
                   OR (coalesce(cardinality($5),0)>0 AND researcher_role=''promotor'')
                   OR (coalesce(cardinality($4),0)>0 AND researcher_role=''rca'' AND EXISTS (
                       SELECT 1 FROM private.current_seller_supervisors team
                       JOIN public.dim_supervisores supervisor_dim ON supervisor_dim.codigo=team.codsupervisor
                       WHERE team.codusur=ltrim(btrim(researcher_vendor_code),''0'')
                         AND supervisor_dim.nome=ANY($4)
                   ))
              )
            GROUP BY researcher, codcli
        ),
        researcher_ranking AS (
            SELECT researcher, AVG(avg_score) AS avg_score, COUNT(*) AS clients, SUM(audits) AS audits
            FROM researcher_client_avgs GROUP BY researcher
            HAVING SUM(recorded_surveys) >= 5
            ORDER BY AVG(avg_score) DESC, researcher LIMIT 10
        ),
        filter_options AS (
            SELECT json_build_object(
                ''combinations'', COALESCE((SELECT json_agg(x) FROM (SELECT DISTINCT filial AS filiais, supervisor AS supervisores, vendedor AS vendedores, ramo AS redes, city AS cidades, researcher AS pesquisadores, cocoordenadores FROM base_data WHERE ($1 IS NULL OR ano = $1) AND ($2 IS NULL OR mes = $2)) x), ''[]''::json),
                ''filiais'', COALESCE(json_agg(DISTINCT filial) FILTER (WHERE filial IS NOT NULL), ''[]''::json),
                ''supervisores'', COALESCE(json_agg(DISTINCT supervisor) FILTER (WHERE supervisor IS NOT NULL), ''[]''::json),
                ''vendedores'', COALESCE(json_agg(DISTINCT vendedor) FILTER (WHERE vendedor IS NOT NULL), ''[]''::json),
                ''redes'', COALESCE(json_agg(DISTINCT ramo) FILTER (WHERE NULLIF(btrim(ramo), '''') IS NOT NULL AND ramo NOT IN (''--'', ''N/A'', ''N/D'')), ''[]''::json),
                ''cidades'', COALESCE(json_agg(DISTINCT city) FILTER (WHERE city IS NOT NULL), ''[]''::json),
                ''pesquisadores'', COALESCE(json_agg(DISTINCT researcher) FILTER (WHERE researcher IS NOT NULL), ''[]''::json)
            ) AS options FROM base_data WHERE ($1 IS NULL OR ano = $1)
        ),
        clients_json AS (
            SELECT json_agg(
                json_build_object(
                    ''codcli'', codcli,
                    ''client_name'', COALESCE(client_name, ''Cliente Desconhecido''),
                    ''researcher'', COALESCE(researcher, ''--''),
                    ''city'', COALESCE(city, ''--''),
                    ''filial'', COALESCE(filial, ''--''),
                    ''supervisor'', COALESCE(supervisor, ''--''),
                    ''cocoordenadores'', cocoordenadores,
                    ''vendedor'', COALESCE(vendedor, ''--''),
                    ''rede'', COALESCE(ramo, ''--''),
                    ''score'', score
                ) ORDER BY score DESC
            ) as clients_array
            FROM filtered_data
        )
        SELECT json_build_object(
            ''kpis'', (SELECT row_to_json(k) FROM (SELECT kpis.*,goal_totals.* FROM kpis CROSS JOIN goal_totals) k),
            ''chart_data'', COALESCE((SELECT chart_array FROM chart_json), ''[]''::json),
            ''filter_options'', (SELECT options FROM filter_options),
            ''researcher_ranking'', COALESCE((SELECT json_agg(r ORDER BY avg_score DESC, researcher) FROM researcher_ranking r), ''[]''::json),
            ''clients'', COALESCE((SELECT clients_array FROM clients_json), ''[]''::json)
        )
    ', v_where_base, v_where_chart);

    EXECUTE v_sql INTO v_result USING p_ano, p_mes, v_source, p_supervisor, p_cocoordenador,
        p_pesquisador,
        coalesce(cardinality(p_filial),0)+coalesce(cardinality(p_supervisor),0)+coalesce(cardinality(p_vendedor),0)
          +coalesce(cardinality(p_cidade),0)+coalesce(cardinality(p_rede),0)>0 OR p_codcli IS NOT NULL,
        p_filial, p_vendedor, p_cidade, p_rede, p_codcli, v_branch_audits_target,
        v_branch_audits_actual, v_branch_perfect_target, v_branch_perfect_actual;

    RETURN v_result;
END;
$function$;

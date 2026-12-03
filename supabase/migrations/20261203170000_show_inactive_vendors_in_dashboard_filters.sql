CREATE OR REPLACE FUNCTION public.get_dashboard_filters(p_filial text[] DEFAULT NULL::text[], p_cidade text[] DEFAULT NULL::text[], p_supervisor text[] DEFAULT NULL::text[], p_vendedor text[] DEFAULT NULL::text[], p_fornecedor text[] DEFAULT NULL::text[], p_ano text DEFAULT NULL::text, p_mes text DEFAULT NULL::text, p_tipovenda text[] DEFAULT NULL::text[], p_rede text[] DEFAULT NULL::text[], p_categoria text[] DEFAULT NULL::text[])
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_where_filial text := ' WHERE 1=1 ';
    v_where_cidade text := ' WHERE 1=1 ';
    v_where_supervisor text := ' WHERE 1=1 ';
    v_where_vendedor text := ' WHERE 1=1 ';
    v_where_fornecedor text := ' WHERE 1=1 ';
    v_where_tipovenda text := ' WHERE 1=1 ';
    v_where_rede text := ' WHERE 1=1 ';
    v_where_cat text := ' WHERE 1=1 ';
    v_where_prod text := ' WHERE 1=1 ';
    v_result json;
    v_sql text;
BEGIN
    PERFORM private.evolution_assert_approved();
    -- Base logic: each where clause gets all filters EXCEPT its own.

    -- Ano and Mes affect all.
    IF p_ano IS NOT NULL AND p_ano != 'todos' THEN
        v_where_filial := v_where_filial || format(' AND ano = %L ', p_ano::int);
        v_where_cidade := v_where_cidade || format(' AND ano = %L ', p_ano::int);
        v_where_supervisor := v_where_supervisor || format(' AND ano = %L ', p_ano::int);
        v_where_vendedor := v_where_vendedor || format(' AND ano = %L ', p_ano::int);
        v_where_fornecedor := v_where_fornecedor || format(' AND ano = %L ', p_ano::int);
        v_where_tipovenda := v_where_tipovenda || format(' AND ano = %L ', p_ano::int);
        v_where_rede := v_where_rede || format(' AND ano = %L ', p_ano::int);
        v_where_cat := v_where_cat || format(' AND ano = %L ', p_ano::int);
    END IF;
    IF p_mes IS NOT NULL AND p_mes != '' AND p_mes != 'todos' THEN
        v_where_filial := v_where_filial || format(' AND mes = %L ', p_mes::int + 1);
        v_where_cidade := v_where_cidade || format(' AND mes = %L ', p_mes::int + 1);
        v_where_supervisor := v_where_supervisor || format(' AND mes = %L ', p_mes::int + 1);
        v_where_vendedor := v_where_vendedor || format(' AND mes = %L ', p_mes::int + 1);
        v_where_fornecedor := v_where_fornecedor || format(' AND mes = %L ', p_mes::int + 1);
        v_where_tipovenda := v_where_tipovenda || format(' AND mes = %L ', p_mes::int + 1);
        v_where_rede := v_where_rede || format(' AND mes = %L ', p_mes::int + 1);
        v_where_cat := v_where_cat || format(' AND mes = %L ', p_mes::int + 1);
    END IF;

    -- Filial
    IF p_filial IS NOT NULL AND array_length(p_filial, 1) > 0 THEN
        v_where_cidade := v_where_cidade || format(' AND filial = ANY(%L::text[]) ', p_filial);
        v_where_supervisor := v_where_supervisor || format(' AND filial = ANY(%L::text[]) ', p_filial);
        v_where_vendedor := v_where_vendedor || format(' AND filial = ANY(%L::text[]) ', p_filial);
        v_where_fornecedor := v_where_fornecedor || format(' AND filial = ANY(%L::text[]) ', p_filial);
        v_where_tipovenda := v_where_tipovenda || format(' AND filial = ANY(%L::text[]) ', p_filial);
        v_where_rede := v_where_rede || format(' AND filial = ANY(%L::text[]) ', p_filial);
        v_where_cat := v_where_cat || format(' AND filial = ANY(%L::text[]) ', p_filial);
    END IF;

    -- Cidade
    IF p_cidade IS NOT NULL AND array_length(p_cidade, 1) > 0 THEN
        v_where_filial := v_where_filial || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
        v_where_supervisor := v_where_supervisor || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
        v_where_vendedor := v_where_vendedor || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
        v_where_fornecedor := v_where_fornecedor || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
        v_where_tipovenda := v_where_tipovenda || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
        v_where_rede := v_where_rede || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
        v_where_cat := v_where_cat || format(' AND cidade = ANY(%L::text[]) ', p_cidade);
    END IF;

    -- Supervisor
    IF p_supervisor IS NOT NULL AND array_length(p_supervisor, 1) > 0 THEN
        v_where_filial := v_where_filial || format(' AND superv = ANY(%L::text[]) ', p_supervisor);
        v_where_cidade := v_where_cidade || format(' AND superv = ANY(%L::text[]) ', p_supervisor);
        v_where_vendedor := v_where_vendedor || format(' AND superv = ANY(%L::text[]) ', p_supervisor);
        v_where_fornecedor := v_where_fornecedor || format(' AND superv = ANY(%L::text[]) ', p_supervisor);
        v_where_tipovenda := v_where_tipovenda || format(' AND superv = ANY(%L::text[]) ', p_supervisor);
        v_where_rede := v_where_rede || format(' AND superv = ANY(%L::text[]) ', p_supervisor);
        v_where_cat := v_where_cat || format(' AND superv = ANY(%L::text[]) ', p_supervisor);
    END IF;

    -- Vendedor
    IF p_vendedor IS NOT NULL AND array_length(p_vendedor, 1) > 0 THEN
        v_where_filial := v_where_filial || format(' AND nome = ANY(%L::text[]) ', p_vendedor);
        v_where_cidade := v_where_cidade || format(' AND nome = ANY(%L::text[]) ', p_vendedor);
        v_where_supervisor := v_where_supervisor || format(' AND nome = ANY(%L::text[]) ', p_vendedor);
        v_where_fornecedor := v_where_fornecedor || format(' AND nome = ANY(%L::text[]) ', p_vendedor);
        v_where_tipovenda := v_where_tipovenda || format(' AND nome = ANY(%L::text[]) ', p_vendedor);
        v_where_rede := v_where_rede || format(' AND nome = ANY(%L::text[]) ', p_vendedor);
        v_where_cat := v_where_cat || format(' AND nome = ANY(%L::text[]) ', p_vendedor);
    END IF;

    -- Fornecedor
    IF p_fornecedor IS NOT NULL AND array_length(p_fornecedor, 1) > 0 THEN
        DECLARE
            v_code text;
            v_conditions text[] := '{}';
            v_prod_conditions text[] := '{}';
            v_simple_codes text[] := '{}';
        BEGIN
            FOREACH v_code IN ARRAY p_fornecedor LOOP
                IF v_code = '1119_TODDYNHO' THEN
                    v_conditions := array_append(v_conditions, '(codfor = ''1119_TODDYNHO'')');
                    v_prod_conditions := array_append(v_prod_conditions, '(codfor = ''1119'' AND categoria_produto = ''TODDYNHO'')');
                ELSIF v_code = '1119_TODDY' THEN
                    v_conditions := array_append(v_conditions, '(codfor = ''1119_TODDY'')');
                    v_prod_conditions := array_append(v_prod_conditions, '(codfor = ''1119'' AND categoria_produto = ''TODDY'')');
                ELSIF v_code = '1119_QUAKER' THEN
                    v_conditions := array_append(v_conditions, '(codfor = ''1119_QUAKER'')');
                    v_prod_conditions := array_append(v_prod_conditions, '(codfor = ''1119'' AND categoria_produto = ''QUAKER'')');
                ELSIF v_code = '1119_KEROCOCO' THEN
                    v_conditions := array_append(v_conditions, '(codfor = ''1119_KEROCOCO'')');
                    v_prod_conditions := array_append(v_prod_conditions, '(codfor = ''1119'' AND categoria_produto = ''KEROCOCO'')');
                ELSIF v_code = '1119_OUTROS' THEN
                    v_conditions := array_append(v_conditions, '(codfor = ''1119_OUTROS'')');
                    v_prod_conditions := array_append(v_prod_conditions, '(codfor = ''1119'' AND categoria_produto NOT IN (''TODDYNHO'', ''TODDY'', ''QUAKER'', ''KEROCOCO''))');
                ELSE
                    v_simple_codes := array_append(v_simple_codes, v_code);
                END IF;
            END LOOP;
            IF array_length(v_simple_codes, 1) > 0 THEN
                v_conditions := array_append(v_conditions, format('codfor = ANY(%L::text[])', v_simple_codes));
                v_prod_conditions := array_append(v_prod_conditions, format('codfor = ANY(%L::text[])', v_simple_codes));
            END IF;
            IF array_length(v_conditions, 1) > 0 THEN
                v_where_filial := v_where_filial || ' AND (' || array_to_string(v_conditions, ' OR ') || ') ';
                v_where_cidade := v_where_cidade || ' AND (' || array_to_string(v_conditions, ' OR ') || ') ';
                v_where_supervisor := v_where_supervisor || ' AND (' || array_to_string(v_conditions, ' OR ') || ') ';
                v_where_vendedor := v_where_vendedor || ' AND (' || array_to_string(v_conditions, ' OR ') || ') ';
                v_where_tipovenda := v_where_tipovenda || ' AND (' || array_to_string(v_conditions, ' OR ') || ') ';
                v_where_rede := v_where_rede || ' AND (' || array_to_string(v_conditions, ' OR ') || ') ';
                v_where_cat := v_where_cat || ' AND (' || array_to_string(v_conditions, ' OR ') || ') ';
                
                -- Note: v_where_prod applies to public.dim_produtos (codigo, descricao, categoria_produto)
                -- We use substring replacements to adapt the condition syntax since we removed aliases
                v_where_prod := v_where_prod || ' AND (' || array_to_string(v_prod_conditions, ' OR ') || ') ';
            END IF;
        END;
    END IF;

    -- Tipovenda
    IF p_tipovenda IS NOT NULL AND array_length(p_tipovenda, 1) > 0 THEN
        v_where_filial := v_where_filial || format(' AND tipovenda = ANY(%L::text[]) ', p_tipovenda);
        v_where_cidade := v_where_cidade || format(' AND tipovenda = ANY(%L::text[]) ', p_tipovenda);
        v_where_supervisor := v_where_supervisor || format(' AND tipovenda = ANY(%L::text[]) ', p_tipovenda);
        v_where_vendedor := v_where_vendedor || format(' AND tipovenda = ANY(%L::text[]) ', p_tipovenda);
        v_where_fornecedor := v_where_fornecedor || format(' AND tipovenda = ANY(%L::text[]) ', p_tipovenda);
        v_where_rede := v_where_rede || format(' AND tipovenda = ANY(%L::text[]) ', p_tipovenda);
        v_where_cat := v_where_cat || format(' AND tipovenda = ANY(%L::text[]) ', p_tipovenda);
    END IF;

    -- Interpret synthetic network groups consistently with the dashboard.
    IF COALESCE(cardinality(p_rede), 0) > 0 THEN
        v_where_filial := v_where_filial || format(' AND (rede = ANY(%1$L::text[]) OR ((''C/ REDE'' = ANY(%1$L::text[]) OR ''com_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') NOT IN ('''', ''N/A'', ''N/D'')) OR ((''S/ REDE'' = ANY(%1$L::text[]) OR ''sem_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') IN ('''', ''N/A'', ''N/D''))) ', p_rede);
        v_where_cidade := v_where_cidade || format(' AND (rede = ANY(%1$L::text[]) OR ((''C/ REDE'' = ANY(%1$L::text[]) OR ''com_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') NOT IN ('''', ''N/A'', ''N/D'')) OR ((''S/ REDE'' = ANY(%1$L::text[]) OR ''sem_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') IN ('''', ''N/A'', ''N/D''))) ', p_rede);
        v_where_supervisor := v_where_supervisor || format(' AND (rede = ANY(%1$L::text[]) OR ((''C/ REDE'' = ANY(%1$L::text[]) OR ''com_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') NOT IN ('''', ''N/A'', ''N/D'')) OR ((''S/ REDE'' = ANY(%1$L::text[]) OR ''sem_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') IN ('''', ''N/A'', ''N/D''))) ', p_rede);
        v_where_vendedor := v_where_vendedor || format(' AND (rede = ANY(%1$L::text[]) OR ((''C/ REDE'' = ANY(%1$L::text[]) OR ''com_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') NOT IN ('''', ''N/A'', ''N/D'')) OR ((''S/ REDE'' = ANY(%1$L::text[]) OR ''sem_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') IN ('''', ''N/A'', ''N/D''))) ', p_rede);
        v_where_fornecedor := v_where_fornecedor || format(' AND (rede = ANY(%1$L::text[]) OR ((''C/ REDE'' = ANY(%1$L::text[]) OR ''com_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') NOT IN ('''', ''N/A'', ''N/D'')) OR ((''S/ REDE'' = ANY(%1$L::text[]) OR ''sem_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') IN ('''', ''N/A'', ''N/D''))) ', p_rede);
        v_where_tipovenda := v_where_tipovenda || format(' AND (rede = ANY(%1$L::text[]) OR ((''C/ REDE'' = ANY(%1$L::text[]) OR ''com_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') NOT IN ('''', ''N/A'', ''N/D'')) OR ((''S/ REDE'' = ANY(%1$L::text[]) OR ''sem_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') IN ('''', ''N/A'', ''N/D''))) ', p_rede);
        v_where_cat := v_where_cat || format(' AND (rede = ANY(%1$L::text[]) OR ((''C/ REDE'' = ANY(%1$L::text[]) OR ''com_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') NOT IN ('''', ''N/A'', ''N/D'')) OR ((''S/ REDE'' = ANY(%1$L::text[]) OR ''sem_ramo'' = ANY(%1$L::text[])) AND COALESCE(rede, '''') IN ('''', ''N/A'', ''N/D''))) ', p_rede);
    END IF;

    -- Categoria
    IF p_categoria IS NOT NULL AND array_length(p_categoria, 1) > 0 THEN
        v_where_filial := v_where_filial || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
        v_where_cidade := v_where_cidade || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
        v_where_supervisor := v_where_supervisor || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
        v_where_vendedor := v_where_vendedor || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
        v_where_fornecedor := v_where_fornecedor || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
        v_where_tipovenda := v_where_tipovenda || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
        v_where_rede := v_where_rede || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);

        v_where_prod := v_where_prod || format(' AND categoria_produto = ANY(%L::text[]) ', p_categoria);
    END IF;

    -- Execute with dynamic JSON construction
    v_sql := '
    SELECT json_build_object(
        ''anos'', (SELECT array_agg(ano) FROM (SELECT DISTINCT ano FROM public.cache_filters ORDER BY ano DESC) sub),
        ''filiais'', (SELECT array_agg(filial) FROM (SELECT DISTINCT filial FROM public.cache_filters ' || v_where_filial || ' ORDER BY filial) sub),
        ''cidades'', (SELECT array_agg(cidade) FROM (SELECT DISTINCT cidade FROM public.cache_filters ' || v_where_cidade || ' ORDER BY cidade) sub),
        ''supervisors'', (SELECT array_agg(superv) FROM (SELECT DISTINCT superv FROM public.cache_filters ' || v_where_supervisor || ' AND superv IS NOT NULL AND UPPER(superv) NOT LIKE ''INATIVOS%'' AND UPPER(BTRIM(superv)) <> ''SEM SUPERVISOR ATUAL'' ORDER BY superv) sub),
        ''vendedores'', (SELECT array_agg(nome) FROM (SELECT DISTINCT nome FROM public.cache_filters ' || v_where_vendedor || ' AND nome IS NOT NULL ORDER BY nome) sub),
        ''fornecedores'', (
            SELECT json_agg(jsonb_build_object(''cod'', codfor, ''name'', fornecedor)) 
            FROM (
                SELECT DISTINCT codfor, fornecedor 
                FROM public.cache_filters ' || v_where_fornecedor || ' 
                ORDER BY fornecedor
            ) sub
        ),
        ''tipos_venda'', (SELECT array_agg(tipovenda) FROM (SELECT DISTINCT tipovenda FROM public.cache_filters ' || v_where_tipovenda || ' ORDER BY tipovenda) sub),
        ''redes'', (SELECT array_agg(rede) FROM (SELECT DISTINCT rede FROM public.cache_filters ' || v_where_rede || ' AND rede IS NOT NULL AND rede NOT IN (''N/A'', ''N/D'') ORDER BY rede) sub),
        ''categorias'', (SELECT array_agg(categoria_produto) FROM (SELECT DISTINCT categoria_produto FROM public.cache_filters ' || v_where_cat || ' AND categoria_produto IS NOT NULL ORDER BY categoria_produto) sub),
        ''pesquisadores'', (
            SELECT json_agg(researcher_name)
            FROM (
                SELECT DISTINCT researcher_name
                FROM (
                    SELECT COALESCE(
                        CASE
                            WHEN rri.tipo = ''promotor'' THEN rri.cod_involves
                            WHEN rri.tipo = ''rca'' THEN dv_rca.nome
                        END,
                        np.pesquisador
                    ) as researcher_name
                    FROM public.data_nota_perfeita np
                    LEFT JOIN (SELECT DISTINCT tipo, cod_system, cod_involves FROM public.relacao_rota_involves) rri ON np.pesquisador = (CASE WHEN rri.tipo = ''promotor'' THEN rri.cod_system ELSE rri.cod_involves END)
                    LEFT JOIN public.dim_vendedores dv_rca ON rri.tipo = ''rca'' AND rri.cod_system = dv_rca.codigo
                ) subq_inner
                WHERE researcher_name IS NOT NULL
            ) subq
        ),
        ''produtos'', (
            SELECT json_agg(jsonb_build_object(''cod'', codigo, ''name'', descricao))
            FROM (
                SELECT codigo, descricao
                FROM public.dim_produtos
                ' || v_where_prod || '
                ORDER BY descricao
            ) p
        )
    )';
    EXECUTE v_sql INTO v_result;

    RETURN v_result;
END;
$function$

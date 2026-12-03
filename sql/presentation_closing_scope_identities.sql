-- Add dashboard keys without changing historical revenue or coverage definitions.
-- Extend the installed closing function in place so newer production fixes are retained.
do $migration$
declare
  ddl text := pg_get_functiondef('public.get_closing_presentation_data(text,text)'::regprocedure);
  agg_range text;
  new_range text;
  sections text[];
  branch_end text;
  left_marker constant text := '    agg_global AS (';
  right_marker constant text := '    -- REDES AGGREGATION';
  identity_anchor constant text := 'c.filial || '' - '' || COALESCE(';
  identity_patch constant text := 'c.filial as filial, c.codsupervisor as codsupervisor,' || chr(10) || '            ';
  old_class constant text := 'WHEN LTRIM(b.codfor::text, ''0'') IN (''1119'') THEN ''Foods''' || chr(10) ||
                           '                ELSE ''Foods''';
  new_class constant text := 'WHEN LTRIM(b.codfor::text, ''0'') ~ ''^1119($|_)'' THEN ''Foods''' || chr(10) ||
                           '                ELSE ''Outros''';
begin
  if position(new_class in ddl)>0 and position(identity_patch in ddl)>0
     and position('b.codusur, b.vendedor' in ddl)>0 then return; end if;
  if position(old_class in ddl)=0 or position(left_marker in ddl)=0 or position(right_marker in ddl)=0 then
    raise exception 'Unexpected closing presentation definition; no changes applied';
  end if;
  agg_range := split_part(split_part(ddl,left_marker,2),right_marker,1);
  if (length(agg_range)-length(replace(agg_range,identity_anchor,'')))/length(identity_anchor) <> 2 then
    raise exception 'Expected both supervisor scopes in the closing presentation';
  end if;
  new_range := replace(agg_range, identity_anchor, identity_patch || identity_anchor);
  -- Keep only the two recognized product lines in segmented tables.
  new_range := replace(new_range, '        GROUP BY line_group', '        WHERE line_group IN (''Salty'',''Foods'')' || chr(10) || '        GROUP BY line_group');
  new_range := replace(new_range, '        GROUP BY filial, line_group', '        WHERE line_group IN (''Salty'',''Foods'')' || chr(10) || '        GROUP BY filial, line_group');
  new_range := replace(new_range, '        GROUP BY c.filial, c.codsupervisor, c.line_group', '        WHERE c.line_group IN (''Salty'',''Foods'')' || chr(10) || '        GROUP BY c.filial, c.codsupervisor, c.line_group');
  -- The general tonnage in Slides 1 and 2 means Salty + Foods.
  -- Limit just the first (Geral) SELECT for each summary; segmented totals and unrelated slides are unchanged.
  sections := string_to_array(new_range,'        UNION ALL');
  if array_length(sections,1)<>4 then raise exception 'Unexpected number of presentation scopes'; end if;
  sections[1] := replace(sections[1], 'tipovenda NOT IN (''5'', ''11'')', 'tipovenda NOT IN (''5'', ''11'') AND line_group IN (''Salty'',''Foods'')');
  branch_end := split_part(sections[2],'    agg_filial AS (', 2);
  sections[2] := split_part(sections[2],'    agg_filial AS (', 1) || '    agg_filial AS (' ||
    replace(branch_end, 'tipovenda NOT IN (''5'', ''11'')', 'tipovenda NOT IN (''5'', ''11'') AND line_group IN (''Salty'',''Foods'')');
  branch_end := split_part(sections[3],'    agg_supervisor AS (', 2);
  sections[3] := split_part(sections[3],'    agg_supervisor AS (', 1) || '    agg_supervisor AS (' ||
    replace(branch_end, 'c.tipovenda NOT IN (''5'', ''11'')', 'c.tipovenda NOT IN (''5'', ''11'') AND c.line_group IN (''Salty'',''Foods'')');
  new_range := array_to_string(sections,'        UNION ALL');
  ddl := replace(replace(ddl,old_class,new_class),agg_range,new_range);
  -- Production already provides the stable seller code; add it on installations with the older projection.
  if position('b.codusur, b.vendedor' in ddl)=0 then
    if position('b.vendedor, b.codsupervisor, b.supervisor_nome,' in ddl)=0 then raise exception 'Could not locate seller projection'; end if;
    ddl := replace(ddl, 'b.vendedor, b.codsupervisor, b.supervisor_nome,','b.codusur, b.vendedor, b.codsupervisor, b.supervisor_nome,');
  end if;
  execute ddl;
end;
$migration$;
notify pgrst,'reload schema';

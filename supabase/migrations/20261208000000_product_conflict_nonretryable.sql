-- Deterministic stale revisions are business conflicts, not serialization
-- failures. PostgREST may repeatedly retry SQLSTATE 40001.
do $migration$
declare
  definition text;
  corrected text;
  expected text := 'using errcode = ''40001''';
begin
  select pg_get_functiondef('public.save_owner_product_transactional(jsonb)'::regprocedure) into definition;
  if (length(definition) - length(replace(definition, expected, ''))) / length(expected) <> 3
     or position('Product has changed; reload before saving' in definition) = 0
     or position('Product no longer exists; reload before saving' in definition) = 0
     or position('Product changed during save; reload' in definition) = 0 then
    raise exception 'Unexpected atomic product function definition; review before applying';
  end if;
  corrected := replace(definition, expected, 'using errcode = ''P0001''');
  execute corrected;
end
$migration$;

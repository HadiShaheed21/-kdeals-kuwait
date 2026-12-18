#!/usr/bin/env bash
# Applies only the reviewed K DEALS production attachment repair.
# Never use --include-all with this repository: two older import migrations are
# intentionally unapplied and must remain so.
set -euo pipefail

readonly PROJECT_REF='lxqwlxnysrsryprqnbxq'
readonly VERSION='20261218000000'
readonly MIGRATION='supabase/migrations/20261218000000_atomic_product_assets.sql'
readonly EXPECTED_SHA256='37e274fede86d49707ae233737ac0184250a70f8cd16d5827d885c45b7220b85'
readonly IMPORT_MIGRATION_ONE='20261120000000'
readonly IMPORT_MIGRATION_TWO='20261120000001'

die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[[ -n "${SUPABASE_DB_PASSWORD:-}" ]] || die 'SUPABASE_DB_PASSWORD is not set.'
[[ -f "$MIGRATION" ]] || die "Missing reviewed migration: $MIGRATION"
[[ -f supabase/.temp/project-ref ]] || die 'This repository is not linked to a Supabase project.'
[[ "$(<supabase/.temp/project-ref)" == "$PROJECT_REF" ]] || die 'Linked Supabase project is not the approved production project.'

actual_sha256="$(shasum -a 256 "$MIGRATION" | awk '{print $1}')"
[[ "$actual_sha256" == "$EXPECTED_SHA256" ]] || die 'Migration checksum differs from the reviewed production repair.'

db_url="$(<supabase/.temp/pooler-url)"
[[ -n "$db_url" ]] || die 'The linked project does not provide a pooler URL.'
export PGPASSWORD="$SUPABASE_DB_PASSWORD"
trap 'unset PGPASSWORD' EXIT

echo 'Preflight: confirming the approved target and required safety prerequisites.'
preflight="$(psql "$db_url" -X -v ON_ERROR_STOP=1 -Atc "
  select
    (select count(*) from supabase_migrations.schema_migrations where version = '$VERSION') = 0
    and (select count(*) from supabase_migrations.schema_migrations where version in ('$IMPORT_MIGRATION_ONE', '$IMPORT_MIGRATION_TWO')) = 0
    and to_regprocedure('public.sync_owner_product_assets(text,bigint,jsonb,jsonb)') is null
    and to_regprocedure('public.save_owner_product_transactional(jsonb)') is not null
    and to_regprocedure('public.is_owner()') is not null
    and exists (select 1 from pg_trigger where tgname = 'products_cms_revision' and not tgisinternal)
    and exists (select 1 from pg_trigger where tgname = 'product_translation_cms_revision' and not tgisinternal)
    and exists (select 1 from pg_trigger where tgname = 'product_variant_cms_revision' and not tgisinternal);
")"
[[ "$preflight" == 't' ]] || die 'Unexpected production migration, authorization, or revision state; no change was made.'

echo "Applying only $VERSION in one database transaction."
{
  printf '%s\n' 'begin;'
  printf '%s\n' "select pg_advisory_xact_lock(hashtext('kdeals:${VERSION}:atomic_product_assets'));"
  cat "$MIGRATION"
  cat <<'SQL'
-- The history row is written only after the reviewed SQL succeeds. If any
-- statement fails, ON_ERROR_STOP exits before COMMIT and PostgreSQL rolls back
-- both the schema change and this row.
insert into supabase_migrations.schema_migrations (version, statements)
values (:'migration_version', array[:'migration_sql']);
commit;
SQL
} | psql "$db_url" -X -v ON_ERROR_STOP=1 \
      -v migration_version="$VERSION" \
      -v migration_sql="$(<"$MIGRATION")"

echo 'Verifying only the repair history row, invoker authorization, grants, and revision triggers.'
psql "$db_url" -X -v ON_ERROR_STOP=1 -P pager=off <<SQL
select version
from supabase_migrations.schema_migrations
where version = '$VERSION';

select p.oid::regprocedure as function_name, p.prosecdef as security_definer, p.proconfig
from pg_proc p
where p.oid = 'public.sync_owner_product_assets(text,bigint,jsonb,jsonb)'::regprocedure;

select grantee, privilege_type
from information_schema.routine_privileges
where specific_schema = 'public'
  and routine_name = 'sync_owner_product_assets'
order by grantee, privilege_type;

select tgname, tgrelid::regclass
from pg_trigger
where not tgisinternal
  and tgname in ('products_cms_revision', 'product_translation_cms_revision', 'product_variant_cms_revision')
order by tgname;

select
  exists (select 1 from supabase_migrations.schema_migrations where version = '$IMPORT_MIGRATION_ONE') as import_executor_applied,
  exists (select 1 from supabase_migrations.schema_migrations where version = '$IMPORT_MIGRATION_TWO') as import_apply_applied;
SQL

echo 'Final linked history check (read-only):'
supabase migration list --linked
echo "Applied and verified only production migration $VERSION."

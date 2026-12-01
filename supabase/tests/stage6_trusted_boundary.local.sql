-- Isolated throwaway database only. Run after all K DEALS migrations and a
-- minimal Supabase-compatible auth/storage test harness have been installed.
-- Never run against staging or production: this file creates test fixtures.
\set ON_ERROR_STOP on
begin;
insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111');
insert into public.admin_users (user_id,role,active) values ('11111111-1111-4111-8111-111111111111','owner',true);
set local role service_role;
select public.trusted_import_boundary_version();
select (public.trusted_reserve_cms_import('11111111-1111-4111-8111-111111111111','isolated-test',repeat('a',64),repeat('a',64),'[]'::jsonb)).id as batch_id \gset
reset role;
insert into public.import_batch_media(batch_id,media_asset_id,legacy_media_id,storage_bucket,storage_path,sha256,byte_size)
values (:'batch_id','22222222-2222-4222-8222-222222222222','fixture','product-images','locked.png',repeat('a',64),8);
insert into storage.objects(bucket_id,name) values ('product-images','locked.png'),('product-images','ordinary.png');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
set local role authenticated;
do $$
declare changed integer;
begin
  if has_table_privilege(current_user,'public.import_batch_media','UPDATE') then raise exception 'client may update verification records'; end if;
  if has_function_privilege(current_user,'public.apply_staged_cms_import(uuid)','EXECUTE') then raise exception 'client may invoke direct apply'; end if;
  begin
    update public.import_batch_media set upload_status='verified' where legacy_media_id='fixture';
    raise exception 'direct verification modification succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.apply_staged_cms_import('00000000-0000-4000-8000-000000000000');
    raise exception 'direct apply unexpectedly succeeded';
  exception when insufficient_privilege then null;
  end;
  update storage.objects set name='replaced.png' where name='locked.png';
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'locked object was replaceable'; end if;
  delete from storage.objects where name='locked.png';
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'locked object was deletable'; end if;
  update storage.objects set name='ordinary-updated.png' where name='ordinary.png';
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'normal media updates were blocked'; end if;
end $$;
reset role;
set local role service_role;
select set_config('test.pending_batch', :'batch_id', true);
select public.trusted_stage_cms_import('11111111-1111-4111-8111-111111111111',:'batch_id', '{"media_assets":[],"categories":[],"products":[],"translations":[],"mappings":[]}'::jsonb, repeat('d',64));
do $$
begin
  begin
    perform public.trusted_apply_cms_import('11111111-1111-4111-8111-111111111111',current_setting('test.pending_batch')::uuid,repeat('d',64));
    raise exception 'unverified media was accepted';
  exception when check_violation then null;
  end;
end $$;
do $$
begin
  begin
    perform public.trusted_reserve_cms_import('33333333-3333-4333-8333-333333333333','isolated-test',repeat('b',64),repeat('b',64),'[]'::jsonb);
    raise exception 'non-owner unexpectedly reserved a batch';
  exception when insufficient_privilege then null;
  end;
end $$;
select (public.trusted_reserve_cms_import('11111111-1111-4111-8111-111111111111','isolated-empty',repeat('c',64),repeat('c',64),'[]'::jsonb)).id as empty_batch \gset
select set_config('test.empty_batch', :'empty_batch', true);
select public.trusted_stage_cms_import('11111111-1111-4111-8111-111111111111',:'empty_batch', '{"media_assets":[],"categories":[],"products":[],"translations":[],"variants":[],"product_media":[],"documents":[],"sections":[],"section_products":[],"banners":[],"navigation":[],"settings":null,"mappings":[]}'::jsonb, repeat('d',64));
do $$
begin
  begin
    perform public.trusted_apply_cms_import('11111111-1111-4111-8111-111111111111',current_setting('test.empty_batch')::uuid,repeat('e',64));
    raise exception 'incorrect payload checksum was accepted';
  exception when insufficient_privilege then null;
  end;
end $$;
select (public.trusted_apply_cms_import('11111111-1111-4111-8111-111111111111',:'empty_batch',repeat('d',64))->>'status' = 'reconciling') as applied_ok \gset
\if :applied_ok
\else
  \echo 'FAIL: valid apply did not reach reconciliation'
  \quit 1
\endif
select (public.trusted_finalize_cms_import('11111111-1111-4111-8111-111111111111',:'empty_batch')->>'status' = 'completed') as finalized_ok \gset
\if :finalized_ok
\else
  \echo 'FAIL: finalization did not complete'
  \quit 1
\endif
select (public.trusted_finalize_cms_import('11111111-1111-4111-8111-111111111111',:'empty_batch')->>'idempotent' = 'true') as retry_ok \gset
\if :retry_ok
\else
  \echo 'FAIL: repeated finalization was not idempotent'
  \quit 1
\endif
reset role;
rollback;

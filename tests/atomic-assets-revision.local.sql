\set ON_ERROR_STOP on
begin;
create role anon; create role authenticated;
create function public.is_owner() returns boolean language sql as $$ select coalesce(current_setting('test.owner', true), '') = 'true' $$;
create table public.products (id uuid primary key, legacy_id text unique, cms_revision bigint not null default 0);
create function public.bump_test_revision() returns trigger language plpgsql as $$ begin new.cms_revision := old.cms_revision + 1; return new; end $$;
create trigger bump_revision before update on public.products for each row execute function public.bump_test_revision();
create table public.media_assets (id uuid primary key, kind text, storage_bucket text);
create table public.product_media (product_id uuid, media_asset_id uuid, display_order integer, is_primary boolean, alt_text text);
create table public.product_documents (product_id uuid, media_asset_id uuid, label_en text, label_ar text, display_order integer);
\ir ../supabase/migrations/20261221000000_bump_product_asset_revision.sql
insert into public.products values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'test-product', 0);
insert into public.media_assets values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'image', 'product-images'), ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'image', 'product-images');
select set_config('test.owner', 'true', true);
do $$ declare r bigint; begin
  r := public.sync_owner_product_assets('test-product', 0, '["bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"]', '[]');
  if r <> 1 then raise exception 'first revision did not advance'; end if;
  begin
    perform public.sync_owner_product_assets('test-product', 0, '["cccccccc-cccc-cccc-cccc-cccccccccccc"]', '[]');
    raise exception 'stale revision accepted';
  exception when sqlstate 'P0001' then if sqlerrm <> 'Product has changed; reload before saving attachments' then raise; end if; end;
  if not exists (select 1 from public.product_media where media_asset_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb') then raise exception 'stale save changed image'; end if;
  r := public.sync_owner_product_assets('test-product', 1, '["cccccccc-cccc-cccc-cccc-cccccccccccc","bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"]', '[]');
  if r <> 2 or not exists (select 1 from public.product_media where media_asset_id = 'cccccccc-cccc-cccc-cccc-cccccccccccc' and is_primary) then raise exception 'primary image update failed'; end if;
  begin
    perform public.sync_owner_product_assets('test-product', 2, '["dddddddd-dddd-dddd-dddd-dddddddddddd"]', '[]');
    raise exception 'invalid image accepted';
  exception when invalid_parameter_value then null; end;
  if (select cms_revision from public.products where legacy_id = 'test-product') <> 2 then raise exception 'failed save advanced revision'; end if;
end $$;
select set_config('test.owner', 'false', true);
do $$ begin
  begin perform public.sync_owner_product_assets('test-product', 2, '[]', '[]'); raise exception 'unauthorized accepted';
  exception when insufficient_privilege then null; end;
end $$;
rollback;

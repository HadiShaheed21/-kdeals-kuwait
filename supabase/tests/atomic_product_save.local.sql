-- Synthetic fixtures only; run against a disposable local database.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
insert into public.admin_users(user_id,role,active) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','owner',true),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','editor',true);
insert into public.categories(legacy_id,slug,title_en,title_ar) values ('fixture','fixture','Fixture','فئة');
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',true);
do $$
declare
 p jsonb := '{"id":"fixture","categoryId":"fixture","slug":"fixture","nameEn":"Fixture","nameAr":"تجربة","price":10,"originalPrice":12,"discountPercent":0,"stock":2,"active":false,"variants":[{"id":"v1","sku":"fixture-sku","priceAdjustment":0,"stock":2,"active":true,"attributes":{}},{"id":"v2","priceAdjustment":0,"stock":2,"active":true,"attributes":{}}]}'::jsonb;
 v_product_id uuid; rev bigint; asset_id uuid;
begin
 v_product_id := public.save_owner_product_transactional(p);
 begin perform public.save_owner_product_transactional(jsonb_set(p,'{id}','"other"')); raise exception 'duplicate slug accepted'; exception when unique_violation then null; end;
 begin perform public.save_owner_product_transactional(jsonb_set(jsonb_set(p,'{id}','"other"'),'{slug}','"other"')); raise exception 'duplicate variant SKU accepted'; exception when unique_violation then null; end;
 update public.product_translations set badge_label='شارة' where product_id=v_product_id and locale='ar';
 insert into public.media_assets(storage_bucket,storage_path,kind,mime_type,byte_size,original_filename) values ('product-images','fixture.png','image','image/png',10,'fixture.png') returning id into asset_id;
 insert into public.product_media(product_id,media_asset_id) values (v_product_id,asset_id);
 select cms_revision into rev from public.products where id=v_product_id;
 p := jsonb_set(p,'{remoteRevision}',to_jsonb(rev));
 p := jsonb_set(p,'{variants}',jsonb_build_array(p->'variants'->0));
 perform public.save_owner_product_transactional(p);
 if not exists(select 1 from public.product_variants where legacy_variant_id='v2' and enabled) then raise exception 'omitted variant disabled'; end if;
 if not exists(select 1 from public.product_translations where locale='ar' and badge_label='شارة') then raise exception 'Arabic badge lost'; end if;
 if not exists(select 1 from public.product_media where media_asset_id=asset_id) then raise exception 'image relation lost'; end if;
 begin perform public.save_owner_product_transactional(p); raise exception 'stale update accepted'; exception when serialization_failure then null; end;
 select cms_revision into rev from public.products where id=v_product_id;
 p := jsonb_set(p,'{remoteRevision}',to_jsonb(rev));
 begin perform public.save_owner_product_transactional(jsonb_set(p,'{variants}',jsonb_build_array(p->'variants'->0,p->'variants'->0))); raise exception 'duplicate accepted'; exception when invalid_parameter_value then null; end;
 begin perform public.save_owner_product_transactional(jsonb_set(p,'{variants,0,priceAdjustment}','-20')); raise exception 'invalid accepted'; exception when invalid_parameter_value then null; end;
 if not exists(select 1 from public.products where id=v_product_id and status='draft' and price=10 and cms_revision=rev) then raise exception 'rollback failed'; end if;
 p := jsonb_set(p,'{removedVariantIds}','["v2"]'); perform public.save_owner_product_transactional(p);
 if not exists(select 1 from public.product_variants where legacy_variant_id='v2' and not enabled) then raise exception 'explicit removal failed'; end if;
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',true);
do $$ begin begin perform public.save_owner_product_transactional('{}'::jsonb); raise exception 'editor accepted'; exception when insufficient_privilege then null; end; end $$;
rollback;

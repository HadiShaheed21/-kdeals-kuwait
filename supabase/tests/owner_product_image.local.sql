\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
insert into public.admin_users(user_id,role,active) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','owner',true),('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','editor',true);
insert into public.categories(id,legacy_id,slug,title_en,title_ar) values ('cccccccc-cccc-cccc-cccc-cccccccccccc','test-category','test-category','Category','فئة');
insert into public.products(id,legacy_id,category_id,slug,status,price,stock) values ('dddddddd-dddd-dddd-dddd-dddddddddddd','test-product','cccccccc-cccc-cccc-cccc-cccccccccccc','test-product','draft',1,1);
insert into public.media_assets(id,storage_bucket,storage_path,kind,mime_type,byte_size,original_filename) values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee','product-images','test.png','image','image/png',10,'test.png');
insert into public.media_assets(id,storage_bucket,storage_path,kind,mime_type,byte_size,original_filename) values ('ffffffff-ffff-ffff-ffff-ffffffffffff','product-images','test2.png','image','image/png',10,'test2.png');
create function public.test_reject_image_insert() returns trigger language plpgsql as $$ begin if new.media_asset_id='ffffffff-ffff-ffff-ffff-ffffffffffff' then raise exception 'synthetic failure' using errcode='23514'; end if; return new; end $$;
create trigger test_reject_image_insert before insert on public.product_media for each row execute function public.test_reject_image_insert();
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',true);
select public.attach_owner_product_image('test-product','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',true);
do $$ begin
 if not exists(select 1 from public.product_media where media_asset_id='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' and is_primary) then raise exception 'image attach failed'; end if;
 begin perform public.attach_owner_product_image('test-product','ffffffff-ffff-ffff-ffff-ffffffffffff',true); raise exception 'synthetic failure not raised'; exception when check_violation then null; end;
 if not exists(select 1 from public.product_media where media_asset_id='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' and is_primary) then raise exception 'failed attach changed primary'; end if;
 if not exists(select 1 from public.products where legacy_id='test-product' and status='draft') then raise exception 'draft changed'; end if;
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',true);
do $$ begin begin perform public.attach_owner_product_image('test-product','eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',true); raise exception 'editor accepted'; exception when insufficient_privilege then null; end; end $$;
rollback;

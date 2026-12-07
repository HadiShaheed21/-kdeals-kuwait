-- Disposable isolated database only; all fixtures roll back.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),('cccccccc-cccc-cccc-cccc-cccccccccccc'),('dddddddd-dddd-dddd-dddd-dddddddddddd');
insert into public.admin_users(user_id,role,active) values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','editor',true),('cccccccc-cccc-cccc-cccc-cccccccccccc','owner',false);
select set_config('request.jwt.claim.sub',(select user_id::text from public.admin_users where role='owner' and active limit 1),true);
set local role authenticated;
select public.initialize_owner_clean_cms();
update public.categories set title_en='Preserved edit' where legacy_id='mobiles';
select public.initialize_owner_clean_cms();
do $$ begin
  if (select count(*) from public.categories) <> 9 or (select count(*) from public.navigation_entries) <> 9
    or (select count(*) from public.homepage_sections) <> 7 or (select count(*) from public.store_settings) <> 1
    or (select count(*) from public.products) <> 0 or (select count(*) from public.media_assets) <> 0
    or (select title_en from public.categories where legacy_id='mobiles') <> 'Preserved edit'
    then raise exception 'Initialization is not idempotent or does not preserve records'; end if;
end $$;
update public.categories set slug='conflicting-slug' where legacy_id='mobiles';
do $$ begin
  begin perform public.initialize_owner_clean_cms(); raise exception 'Conflict was accepted';
  exception when raise_exception then if sqlerrm <> 'Category ID/slug conflict: review existing records' then raise; end if; end;
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',true);
do $$ begin
  begin perform public.initialize_owner_clean_cms(); raise exception 'Editor was accepted';
  exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','cccccccc-cccc-cccc-cccc-cccccccccccc',true);
do $$ begin begin perform public.initialize_owner_clean_cms(); raise exception 'Inactive owner accepted'; exception when insufficient_privilege then null; end; end $$;
select set_config('request.jwt.claim.sub','dddddddd-dddd-dddd-dddd-dddddddddddd',true);
do $$ begin begin perform public.initialize_owner_clean_cms(); raise exception 'Ordinary user accepted'; exception when insufficient_privilege then null; end; end $$;
reset role;
do $$ begin
  if has_function_privilege('anon','public.initialize_owner_clean_cms()','EXECUTE') then
    raise exception 'Anonymous execute permitted'; end if;
end $$;
rollback;

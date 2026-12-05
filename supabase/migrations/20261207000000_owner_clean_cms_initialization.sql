-- Additive, owner-authorized, transactional initialization; no product/media writes.
create or replace function public.initialize_owner_clean_cms()
returns jsonb language plpgsql security invoker set search_path = pg_catalog, public as $init$
declare
  categories jsonb := '[
    {"id":"mobiles","en":"Mobiles","ar":"الموبايلات","ord":0},
    {"id":"laptops","en":"Laptops","ar":"أجهزة كمبيوتر محمولة","ord":1},
    {"id":"gadgets","en":"Gadgets","ar":"أدوات ذكية","ord":2},
    {"id":"bags","en":"Bags","ar":"حقائب","ord":3},
    {"id":"smartwatches","en":"Smart Watches","ar":"ساعات ذكية","ord":4},
    {"id":"headphones","en":"Headphones","ar":"سماعات","ord":5},
    {"id":"accessories","en":"Accessories","ar":"أدوات زينة","ord":6},
    {"id":"gaming","en":"Gaming","ar":"ألعاب إلكترونية","ord":7},
    {"id":"home-electronics","en":"Home Electronics","ar":"إلكترونيات منزلية","ord":8}
  ]'::jsonb;
  sections jsonb := '[
    {"id":"categories","ord":0},{"id":"flash-sale","ord":1},
    {"id":"best-sellers","ord":2},{"id":"trending","ord":3},
    {"id":"new-arrivals","ord":4},{"id":"electronics","ord":5},
    {"id":"promotions","ord":6}
  ]'::jsonb;
begin
  if not coalesce(public.is_owner(), false) then
    raise exception 'Active authenticated owner required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('kdeals-clean-cms-init-v1'));
  -- Serialize concurrent ordinary CMS writes as well as other initializers.
  lock table public.categories, public.navigation_entries,
    public.homepage_sections, public.store_settings in share row exclusive mode;
  if exists (
    select 1 from jsonb_to_recordset(categories) as i(id text,en text,ar text,ord integer)
    join public.categories c on c.legacy_id=i.id or c.slug=i.id
    where c.legacy_id is distinct from i.id or c.slug is distinct from i.id
  ) then raise exception 'Category ID/slug conflict: review existing records'; end if;
  insert into public.categories
    (legacy_id,slug,title_en,title_ar,enabled,show_on_homepage,show_in_navigation,display_order,nav_destination)
  select id,id,en,ar,true,true,true,ord,'/categories/'||id
  from jsonb_to_recordset(categories) as i(id text,en text,ar text,ord integer)
  on conflict do nothing;
  if (select count(*) from public.categories c join jsonb_to_recordset(categories)
      as i(id text,en text,ar text,ord integer) on c.legacy_id=i.id and c.slug=i.id) <> 9
  then raise exception 'Could not resolve all categories safely'; end if;
  if exists (
    select 1 from public.navigation_entries n join public.categories c on c.id=n.category_id
    join jsonb_to_recordset(categories) as i(id text,en text,ar text,ord integer) on c.legacy_id=i.id
    group by c.id having count(*)>1
  ) then raise exception 'Duplicate existing category navigation: review first'; end if;
  insert into public.navigation_entries (category_id,label_en,label_ar,destination,enabled,display_order)
  select c.id,i.en,i.ar,'/categories/'||i.id,true,i.ord
  from jsonb_to_recordset(categories) as i(id text,en text,ar text,ord integer)
  join public.categories c on c.legacy_id=i.id and c.slug=i.id
  where not exists (select 1 from public.navigation_entries n where n.category_id=c.id);
  insert into public.homepage_sections(section_key,enabled,display_order,theme)
  select id,true,ord,'default'::public.homepage_theme
  from jsonb_to_recordset(sections) as i(id text,ord integer)
  on conflict(section_key) do nothing;
  insert into public.store_settings(singleton,display_name,contact_phone,whatsapp_number)
  values(true,'K DEALS','96565843535','96565843535')
  on conflict(singleton) do nothing;
  return jsonb_build_object('initialized', true);
end
$init$;
revoke all on function public.initialize_owner_clean_cms() from public, anon;
grant execute on function public.initialize_owner_clean_cms() to authenticated;

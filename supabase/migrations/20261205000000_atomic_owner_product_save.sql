-- Additive; apply only after separate approval. Runs as the authenticated caller,
-- so table grants and RLS still apply. Each RPC invocation is one transaction.
-- A monotonically increasing revision is changed by product and child-row edits.
alter table public.products add column if not exists cms_revision bigint not null default 0;
create or replace function public.bump_product_cms_revision() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin new.cms_revision := old.cms_revision + 1; return new; end $$;
create trigger products_cms_revision before update on public.products
for each row execute function public.bump_product_cms_revision();
create or replace function public.touch_product_cms_revision() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if tg_op <> 'INSERT' then update public.products set cms_revision = cms_revision where id = old.product_id; end if;
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.product_id is distinct from old.product_id) then
    update public.products set cms_revision = cms_revision where id = new.product_id;
  end if;
  return null;
end $$;
create trigger product_translation_cms_revision after insert or update or delete on public.product_translations
for each row execute function public.touch_product_cms_revision();
create trigger product_variant_cms_revision after insert or update or delete on public.product_variants
for each row execute function public.touch_product_cms_revision();

create or replace function public.save_owner_product_transactional(p_product jsonb)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  v_product_id uuid;
  category_id uuid;
  variant jsonb;
  variant_id uuid;
  variant_ids text[] := array[]::text[];
  idx integer := 0;
  v_price numeric;
  v_original numeric;
  v_adjustment numeric;
  v_revision bigint;
  removed_id text;
begin
  if not coalesce(public.is_owner(), false) then
    raise exception 'Active owner required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_product) <> 'object' or nullif(trim(p_product->>'id'), '') is null
     or nullif(trim(p_product->>'nameEn'), '') is null or nullif(trim(p_product->>'nameAr'), '') is null
     or jsonb_typeof(p_product->'variants') is distinct from 'array' then
    raise exception 'Invalid product details' using errcode = '22023';
  end if;
  v_price := (p_product->>'price')::numeric;
  v_original := (p_product->>'originalPrice')::numeric;
  if v_price is null or v_original is null or v_price < 0 or v_original < v_price or v_original >= 10000000
     or v_price <> round(v_price, 3) or v_original <> round(v_original, 3) then
    raise exception 'Invalid KWD prices' using errcode = '22023';
  end if;
  -- Serializes concurrent saves for the same legacy ID, including creation.
  perform pg_advisory_xact_lock(hashtextextended(p_product->>'id', 0));
  select id, cms_revision into v_product_id, v_revision from public.products where legacy_id = p_product->>'id' for update;
  if found then
    if p_product->>'remoteRevision' is null or (p_product->>'remoteRevision')::bigint <> v_revision then
      raise exception 'Product has changed; reload before saving' using errcode = '40001';
    end if;
  elsif p_product->>'remoteRevision' is not null then
    raise exception 'Product no longer exists; reload before saving' using errcode = '40001';
  end if;
  if p_product ? 'removedVariantIds' and jsonb_typeof(p_product->'removedVariantIds') is distinct from 'array' then
    raise exception 'Invalid removed variants' using errcode = '22023';
  end if;
  select id into category_id from public.categories where legacy_id = p_product->>'categoryId' for key share;
  if category_id is null then raise exception 'Category not found' using errcode = '22023'; end if;
  insert into public.products (legacy_id,category_id,slug,sku,status,price,original_price,discount_percent,stock,featured,bestseller,trending,new_arrival,flash_sale,display_order)
  values (p_product->>'id',category_id,p_product->>'slug',nullif(p_product->>'sku',''),
    case when (p_product->>'active')::boolean then 'published'::public.product_status else 'draft'::public.product_status end,
    v_price,v_original,(p_product->>'discountPercent')::numeric,(p_product->>'stock')::integer,
    coalesce((p_product->>'featured')::boolean,false),coalesce((p_product->>'isBestseller')::boolean,false),
    coalesce((p_product->>'trending')::boolean,false),coalesce((p_product->>'isNew')::boolean,false),
    coalesce((p_product->>'flashSale')::boolean,false),coalesce((p_product->>'displayOrder')::integer,0))
  on conflict (legacy_id) do update set category_id=excluded.category_id,slug=excluded.slug,sku=excluded.sku,
    status=excluded.status,price=excluded.price,original_price=excluded.original_price,discount_percent=excluded.discount_percent,
    stock=excluded.stock,featured=excluded.featured,bestseller=excluded.bestseller,trending=excluded.trending,
    new_arrival=excluded.new_arrival,flash_sale=excluded.flash_sale,display_order=excluded.display_order
  where v_revision is not null and public.products.cms_revision = v_revision
  returning id into v_product_id;
  if v_product_id is null then raise exception 'Product changed during save; reload' using errcode = '40001'; end if;
  insert into public.product_translations (product_id,locale,name,description,badge_label)
  values (v_product_id,'en',p_product->>'nameEn',coalesce(p_product->>'descriptionEn',''),nullif(p_product->>'badgeLabel','')),
         (v_product_id,'ar',p_product->>'nameAr',coalesce(p_product->>'descriptionAr',''),null)
  on conflict (product_id,locale) do update set name=excluded.name,description=excluded.description,badge_label=case when excluded.locale='ar' then public.product_translations.badge_label else excluded.badge_label end;
  for variant in select value from jsonb_array_elements(p_product->'variants') loop
    if nullif(trim(variant->>'id'),'') is null or variant->>'id' = any(variant_ids) then
      raise exception 'Invalid or duplicate variant ID' using errcode = '22023';
    end if;
    v_adjustment := (variant->>'priceAdjustment')::numeric;
    if v_adjustment is null or abs(v_adjustment) >= 10000000 or v_adjustment <> round(v_adjustment,3) or v_price + v_adjustment < 0
       or (variant->>'stock') is null or (variant->>'stock')::integer < 0 or jsonb_typeof(variant->'attributes') is distinct from 'object' then
      raise exception 'Invalid variant price, stock or attributes' using errcode = '22023';
    end if;
    variant_ids := array_append(variant_ids,variant->>'id');
    if (select count(*) from public.product_variants v where v.product_id=v_product_id and (v.legacy_variant_id=variant->>'id' or (v.legacy_variant_id is null and v.id::text=variant->>'id'))) > 1 then raise exception 'Ambiguous variant identifier' using errcode = '22023'; end if;
    select id into variant_id from public.product_variants v where v.product_id=v_product_id
      and (v.legacy_variant_id=variant->>'id' or (v.legacy_variant_id is null and v.id::text=variant->>'id'));
    if variant_id is null then
      insert into public.product_variants (product_id,legacy_variant_id,sku,name_en,name_ar,attributes,price_adjustment,stock,enabled,display_order)
      values (v_product_id,variant->>'id',nullif(variant->>'sku',''),coalesce(variant->>'nameEn',''),coalesce(variant->>'nameAr',''),
        variant->'attributes',v_adjustment,(variant->>'stock')::integer,(variant->>'active')::boolean,idx);
    else
      update public.product_variants set sku=nullif(variant->>'sku',''),name_en=coalesce(variant->>'nameEn',''),
        name_ar=coalesce(variant->>'nameAr',''),attributes=variant->'attributes',price_adjustment=v_adjustment,
        stock=(variant->>'stock')::integer,enabled=(variant->>'active')::boolean,display_order=idx where id=variant_id;
    end if;
    idx := idx + 1;
  end loop;
  for removed_id in select jsonb_array_elements_text(coalesce(p_product->'removedVariantIds', '[]'::jsonb)) loop
    if removed_id = any(variant_ids) then raise exception 'Variant cannot be saved and removed' using errcode = '22023'; end if;
    update public.product_variants v set enabled=false where v.product_id=v_product_id
      and coalesce(v.legacy_variant_id,v.id::text)=removed_id;
    if not found then raise exception 'Removed variant not found' using errcode = '22023'; end if;
  end loop;
  return v_product_id;
end;
$$;
revoke all on function public.save_owner_product_transactional(jsonb) from public, anon;
grant execute on function public.save_owner_product_transactional(jsonb) to authenticated;

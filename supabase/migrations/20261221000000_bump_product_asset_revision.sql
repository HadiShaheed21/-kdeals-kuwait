-- Owner-only, all-or-nothing product attachment synchronization. Private
-- objects remain private: this changes only relationships already protected by
-- media_assets and the existing signed delivery routes.
create or replace function public.sync_owner_product_assets(
  p_product_legacy_id text,
  p_revision bigint,
  p_images jsonb,
  p_documents jsonb
)
returns bigint
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_product_id uuid;
  v_revision bigint;
  v_image uuid;
  v_document record;
  v_index integer := 0;
begin
  if not coalesce(public.is_owner(), false) then
    raise exception 'Active owner required' using errcode = '42501';
  end if;
  if nullif(trim(p_product_legacy_id), '') is null or p_revision is null
     or jsonb_typeof(p_images) <> 'array' or jsonb_typeof(p_documents) <> 'array' then
    raise exception 'Invalid product attachment request' using errcode = '22023';
  end if;

  select id, cms_revision into v_product_id, v_revision
  from public.products where legacy_id = p_product_legacy_id for update;
  if v_product_id is null or v_revision <> p_revision then
    raise exception 'Product has changed; reload before saving attachments' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_images) value
    group by value having count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(p_documents) as d(assetId text)
    group by assetId having count(*) > 1
  ) then
    raise exception 'Duplicate product attachment' using errcode = '22023';
  end if;

  -- Validate every reference before deleting a current relationship.
  if (select count(*) from jsonb_array_elements_text(p_images)) <> (
    select count(*) from jsonb_array_elements_text(p_images) value
    join public.media_assets asset on asset.id::text = value
      and asset.kind = 'image' and asset.storage_bucket = 'product-images'
  ) then
    raise exception 'Invalid product image' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_array_elements(p_documents)) <> (
    select count(*) from jsonb_to_recordset(p_documents) as d(assetId text, labelEn text, labelAr text)
    join public.media_assets asset on asset.id::text = d.assetId
      and asset.kind = 'document' and asset.storage_bucket = 'product-documents'
    where nullif(trim(d.labelEn), '') is not null and nullif(trim(d.labelAr), '') is not null
  ) then
    raise exception 'Invalid product document' using errcode = '22023';
  end if;

  delete from public.product_media where product_id = v_product_id;
  delete from public.product_documents where product_id = v_product_id;
  for v_image in select value::uuid from jsonb_array_elements_text(p_images) loop
    insert into public.product_media (product_id, media_asset_id, display_order, is_primary, alt_text)
    values (v_product_id, v_image, v_index, v_index = 0, '');
    v_index := v_index + 1;
  end loop;
  v_index := 0;
  for v_document in select * from jsonb_to_recordset(p_documents) as d(assetId text, labelEn text, labelAr text) loop
    insert into public.product_documents (product_id, media_asset_id, label_en, label_ar, display_order)
    values (v_product_id, v_document.assetId::uuid, v_document.labelEn, v_document.labelAr, v_index);
    v_index := v_index + 1;
  end loop;

  -- Asset relationship writes do not necessarily fire product revision
  -- triggers. Explicitly advance the parent token once in this transaction.
  update public.products set cms_revision = cms_revision where id = v_product_id
  returning cms_revision into v_revision;
  return v_revision;
end;
$$;

revoke all on function public.sync_owner_product_assets(text, bigint, jsonb, jsonb) from public, anon;
grant execute on function public.sync_owner_product_assets(text, bigint, jsonb, jsonb) to authenticated;

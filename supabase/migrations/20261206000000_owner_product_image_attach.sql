-- Unapplied. The caller's RLS and table privileges remain in force.
create or replace function public.attach_owner_product_image(p_product_legacy_id text, p_asset_id uuid, p_primary boolean)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare v_product uuid; v_asset uuid;
begin
  if not coalesce(public.is_owner(), false) then raise exception 'Active owner required' using errcode = '42501'; end if;
  if p_product_legacy_id is null or p_asset_id is null or p_primary is null then raise exception 'Invalid image request' using errcode = '22023'; end if;
  select id into v_product from public.products where legacy_id=p_product_legacy_id for update;
  if v_product is null then raise exception 'Product not found' using errcode = '22023'; end if;
  select id into v_asset from public.media_assets where id=p_asset_id and kind='image' and storage_bucket='product-images' for key share;
  if v_asset is null then raise exception 'Product image not found' using errcode = '22023'; end if;
  if p_primary then update public.product_media set is_primary=false where product_id=v_product and is_primary; end if;
  insert into public.product_media (product_id,media_asset_id,display_order,is_primary,alt_text)
    values (v_product,v_asset,0,p_primary,'')
    on conflict (product_id,media_asset_id) do update set is_primary=excluded.is_primary;
  return v_product;
end;
$$;
revoke all on function public.attach_owner_product_image(text,uuid,boolean) from public, anon;
grant execute on function public.attach_owner_product_image(text,uuid,boolean) to authenticated;

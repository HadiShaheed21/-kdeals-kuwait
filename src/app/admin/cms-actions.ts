'use server';

import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { getAdminAuthorization } from '@/lib/supabase/admin-auth';
import { createClient } from '@/lib/supabase/server';
import { toKwdNumeric } from '@/lib/supabase/cms/mappers';
import { mapCmsSnapshotToLocalShape } from '@/lib/supabase/cms/mappers';
import { readAdminCmsSnapshot } from '@/lib/supabase/cms/repository';
import type { AdminCategory, AdminProduct, HomepageSection, StoreSettings } from '@/lib/admin-repository';
import type { AdminBanner } from '@/lib/admin-repository';

const stagingProjectRef = 'ncjtivoghlbbqlkfxrzs';
const productionProjectRef = 'lxqwlxnysrsryprqnbxq';

function cmsTarget(): 'staging' | 'production' | null {
  const mode = process.env.KDEALS_ADMIN_REMOTE_WRITES;
  const project = mode === 'staging' ? stagingProjectRef : mode === 'production' ? productionProjectRef : null;
  return project && process.env.NEXT_PUBLIC_SUPABASE_URL === `https://${project}.supabase.co` ? mode as 'staging' | 'production' : null;
}

async function requireCmsOwner(readOnly = false) {
  if (!cmsTarget()) throw new Error('Remote CMS writes are disabled for this project.');
  if (!readOnly && cmsTarget() === 'production' && process.env.KDEALS_PRODUCTION_CMS_RELEASE !== 'approved') throw new Error('Production CMS writes are disabled pending launch approval.');
  const authorization = await getAdminAuthorization();
  if (authorization.status !== 'authorized' || authorization.role !== 'owner') throw new Error('An active owner administrator session is required.');
  return createClient();
}

function revalidateStorefront() {
  // Both /en and /ar are below the customer layout.
  revalidatePath('/', 'layout');
}

export async function loadRemoteAdminStore() {
  if (!cmsTarget()) throw new Error('Remote CMS mode is not enabled for this project.');
  await requireCmsOwner(true);
  return mapCmsSnapshotToLocalShape(await readAdminCmsSnapshot());
}

export async function getRemoteCmsMode(): Promise<boolean> {
  return cmsTarget() !== null;
}

export async function getProductionCmsRestrictions(): Promise<boolean> {
  return cmsTarget() === 'production';
}

export async function initializeCleanCms(_previous: { message?: string; error?: string }, form: FormData): Promise<{ message?: string; error?: string }> {
  try {
    const target = cmsTarget();
    if (!target || process.env.KDEALS_CMS_INITIALIZATION !== target) throw new Error('CMS initialization is disabled for this environment.');
    if (form.get('confirmation') !== 'INITIALIZE') throw new Error('Type INITIALIZE to confirm.');
    const client = await requireCmsOwner();
    const { data, error } = await client.rpc('initialize_owner_clean_cms');
    if (error || !data?.initialized) throw new Error('Initialization failed. Existing records were not overwritten; check database prerequisites and retry.');
    revalidateStorefront();
    return { message: 'Initialization completed. Existing records were preserved; no products or media were added.' };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Initialization failed.' };
  }
}

export async function listRemoteMedia(kind: 'image' | 'document' = 'image') {
  const client = await requireCmsOwner(true);
  const { data, error } = await client.from('media_assets').select('id,kind,mime_type,original_filename,alt_text,storage_bucket,storage_path,created_at').eq('kind', kind).order('created_at', { ascending: false });
  if (error) throw new Error('Could not load remote media.');
  return data ?? [];
}

export async function getRemoteMediaPreview(assetId: string): Promise<string> {
  const client = await requireCmsOwner(true);
  const { data: asset, error } = await client.from('media_assets').select('storage_bucket,storage_path').eq('id', assetId).maybeSingle();
  if (error || !asset) throw new Error('Media asset was not found.');
  const { data, error: urlError } = await client.storage.from(asset.storage_bucket).createSignedUrl(asset.storage_path, 120);
  if (urlError || !data?.signedUrl) throw new Error('Could not create a private media preview.');
  return data.signedUrl;
}

export async function saveRemoteCategory(category: AdminCategory): Promise<void> {
  const client = await requireCmsOwner();
  let parentId: string | null = null;
  if (category.parentId) {
    const { data: parent, error: parentError } = await client.from('categories').select('id').eq('legacy_id', category.parentId).maybeSingle();
    if (parentError || !parent || category.parentId === category.id) throw new Error('Choose a valid parent category.');
    parentId = parent.id;
  }
  const { error } = await client.from('categories').upsert({
    legacy_id: category.id,
    slug: category.id,
    title_en: category.titleEn,
    title_ar: category.titleAr,
    description_en: category.descriptionEn ?? '',
    description_ar: category.descriptionAr ?? '',
    parent_id: parentId,
    enabled: category.active,
    show_on_homepage: category.showOnHomepage,
    show_in_navigation: category.showInNavigation,
    display_order: category.displayOrder,
    nav_label_en: category.navLabelEn ?? null,
    nav_label_ar: category.navLabelAr ?? null,
    nav_destination: category.navDestination ?? `/categories/${category.id}`,
  }, { onConflict: 'legacy_id' });
  if (error) throw new Error('Could not save the category to Supabase.');
  revalidateStorefront();
}

export async function saveRemoteProduct(product: AdminProduct): Promise<void> {
  const client = await requireCmsOwner();
  if (product.originalPrice < product.price) throw new Error('Compare-at price cannot be lower than the selling price.');
  const variantIds = new Set<string>();
  for (const variant of product.variants ?? []) {
    if (!variant.id || variantIds.has(variant.id) || !Number.isSafeInteger(variant.stock) || variant.stock < 0 || !Number.isFinite(variant.priceAdjustment) || Math.abs(variant.priceAdjustment) >= 10_000_000 || product.price + variant.priceAdjustment < 0) throw new Error('Check variant IDs, prices and stock before saving.');
    variantIds.add(variant.id);
  }
  const { data, error } = await client.rpc('save_owner_product_transactional', { p_product: { ...product, variants: product.variants ?? [] } });
  if (error || !data) {
    if (error?.code === '40001' || (error?.code === 'P0001' && /^(Product has changed; reload before saving|Product no longer exists; reload before saving|Product changed during save; reload)$/.test(error.message))) throw new Error('This product changed since it was opened. Refresh and review your changes before saving.');
    if (error?.code === '42501') throw new Error('An active owner session is required to save this product.');
    if (error?.code === '22023' || error?.code === '23514' || error?.code === '23502' || error?.code === '22P02') throw new Error('The product was not saved. Check its category, bilingual names, prices, stock and variants.');
    if (error?.code === '23505') throw new Error('The product was not saved. Its slug, SKU or a variant SKU is already in use.');
    throw new Error('The product was not saved. The atomic save service may be unavailable; contact the administrator.');
  }
  revalidateStorefront(); revalidatePath('/products');
}

export async function setRemoteProductVisibility(productLegacyId: string, visible: boolean, revision?: number): Promise<void> {
  const client = await requireCmsOwner();
  if (!Number.isSafeInteger(revision)) throw new Error('Refresh the product before changing visibility.');
  const { data, error } = await client.from('products').update({ status: visible ? 'published' : 'draft' }).eq('legacy_id', productLegacyId).eq('cms_revision', revision).select('id').maybeSingle();
  if (error || !data) throw new Error('Could not change product visibility. The product may have changed; refresh and try again.');
  revalidateStorefront(); revalidatePath('/products');
}

export async function saveRemoteStoreSettings(settings: StoreSettings, whatsappNumber: string): Promise<void> {
  const client = await requireCmsOwner();
  const { error } = await client.from('store_settings').upsert({ singleton: true, display_name: settings.displayName, contact_phone: settings.contactPhone, contact_email: settings.contactEmail, whatsapp_number: whatsappNumber, delivery_info: settings.deliveryInfo, delivery_message_en: settings.deliveryMessageEn, delivery_message_ar: settings.deliveryMessageAr, announcement_en: settings.announcementEn, announcement_ar: settings.announcementAr, announcement_visible: settings.announcementVisible, free_delivery_threshold: settings.freeDeliveryThreshold === undefined ? null : toKwdNumeric(settings.freeDeliveryThreshold) }, { onConflict: 'singleton' });
  if (error) throw new Error('Could not save store settings to Supabase.');
  revalidateStorefront();
}

export async function saveRemoteHomepageSection(section: HomepageSection): Promise<void> {
  const client = await requireCmsOwner();
  const { error } = await client.from('homepage_sections').upsert({ section_key: section.id, enabled: section.visible, display_order: section.displayOrder, title_en: section.titleEn ?? '', title_ar: section.titleAr ?? '', subtitle_en: section.subtitleEn ?? '', subtitle_ar: section.subtitleAr ?? '', max_products: section.maxProducts ?? null, theme: section.theme ?? 'default' }, { onConflict: 'section_key' });
  if (error) throw new Error('Could not save the homepage section to Supabase.');
  revalidateStorefront();
}

export async function saveRemoteBanner(banner: AdminBanner): Promise<void> {
  const client = await requireCmsOwner();
  const { data: existing, error: readError } = await client.from('banners').select('desktop_image_asset_id,mobile_image_asset_id').eq('legacy_id', banner.id).maybeSingle();
  if (readError) throw new Error('Could not load existing banner images.');
  const { error } = await client.from('banners').upsert({ legacy_id: banner.id, title_en: banner.titleEn, title_ar: banner.titleAr, subtitle_en: banner.subtitleEn, subtitle_ar: banner.subtitleAr, cta_label_en: banner.ctaLabelEn, cta_label_ar: banner.ctaLabelAr, destination: banner.destination, enabled: banner.enabled, display_order: banner.displayOrder, desktop_image_asset_id: existing?.desktop_image_asset_id ?? null, mobile_image_asset_id: existing?.mobile_image_asset_id ?? null }, { onConflict: 'legacy_id' });
  if (error) throw new Error('Could not save the banner to Supabase.');
  revalidateStorefront();
}

export async function saveRemoteNavigation(category: AdminCategory): Promise<void> {
  const client = await requireCmsOwner();
  const destination = category.navDestination || `/categories/${category.id}`;
  if (!destination.startsWith('/') || destination.startsWith('//') || destination.includes('\\') || !(destination === '/products' || destination === '/search' || destination === '/categories' || /^\/categories\/[a-z0-9-]+$/.test(destination))) throw new Error('Choose a supported internal destination.');
  const { data: remoteCategory, error: categoryError } = await client.from('categories').select('id').eq('legacy_id', category.id).maybeSingle();
  if (categoryError || !remoteCategory) throw new Error('Save the category to Supabase before saving its navigation entry.');
  const values = { category_id: remoteCategory.id, label_en: category.navLabelEn || category.titleEn, label_ar: category.navLabelAr || category.titleAr, destination, enabled: category.active && category.showInNavigation, display_order: category.displayOrder };
  const { data: existing, error: readError } = await client.from('navigation_entries').select('id').eq('category_id', remoteCategory.id).maybeSingle();
  if (readError) throw new Error('Could not load the navigation entry.');
  const { error } = existing ? await client.from('navigation_entries').update(values).eq('id', existing.id) : await client.from('navigation_entries').insert(values);
  if (error) throw new Error('Could not save navigation to Supabase.');
  const { error: categoryUpdateError } = await client.from('categories').update({ nav_label_en: values.label_en, nav_label_ar: values.label_ar, nav_destination: destination, show_in_navigation: category.showInNavigation, display_order: category.displayOrder }).eq('id', remoteCategory.id);
  if (categoryUpdateError) throw new Error('Navigation was saved, but the category display settings failed. Refresh before retrying.');
  revalidateStorefront();
}

const imageMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

function hasExpectedSignature(bytes: Uint8Array, mimeType: string): boolean {
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === 'image/png') return bytes.length >= 8 && bytes.slice(0, 8).every((value, index) => value === [137, 80, 78, 71, 13, 10, 26, 10][index]);
  return bytes.length >= 12 && new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP';
}

/** Uploads authenticated admin media into private Storage after server-side type, size and magic-byte validation. */
export async function uploadRemoteMedia(formData: FormData): Promise<{ assetId: string }> {
  const client = await requireCmsOwner();
  const file = formData.get('file');
  const purpose = formData.get('purpose');
  if (!(file instanceof File) || (purpose !== 'product' && purpose !== 'category' && purpose !== 'banner' && purpose !== 'document')) throw new Error('Invalid media upload request.');
  const isDocument = purpose === 'document';
  const validMime = isDocument ? file.type === 'application/pdf' : imageMimeTypes.has(file.type);
  const maxBytes = isDocument ? 15 * 1024 * 1024 : 8 * 1024 * 1024;
  if (!validMime || file.size <= 0 || file.size > maxBytes) throw new Error('The selected file type or size is not allowed.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const signatureValid = isDocument ? bytes.length >= 5 && new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-' : hasExpectedSignature(bytes, file.type);
  if (!signatureValid) throw new Error('The selected file does not match its declared type.');
  const assetId = randomUUID();
  const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'pdf';
  const bucket = isDocument ? 'product-documents' : purpose === 'banner' ? 'site-banners' : 'product-images';
  const path = `admin/${assetId}.${extension}`;
  const { error: uploadError } = await client.storage.from(bucket).upload(path, bytes, { contentType: file.type, upsert: false });
  if (uploadError) throw new Error('Could not upload the private media object.');
  const { error: assetError } = await client.from('media_assets').insert({ id: assetId, storage_bucket: bucket, storage_path: path, kind: isDocument ? 'document' : 'image', mime_type: file.type, byte_size: file.size, original_filename: file.name, alt_text: String(formData.get('alt') ?? '') });
  if (assetError) {
    // A failed response may be ambiguous; do not delete an object that may have a committed record.
    throw new Error('The media record could not be confirmed. An unused private object may require cleanup.');
  }
  return { assetId };
}

export async function attachRemoteProductMedia(productLegacyId: string, assetId: string, primary = false, expectedRevision?: number, direction?: 'left' | 'right'): Promise<number> {
  const client = await requireCmsOwner();
  if (!Number.isSafeInteger(expectedRevision)) throw new Error('Refresh the product before attaching an image.');
  // Production gallery updates must use the revision-checked transaction added
  // by 20261218000000. The legacy one-image RPC does not synchronize gallery
  // order/documents with the product revision and can leave the editor stale.
  const { data: product, error: productError } = await client
    .from('products')
    .select('id,cms_revision')
    .eq('legacy_id', productLegacyId)
    .maybeSingle();
  if (productError || !product || !Number.isSafeInteger(product.cms_revision)) throw new Error('Refresh the product before attaching an image.');
  const [{ data: media, error: mediaError }, { data: documents, error: documentsError }] = await Promise.all([
    client.from('product_media').select('media_asset_id,display_order,is_primary').eq('product_id', product.id).order('is_primary', { ascending: false }).order('display_order'),
    client.from('product_documents').select('media_asset_id,label_en,label_ar').eq('product_id', product.id).order('display_order'),
  ]);
  if (mediaError || documentsError) throw new Error('Could not load the current product gallery. Refresh and try again.');
  const imageIds = (media ?? []).map((item) => item.media_asset_id);
  const existingIndex = imageIds.indexOf(assetId);
  if (direction) {
    if (direction !== 'left' && direction !== 'right') throw new Error('Invalid image ordering request.');
    const nextIndex = existingIndex + (direction === 'left' ? -1 : 1);
    if (existingIndex < 0 || nextIndex < 0 || nextIndex >= imageIds.length) throw new Error('Could not change the image order. Refresh and try again.');
    [imageIds[existingIndex], imageIds[nextIndex]] = [imageIds[nextIndex], imageIds[existingIndex]];
  } else {
    if (existingIndex >= 0) imageIds.splice(existingIndex, 1);
    if (primary) imageIds.unshift(assetId); else imageIds.push(assetId);
  }
  const { data, error } = await client.rpc('sync_owner_product_assets', {
    p_product_legacy_id: productLegacyId,
    p_revision: expectedRevision,
    p_images: imageIds,
    p_documents: (documents ?? []).map((item) => ({ assetId: item.media_asset_id, labelEn: item.label_en, labelAr: item.label_ar })),
  });
  if (error || !Number.isSafeInteger(data)) throw new Error('Could not attach the product image. The gallery may have changed; refresh and try again.');
  revalidateStorefront(); revalidatePath(`/products/${productLegacyId}`);
  return data as number;
}

export async function attachRemoteProductDocument(productLegacyId: string, assetId: string, labelEn: string, labelAr: string): Promise<void> {
  const client = await requireCmsOwner();
  const { data: product } = await client.from('products').select('id').eq('legacy_id', productLegacyId).maybeSingle();
  if (!product) throw new Error('Save the product to Supabase before attaching a document.');
  const { error } = await client.from('product_documents').insert({ product_id: product.id, media_asset_id: assetId, label_en: labelEn, label_ar: labelAr, display_order: 0 });
  if (error) throw new Error('Could not attach the product document.');
}

export async function setRemoteCategoryImage(categoryLegacyId: string, assetId: string): Promise<void> {
  const client = await requireCmsOwner();
  const { data, error } = await client.from('categories').update({ image_asset_id: assetId }).eq('legacy_id', categoryLegacyId).select('id').maybeSingle();
  if (error || !data) throw new Error('Could not update the category image. Save the category first.');
  revalidateStorefront();
}

export async function setRemoteBannerImage(bannerLegacyId: string, assetId: string | null, target: 'desktop' | 'mobile'): Promise<void> {
  const client = await requireCmsOwner();
  const patch = target === 'desktop' ? { desktop_image_asset_id: assetId } : { mobile_image_asset_id: assetId };
  const { data, error } = await client.from('banners').update(patch).eq('legacy_id', bannerLegacyId).select('id').maybeSingle();
  if (error || !data) throw new Error('Could not update the banner image. Save the banner first.');
  revalidateStorefront();
}

export async function deleteRemoteBanner(bannerLegacyId: string): Promise<void> {
  const client = await requireCmsOwner();
  const { data, error } = await client.from('banners').delete().eq('legacy_id', bannerLegacyId).select('id').maybeSingle();
  if (error || !data) throw new Error('Could not delete the banner from Supabase.');
  revalidateStorefront();
}

export type RemoteProductDocument = { assetId: string; labelEn: string; labelAr: string };

/** Replaces a gallery and its documents in one revision-checked transaction. */
export async function syncRemoteProductAssets(productLegacyId: string, revision: number | undefined, imageAssetIds: string[], documents: RemoteProductDocument[]): Promise<void> {
  const client = await requireCmsOwner();
  if (!Number.isSafeInteger(revision) || new Set(imageAssetIds).size !== imageAssetIds.length || new Set(documents.map((item) => item.assetId)).size !== documents.length) throw new Error('Refresh the product before changing its attachments.');
  const { data, error } = await client.rpc('sync_owner_product_assets', {
    p_product_legacy_id: productLegacyId,
    p_revision: revision,
    p_images: imageAssetIds,
    p_documents: documents.map((item) => ({ assetId: item.assetId, labelEn: item.labelEn, labelAr: item.labelAr })),
  });
  if (error || !data) throw new Error('Could not save product attachments. The product may have changed; refresh and try again.');
  revalidateStorefront(); revalidatePath(`/products/${productLegacyId}`);
}

export async function archiveRemoteProduct(productLegacyId: string, revision?: number): Promise<void> {
  const client = await requireCmsOwner();
  if (!Number.isSafeInteger(revision)) throw new Error('Refresh the product before archiving.');
  const { data, error } = await client.from('products').update({ status: 'archived' }).eq('legacy_id', productLegacyId).eq('cms_revision', revision).select('id').maybeSingle();
  if (error || !data) throw new Error('Could not archive the product. It may have changed; refresh and try again.');
  revalidateStorefront(); revalidatePath('/products');
}

type ProductActionResult<T> = { ok: true; value: T } | { ok: false; message: string };

function productActionError(error: unknown): string {
  const allowed = [
    'This product changed since it was opened. Refresh and review your changes before saving.',
    'An active owner session is required to save this product.',
    'An active owner administrator session is required.',
    'Compare-at price cannot be lower than the selling price.',
    'Check variant IDs, prices and stock before saving.',
    'The product was not saved. Check its category, bilingual names, prices, stock and variants.',
    'The product was not saved. Its slug, SKU or a variant SKU is already in use.',
    'Could not change product visibility. The product may have changed; refresh and try again.',
    'Could not archive the product. It may have changed; refresh and try again.',
    'Refresh the product before changing visibility.',
    'Refresh the product before archiving.',
    'Refresh the product before attaching an image.',
    'Could not attach the product image. The gallery may have changed; refresh and try again.',
    'Could not change the image order. Refresh and try again.',
  ];
  return error instanceof Error && allowed.includes(error.message) ? error.message : 'The operation could not be completed. Your unsaved edits are preserved; refresh the dashboard and try again.';
}

export async function saveProductResult(product: AdminProduct): Promise<ProductActionResult<null>> {
  try { await saveRemoteProduct(product); return { ok: true, value: null }; }
  catch (error) { return { ok: false, message: productActionError(error) }; }
}

export async function setProductVisibilityResult(id: string, visible: boolean, revision?: number): Promise<ProductActionResult<null>> {
  try { await setRemoteProductVisibility(id, visible, revision); return { ok: true, value: null }; }
  catch (error) { return { ok: false, message: productActionError(error) }; }
}

export async function archiveProductResult(id: string, revision?: number): Promise<ProductActionResult<null>> {
  try { await archiveRemoteProduct(id, revision); return { ok: true, value: null }; }
  catch (error) { return { ok: false, message: productActionError(error) }; }
}

export async function attachProductMediaResult(id: string, assetId: string, primary: boolean, revision?: number, direction?: 'left' | 'right'): Promise<ProductActionResult<number>> {
  try { return { ok: true, value: await attachRemoteProductMedia(id, assetId, primary, revision, direction) }; }
  catch (error) { return { ok: false, message: productActionError(error) }; }
}

export async function deleteRemoteCategory(categoryLegacyId: string, replacementLegacyId: string): Promise<void> {
  const client = await requireCmsOwner();
  const { data: source } = await client.from('categories').select('id').eq('legacy_id', categoryLegacyId).maybeSingle();
  if (!source) throw new Error('Category was not found in Supabase.');
  const { count, error: countError } = await client.from('products').select('id', { count: 'exact', head: true }).eq('category_id', source.id);
  if (countError || count === null) throw new Error('Could not check category products.');
  if (count > 0) {
    const { data: replacement } = await client.from('categories').select('id').eq('legacy_id', replacementLegacyId).eq('enabled', true).maybeSingle();
    if (!replacement || source.id === replacement.id) throw new Error('Choose a valid replacement category.');
    const { error: reassignError } = await client.from('products').update({ category_id: replacement.id }).eq('category_id', source.id);
    if (reassignError) throw new Error('Could not reassign category products.');
  }
  const { data: deleted, error } = await client.from('categories').delete().eq('id', source.id).select('id').maybeSingle();
  if (error || !deleted) throw new Error('Could not delete the category. Products may have been reassigned; refresh before retrying.');
  revalidateStorefront(); revalidatePath('/categories');
}

export async function saveRemoteHomepageProducts(sectionKey: HomepageSection['id'], productLegacyIds: string[]): Promise<void> {
  const client = await requireCmsOwner();
  const { data: section } = await client.from('homepage_sections').select('id').eq('section_key', sectionKey).maybeSingle();
  if (!section) throw new Error('Save the homepage section before selecting products.');
  const { data: products, error: productsError } = productLegacyIds.length ? await client.from('products').select('id,legacy_id,status').in('legacy_id', productLegacyIds) : { data: [], error: null };
  if (productsError) throw new Error('Could not validate selected products.');
  if ((products ?? []).length !== productLegacyIds.length || products?.some((product) => product.status !== 'published')) throw new Error('Only existing published products can be selected.');
  const byLegacyId = new Map((products ?? []).map((product) => [product.legacy_id, product.id]));
  const { error: removeError } = await client.from('homepage_section_products').delete().eq('section_id', section.id);
  if (removeError) throw new Error('Could not replace section products.');
  if (productLegacyIds.length) { const { error } = await client.from('homepage_section_products').insert(productLegacyIds.map((legacyId, display_order) => ({ section_id: section.id, product_id: byLegacyId.get(legacyId), display_order }))); if (error) throw new Error('Could not save section products.'); }
  revalidateStorefront();
}

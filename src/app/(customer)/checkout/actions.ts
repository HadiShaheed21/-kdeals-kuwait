'use server';

import type { CartItem } from '@/lib/cart';
import { createWhatsAppOrderUrl, validateCheckoutDetails, type CheckoutDetails } from '@/lib/checkout';
import type { Locale } from '@/lib/i18n/config';
import { readPublicCmsSnapshot } from '@/lib/supabase/cms/repository';
import { mapCmsSnapshotToLocalShape } from '@/lib/supabase/cms/mappers';
import { isSupabaseStorefrontEnabled } from '@/lib/storefront-data-source';
import { createClient } from '@supabase/supabase-js';
import { validateOrderCatalog } from '@/lib/validate-order-catalog';

/** Recheck the cart against the anonymous, published catalog immediately before composing an enquiry. */
export async function prepareWhatsAppOrder(items: CartItem[], details: CheckoutDetails, locale: Locale): Promise<{ url?: string; error?: string }> {
  if (locale !== 'en' && locale !== 'ar') return { error: 'invalid' };
  if (!Array.isArray(items) || items.length === 0 || items.length > 100 || !details || typeof details !== 'object') return { error: 'invalid' };
  const fields: Array<keyof CheckoutDetails> = ['fullName', 'phone', 'alternatePhone', 'governorate', 'area', 'block', 'street', 'building', 'floorApartment', 'notes'];
  if (fields.some((field) => typeof details[field] !== 'string' || details[field].length > 500) || Object.keys(validateCheckoutDetails(details, locale)).length) return { error: 'invalid' };
  // Browser-local CMS data is not a shared or authoritative inventory source.
  if (!isSupabaseStorefrontEnabled()) return { error: 'catalog_unavailable' };
  try {
    const snapshot = await readPublicCmsSnapshot();
    const store = mapCmsSnapshotToLocalShape(snapshot);
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !serviceKey || /[<>]/.test(supabaseUrl) || /[<>]/.test(serviceKey)) return { error: 'catalog_unavailable' };
    // Public RLS hides disabled variants. A server-only read is needed to
    // distinguish products with no variants from those with only disabled ones.
    const productIds = store.products.filter((product) => items.some((item) => item?.productId === product.id)).map((product) => product.id);
    const remoteIds = snapshot.products.filter((product) => productIds.includes(product.legacy_id || product.id)).map((product) => product.id);
    const hasVariants = new Set<string>();
    if (remoteIds.length) {
      const privileged = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await privileged.from('product_variants').select('product_id').in('product_id', remoteIds).range(offset, offset + 999);
        if (error || !data) return { error: 'catalog_unavailable' };
        data.forEach((row) => hasVariants.add(row.product_id));
        if (data.length < 1000) break;
      }
    }
    if (!/^965[2569]\d{7}$/.test(store.whatsappNumber.replace(/\D/g, ''))) return { error: 'catalog_unavailable' };
    const variantProductIds = new Set(snapshot.products.filter((row) => hasVariants.has(row.id)).map((row) => row.legacy_id || row.id));
    const validated = validateOrderCatalog(items, store.products, variantProductIds);
    if (!validated) return { error: 'catalog_changed' };
    return { url: createWhatsAppOrderUrl(validated, details, locale, store.whatsappNumber) };
  } catch {
    return { error: 'catalog_unavailable' };
  }
}

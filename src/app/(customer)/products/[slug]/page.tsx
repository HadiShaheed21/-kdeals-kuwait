
import type { Metadata } from 'next';

import { getProductBySlug } from '@/services/products-extended';
import CmsProductDetail from './CmsProductDetail';
import { isSupabaseStorefrontEnabled } from '@/lib/storefront-data-source';
import { readPublicCmsSnapshot } from '@/lib/supabase/cms/repository';
import { createClient } from '@supabase/supabase-js';

export const instant = false;

interface ProductDetailPageProps {
  params: Promise<{
    slug: string;
  }>;
  searchParams: Promise<{
    variant?: string | string[];
  }>;
}

export async function generateMetadata({
  params,
}: Pick<ProductDetailPageProps, 'params'>): Promise<Metadata> {
  const { slug } = await params;

  const product = getProductBySlug(slug);

  return {
    title: product
      ? `${product.nameEn} — K DEALS`
      : 'Product — K DEALS Kuwait',
    description:
      product?.descriptionEn ||
      'Shop products at K DEALS Kuwait.',
  };
}

export default async function ProductDetailPage({
  params,
  searchParams,
}: ProductDetailPageProps) {
  const { slug } = await params;
  const { variant } = await searchParams;

  const initialVariantId = Array.isArray(variant)
    ? variant[0]
    : variant;

  // Public RLS hides disabled variants, so an empty public list does not prove
  // that a product has no variants. Only inspect a publicly visible product.
  let variantAvailability: 'local' | 'available' | 'unavailable' = 'local';
  let catalogIdentifier = slug;
  if (isSupabaseStorefrontEnabled()) {
    variantAvailability = 'unavailable';
    try {
      const snapshot = await readPublicCmsSnapshot();
      const product = snapshot.products.find((item) => item.slug === slug || item.id === slug || item.legacy_id === slug);
      // The storefront model uses a legacy ID when one exists. Normalize a
      // database UUID to that same identifier before resolving in the client.
      if (product) catalogIdentifier = product.legacy_id || product.id;
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (product && url && key && !key.includes('<') && !key.includes('>')) {
        const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
        const { count, error } = await client.from('product_variants').select('id', { count: 'exact', head: true }).eq('product_id', product.id);
        if (!error && count !== null && (count === 0 || snapshot.variants.some((item) => item.product_id === product.id && item.enabled && item.stock > 0))) {
          variantAvailability = 'available';
        }
      }
    } catch {
      // Fail closed if the public catalog or variant status cannot be checked.
    }
  }

  return (
    <CmsProductDetail
      slug={catalogIdentifier}
      initialVariantId={initialVariantId}
      variantAvailability={variantAvailability}
    />
  );
}


import type { Metadata } from 'next';

import { getProductBySlug } from '@/services/products-extended';
import CmsProductDetail from './CmsProductDetail';
import { isSupabaseStorefrontEnabled } from '@/lib/storefront-data-source';
import { readPublicCmsSnapshot } from '@/lib/supabase/cms/repository';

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

  // The public snapshot already contains every sellable (enabled) variant.
  // Do not make availability depend on a separate service-role lookup: a
  // missing or temporarily unavailable signing key must not turn an in-stock
  // product into "Out of stock" on the storefront.
  let variantAvailability: 'local' | 'available' | 'unavailable' = 'local';
  let catalogIdentifier = slug;
  if (isSupabaseStorefrontEnabled()) {
    variantAvailability = 'unavailable';
    try {
      const snapshot = await readPublicCmsSnapshot();
      const product = snapshot.products.find((item) => item.slug === slug || item.id === slug || item.legacy_id === slug);
      // The storefront model uses a legacy ID when one exists. Normalize a
      // database UUID to that same identifier before resolving in the client.
      if (product) {
        catalogIdentifier = product.legacy_id || product.id;
        const sellableVariants = snapshot.variants.filter((item) => item.product_id === product.id && item.enabled);
        variantAvailability = sellableVariants.length === 0 || sellableVariants.some((item) => item.stock > 0)
          ? 'available'
          : 'unavailable';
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

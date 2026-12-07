
'use client';

import Link from 'next/link';
import { useStorefrontData } from '@/context/StorefrontDataContext';
import type { DemoProduct } from '@/services/products-extended';
import ProductDetailClient from './ProductDetailClient';

interface Props {
  slug: string;
  initialVariantId?: string;
  variantAvailability: 'local' | 'available' | 'unavailable';
}

export default function CmsProductDetail({
  slug,
  initialVariantId,
  variantAvailability,
}: Props) {
  const store = useStorefrontData();
  const normalizedSlug = slug.trim().toLowerCase();

  // Use the same CMS catalog as the category listings.
  const cmsProduct = store.products.find(
    (item) =>
      item.slug?.toLowerCase() === normalizedSlug ||
      item.id.toLowerCase() === normalizedSlug
  );

  // Do not expose products explicitly marked inactive.
  if (cmsProduct?.active === false) {
    return <ProductUnavailable />;
  }

  const product: DemoProduct | undefined = cmsProduct
    ? {
        id: cmsProduct.id,
        slug: cmsProduct.slug || cmsProduct.id,
        nameEn: cmsProduct.nameEn,
        nameAr: cmsProduct.nameAr,
        descriptionEn: cmsProduct.descriptionEn,
        descriptionAr: cmsProduct.descriptionAr,
        image: cmsProduct.image,
        images: cmsProduct.mediaIds?.length
          ? cmsProduct.mediaIds
          : [cmsProduct.image],
        originalPrice: cmsProduct.originalPrice,
        price: cmsProduct.price,
        discountPercent: cmsProduct.discountPercent,
        stock: cmsProduct.stock,
        categoryId: cmsProduct.categoryId,
        isBestseller: cmsProduct.isBestseller,
        isNew: cmsProduct.isNew,
        badgeLabel: cmsProduct.badgeLabel,
        variants: cmsProduct.variants
          ?.filter((variant) => variant.active !== false)
          .map((variant) => ({
            id: variant.id,
            nameEn: variant.nameEn,
            nameAr: variant.nameAr,
            attributes: Object.fromEntries(
              Object.entries(variant.attributes ?? {}).map(
                ([key, value]) => [key, String(value)]
              )
            ),
            priceAdjustment: variant.priceAdjustment,
            stock: variant.stock,
          })),
      }
    : undefined;

  if (!product) {
    return <ProductUnavailable />;
  }

  return (
    <ProductDetailClient
      product={product}
      initialVariantId={initialVariantId}
      variantAvailability={variantAvailability}
    />
  );
}

function ProductUnavailable() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-20 text-center">
      <h1 className="text-2xl font-bold text-slate-900">
        Product not found
      </h1>

      <p className="mt-3 text-slate-500">
        This product is unavailable or has been removed.
      </p>

      <Link
        href="/products"
        className="mt-6 inline-block rounded-xl bg-orange-500 px-6 py-3 font-semibold text-white"
      >
        Explore Products
      </Link>
    </main>
  );
}

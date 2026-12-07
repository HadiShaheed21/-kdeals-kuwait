
'use client';

import { Heart, Minus, Plus, ShoppingCart } from 'lucide-react';
import { useState } from 'react';
import Link from 'next/link';

import { useCart } from '@/context/CartContext';
import { useWishlist } from '@/context/WishlistContext';
import { useI18n } from '@/lib/i18n';
import { formatKwd } from '@/lib/currency';
import { getProductBySlug } from '@/services/products-extended';
import { useStorefrontData } from '@/context/StorefrontDataContext';
import { mediaRef } from '@/lib/media-repository';
import { ManagedDownload, ManagedImage } from '@/ui/media/ManagedImage';

type Product = NonNullable<ReturnType<typeof getProductBySlug>>;

interface ProductDetailClientProps {
  product: Product;
  initialVariantId?: string;
  variantAvailability: 'local' | 'available' | 'unavailable';
}

export default function ProductDetailClient({
  product,
  initialVariantId,
  variantAvailability,
}: ProductDetailClientProps) {
  const { t, locale } = useI18n();
  const store = useStorefrontData();
  const { add } = useCart();
  const { toggle, isIn } = useWishlist();

  const managedProduct = store.products.find((item) => item.id === product.id || item.slug === product.slug);
  const displayProduct = managedProduct ? { ...product, ...managedProduct, variants: managedProduct.variants ?? product.variants } : product;
  const unavailable = Boolean(managedProduct && !managedProduct.active);
  const [quantity, setQuantity] = useState(1);

  const allImages = managedProduct?.mediaIds?.length
    ? managedProduct.mediaIds.map((mediaId) =>
        mediaId.startsWith('/') || mediaId.startsWith('http')
          ? mediaId
          : mediaRef(mediaId)
      )
    : managedProduct?.image
      ? [managedProduct.image]
      : product.images?.length
        ? product.images
        : [displayProduct.image];
  const images = allImages.length > 0 ? allImages : [displayProduct.image];

  // Fall back to the latest CMS image when gallery data changes after hydration.
  const [chosenImage, setSelectedImage] = useState<string | null>(null);
  const selectedImage = chosenImage && images.includes(chosenImage)
    ? chosenImage
    : images[0];

  const [selectedVariantId, setSelectedVariantId] = useState(
    initialVariantId || ''
  );

  const availableVariants = displayProduct.variants?.filter((variant) => !('active' in variant) || variant.active) ?? [];
  const selectedVariant = availableVariants.find(
    (variant) => variant.id === selectedVariantId
  );
  const needsVariant = (displayProduct.variants?.length ?? 0) > 0 && !selectedVariant;

  const effectivePrice = selectedVariant
    ? displayProduct.price + selectedVariant.priceAdjustment
    : displayProduct.price;

  const effectiveStock = selectedVariant
    ? selectedVariant.stock
    : displayProduct.stock;

  const noAvailableVariants = (displayProduct.variants?.length ?? 0) > 0 && !availableVariants.some((variant) => variant.stock > 0);
  const isOutOfStock = unavailable || variantAvailability === 'unavailable' || noAvailableVariants || (selectedVariant ? effectiveStock <= 0 : availableVariants.length === 0 && effectiveStock <= 0);
  const isInWishlist = isIn(product.id);

  const displayOriginalPrice =
    displayProduct.originalPrice > displayProduct.price
      ? formatKwd(displayProduct.originalPrice)
      : null;

  const handleQuantityChange = (delta: number) => {
    setQuantity((current) =>
      Math.min(
        effectiveStock,
        Math.max(1, current + delta)
      )
    );
  };

  const handleVariantChange = (variantId: string) => {
    setSelectedVariantId(variantId);
    setQuantity(1);
  };

  const handleAddToCart = () => {
    if (isOutOfStock || needsVariant) return;

    add({
      productId: displayProduct.id,
      variantId: selectedVariant?.id,
      name: displayProduct.nameEn,
      nameAr: displayProduct.nameAr,
      price: effectivePrice,
      quantity,
      image: displayProduct.image,
      attributes: selectedVariant?.attributes,
    });
  };

  const handleWishlistToggle = () => {
    toggle(displayProduct.id);
  };

  return (
    <div className="container py-5 sm:py-8">
      <nav className="mb-4 flex min-w-0 items-center gap-2 overflow-hidden text-sm text-slate-500 sm:mb-6">
        <Link href={`/${locale}`} className="hover:text-orange-600">
          {t('common.home')}
        </Link>

        <span>/</span>

        <span className="truncate text-slate-900">
          {locale === 'ar' ? displayProduct.nameAr : displayProduct.nameEn}
        </span>
      </nav>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:gap-8">

        {/* Product image gallery */}
        <div className="flex flex-col gap-3 sm:gap-4">
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-sm sm:aspect-square">
            <ManagedImage src={selectedImage} alt={displayProduct.nameEn} fill sizes="(max-width: 1024px) 100vw, 50vw" className="object-contain p-5 sm:p-8" />
          </div>

          {images.length > 1 && (
            <div className="grid grid-cols-4 gap-2">
              {images.map((img, index) => (
                <button
                  key={`${img}-${index}`}
                  type="button"
                  onClick={() => setSelectedImage(img)}
                  aria-label={`View product image ${index + 1}`}
                  aria-pressed={selectedImage === img}
                  className={`relative aspect-square rounded-xl overflow-hidden border-2 ${
                    selectedImage === img
                      ? 'border-orange-500'
                      : 'border-slate-200'
                  }`}
                >
                  <ManagedImage src={img} alt={`${displayProduct.nameEn} image ${index + 1}`} fill sizes="120px" className="object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Product information */}
        <div className="flex flex-col gap-4 sm:gap-5">
          <div>
            <h1 className="text-2xl font-extrabold leading-tight text-slate-900 lg:text-3xl">{locale === 'ar' ? displayProduct.nameAr : displayProduct.nameEn}</h1>
            <p className="mt-1 text-sm text-slate-500">{locale === 'ar' ? displayProduct.nameEn : displayProduct.nameAr}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3"><span className="text-2xl font-extrabold text-orange-600 sm:text-3xl">{formatKwd(effectivePrice, locale)}</span>{displayOriginalPrice && <span className="text-lg text-slate-400 line-through">{displayOriginalPrice}</span>}</div>
          {(displayProduct.descriptionEn || displayProduct.descriptionAr) && <p className="leading-relaxed text-slate-600">{locale === 'ar' ? displayProduct.descriptionAr || displayProduct.descriptionEn : displayProduct.descriptionEn || displayProduct.descriptionAr}</p>}
          {managedProduct?.documents?.length ? <section><h3 className="font-semibold text-slate-900">Documents</h3><div className="mt-3 flex flex-wrap gap-2">{managedProduct.documents.map((document) => <ManagedDownload key={document.mediaId} mediaId={document.mediaId} label={document.label} />)}</div></section> : null}
          {availableVariants.length > 0 && <div><h3 className="mb-3 font-semibold text-slate-900">{locale === 'ar' ? 'اختر خياراً' : 'Choose an option'}</h3><div className="flex flex-wrap gap-2">{availableVariants.map((variant, index) => <button key={variant.id} type="button" onClick={() => handleVariantChange(variant.id)} aria-pressed={selectedVariantId === variant.id} disabled={variant.stock <= 0} className={`min-h-10 rounded-xl border px-4 py-2 text-sm font-medium disabled:opacity-50 ${selectedVariantId === variant.id ? 'border-orange-500 bg-orange-50 text-orange-700' : 'border-slate-200 hover:border-orange-400'}`}>{(locale === 'ar' ? variant.nameAr || variant.nameEn : variant.nameEn || variant.nameAr) || Object.values(variant.attributes ?? {}).join(' / ') || (locale === 'ar' ? `الخيار ${index + 1}` : `Option ${index + 1}`)}</button>)}</div></div>}
          <div className={isOutOfStock ? 'font-semibold text-red-700' : 'font-semibold text-green-700'}>{isOutOfStock ? (locale === 'ar' ? 'غير متوفر' : 'Out of stock') : (locale === 'ar' ? 'متوفر' : 'In stock')}</div>
          {!isOutOfStock && <div><h3 className="mb-3 font-semibold text-slate-900">{locale === 'ar' ? 'الكمية' : 'Quantity'}</h3><div className="flex items-center gap-3"><button type="button" onClick={() => handleQuantityChange(-1)} disabled={quantity <= 1} className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 disabled:opacity-40" aria-label="Decrease quantity"><Minus className="h-4 w-4" /></button><span className="w-10 text-center font-semibold">{quantity}</span><button type="button" onClick={() => handleQuantityChange(1)} disabled={quantity >= effectiveStock} className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 disabled:opacity-40" aria-label="Increase quantity"><Plus className="h-4 w-4" /></button></div></div>}
          <div className="sticky bottom-3 z-10 flex flex-col gap-2 rounded-2xl border border-slate-100 bg-white/95 p-2 shadow-lg sm:static sm:flex-row sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none"><button type="button" onClick={handleAddToCart} disabled={isOutOfStock || needsVariant} className="inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-orange-500 px-6 py-3 font-bold text-white hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"><ShoppingCart className="h-5 w-5" />{isOutOfStock ? (locale === 'ar' ? 'غير متوفر' : 'Out of Stock') : needsVariant ? (locale === 'ar' ? 'اختر خياراً' : 'Choose an option') : 'Add to Cart'}</button><button type="button" onClick={handleWishlistToggle} aria-pressed={isInWishlist} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-200 px-5 py-3 font-semibold hover:border-orange-500"><Heart className="h-5 w-5" fill={isInWishlist ? 'currentColor' : 'none'} />{isInWishlist ? 'Saved' : 'Add to Wishlist'}</button></div>
          {!isOutOfStock && <div className="flex justify-between border-t border-slate-200 pt-4"><span className="font-semibold text-slate-700">Total</span><span className="text-xl font-extrabold text-slate-900">{formatKwd(effectivePrice * quantity, locale)}</span></div>}
        </div>
      </div>
    </div>
  );
}

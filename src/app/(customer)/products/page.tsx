
'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { ProductCard } from '@/ui/products/ProductCard';
import { useStorefrontData } from '@/context/StorefrontDataContext';

export default function ProductsPage() {
  const { t, locale } = useI18n();
  const { products, categories } = useStorefrontData();
  const catalogIsEmpty = !products.some((product) => product.active);

  const [category, setCategory] = useState('all');
  const [sortBy, setSortBy] = useState('featured');
  const [minPrice, setMinPrice] = useState(0);
  const [maxPrice, setMaxPrice] = useState(1000);

  const filteredProducts = products.filter((product) => {
    if (!product.active) return false;
    if (category !== 'all' && product.categoryId !== category) {
      return false;
    }

    if (minPrice > 0 && product.price < minPrice) {
      return false;
    }

    if (maxPrice < 1000 && product.price > maxPrice) {
      return false;
    }

    return true;
  });

  switch (sortBy) {
    case 'price_low_to_high':
      filteredProducts.sort((a, b) => a.price - b.price);
      break;

    case 'price_high_to_low':
      filteredProducts.sort((a, b) => b.price - a.price);
      break;

    case 'newest':
      filteredProducts.sort(
        (a, b) => Number(b.isNew) - Number(a.isNew)
      );
      break;

    case 'best_selling':
      filteredProducts.sort(
        (a, b) => Number(b.isBestseller) - Number(a.isBestseller)
      );
      break;

    default:
      filteredProducts.sort(
        (a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0)
      );
  }

  return (
    <div className="container py-8">
      <div className="mb-6">
        <h1 className="text-2xl lg:text-3xl font-extrabold text-slate-900">
          {locale === 'ar' ? 'استكشف جميع العروض' : 'Explore All Deals'}
        </h1>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 mb-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('products.filter_by_category')}
            </label>

            <select
              className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="all">{locale === 'ar' ? 'جميع الفئات' : 'All Categories'}</option>

              {categories.map((item) => (
                <option key={item.id} value={item.id}>
                  {locale === 'ar' ? item.titleAr : item.titleEn}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              {t('products.sort_by')}
            </label>

            <select
              className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value)}
            >
              <option value="featured">{t('products.featured')}</option>
              <option value="price_low_to_high">
                {t('products.price_low_to_high')}
              </option>
              <option value="price_high_to_low">
                {t('products.price_high_to_low')}
              </option>
              <option value="newest">{t('products.newest')}</option>
              <option value="best_selling">
                {t('products.best_selling')}
              </option>
            </select>
          </div>

          <div className="flex min-w-0 items-end gap-2">
            <label className="min-w-0 flex-1 text-sm font-medium text-slate-700">
              {locale === 'ar' ? 'الحد الأدنى (د.ك)' : 'Minimum (KWD)'}
            <input
              type="number"
              min="0"
              placeholder="Min"
              className="mt-1 w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500"
              value={minPrice}
              onChange={(event) =>
                setMinPrice(Math.max(0, Number(event.target.value)))
              }
            />
            </label>

            <label className="min-w-0 flex-1 text-sm font-medium text-slate-700">
              {locale === 'ar' ? 'الحد الأقصى (د.ك)' : 'Maximum (KWD)'}
            <input
              type="number"
              min="0"
              placeholder="Max"
              className="mt-1 w-full min-w-0 px-3 py-2 rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-orange-500"
              value={maxPrice}
              onChange={(event) =>
                setMaxPrice(Math.max(0, Number(event.target.value)))
              }
            />
            </label>
          </div>
        </div>
      </div>

      {/* Results count */}
      <div className="text-sm text-slate-500 mb-4">
        {t('products.results')}{' '}
        <span className="font-semibold">
          {filteredProducts.length}
        </span>
      </div>

      {/* Product grid */}
      {filteredProducts.length > 0 ? (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
          {filteredProducts.map((product) => (
            <ProductCard
              key={product.id}
              productId={product.id}
              nameAr={product.nameAr}
              href={`/products/${product.slug}`}
              image={product.image}
              name={product.nameEn}
              originalPrice={product.originalPrice}
              price={product.price}
              discountPercent={product.discountPercent}
              isBestseller={product.isBestseller}
              isNew={product.isNew}
              badgeLabel={product.badgeLabel}
            />
          ))}
        </div>
      ) : (
        <div className="text-center py-16">
          <Search aria-hidden="true" className="mx-auto mb-3 h-10 w-10 text-slate-400" />
          <h2 className="text-xl font-bold text-slate-900 mb-2">
            {locale === 'ar' ? 'لا توجد منتجات' : 'No products found'}
          </h2>
          <p className="text-slate-500">
            {catalogIsEmpty
              ? (locale === 'ar' ? 'ستظهر المنتجات هنا عند إضافتها.' : 'Products will appear here when they are added.')
              : (locale === 'ar' ? 'حاول تغيير الفئة أو نطاق السعر.' : 'Try changing your category or price filters.')}
          </p>
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setSortBy('featured');
              setMinPrice(0);
              setMaxPrice(1000);
            }}
            className="mt-4 text-orange-600 font-semibold hover:text-orange-700"
          >
            {locale === 'ar' ? 'مسح عوامل التصفية' : 'Clear Filters'}
          </button>
        </div>
      )}
    </div>
  );
}

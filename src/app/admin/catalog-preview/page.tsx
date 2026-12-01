import { Suspense } from 'react';
import { connection } from 'next/server';
import Link from 'next/link';
import Image from 'next/image';
import { getAdminAuthorization } from '@/lib/supabase/admin-auth';
import { readAdminCmsSnapshot } from '@/lib/supabase/cms/repository';
import { toKwdNumber } from '@/lib/supabase/cms/mappers';
import { formatKwd } from '@/lib/currency';

export default function CatalogPreviewPage() {
  return <Suspense fallback={<main className="p-6" role="status">Loading staging catalog…</main>}><CatalogPreview /></Suspense>;
}

async function CatalogPreview() {
  await connection();
  const auth = await getAdminAuthorization();
  if (auth.status !== 'authorized' || auth.role !== 'owner' || process.env.NEXT_PUBLIC_SUPABASE_URL !== 'https://ncjtivoghlbbqlkfxrzs.supabase.co') {
    return <main className="p-6">An active staging owner session is required.</main>;
  }
  let snapshot;
  try { snapshot = await readAdminCmsSnapshot(); } catch { return <main className="p-6">Unable to load the staging catalog. Check your session and database permissions.</main>; }
  return <main className="mx-auto max-w-6xl p-4 text-slate-900 sm:p-6"><Link href="/admin" className="text-sm font-bold text-purple-700">← Admin dashboard</Link><h1 className="mt-4 text-2xl font-extrabold">Staging catalog preview</h1><p className="mt-2 text-sm text-slate-600">Owner-only preview, including unpublished products. This page does not publish products or alter the storefront.</p><div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{snapshot.products.map((product) => {
    const en = snapshot.translations.find((item) => item.product_id === product.id && item.locale === 'en');
    const ar = snapshot.translations.find((item) => item.product_id === product.id && item.locale === 'ar');
    const category = snapshot.categories.find((item) => item.id === product.category_id);
    const image = snapshot.productMedia.filter((item) => item.product_id === product.id).sort((a, b) => Number(b.is_primary) - Number(a.is_primary) || a.display_order - b.display_order)[0];
    return <article key={product.id} className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900"><div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl bg-slate-50">{image ? <Image src={`/admin/catalog-preview/media/${image.media_asset_id}`} alt={en?.name || product.slug} fill sizes="(max-width: 640px) 100vw, 33vw" unoptimized className="object-contain p-3" /> : <span className="rounded-lg border border-dashed border-slate-400 bg-white px-4 py-3 text-center text-sm font-semibold text-slate-700">No product image uploaded</span>}</div><p className="mt-3 text-xs font-bold uppercase text-purple-800">{product.status} · {category?.title_en || 'Unassigned category'}</p><h2 className="mt-1 font-extrabold text-slate-950">{en?.name || product.slug}</h2><p lang="ar" dir="rtl" className="mt-1 text-sm font-medium text-slate-800">{ar?.name || '—'}</p><p className="mt-2 font-bold text-slate-950">{formatKwd(toKwdNumber(product.price))}</p><p className="mt-1 text-sm text-slate-700">Stock: {product.stock} · Variants: {snapshot.variants.filter((variant) => variant.product_id === product.id).length}</p>{product.stock === 0 && <p className="mt-2 inline-block rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-800">Out of stock</p>}</article>;
  })}</div></main>;
}

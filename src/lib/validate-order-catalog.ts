import type { CartItem } from './cart';
import type { AdminProduct } from './admin-repository';

/** Reject stale, tampered, unavailable, or over-stocked cart lines. */
export function validateOrderCatalog(items: CartItem[], products: AdminProduct[], productIdsWithVariants: Set<string>): CartItem[] | null {
  const totals = new Map<string, number>();
  const validated: CartItem[] = [];
  for (const item of items) {
    if (!item || typeof item.productId !== 'string' || typeof item.price !== 'number' || !Number.isFinite(item.price) || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000 || (item.variantId !== undefined && typeof item.variantId !== 'string')) return null;
    const product = products.find((candidate) => candidate.id === item.productId && candidate.active);
    if (!product) return null;
    const variant = (product.variants ?? []).find((candidate) => candidate.id === item.variantId && candidate.active);
    if ((productIdsWithVariants.has(product.id) && !variant) || (!productIdsWithVariants.has(product.id) && item.variantId)) return null;
    const price = product.price + (variant?.priceAdjustment ?? 0);
    const stock = variant?.stock ?? product.stock;
    if (!Number.isFinite(price) || price < 0 || Math.round(item.price * 1000) !== Math.round(price * 1000)) return null;
    const line = JSON.stringify([product.id, variant?.id ?? null]);
    const quantity = (totals.get(line) ?? 0) + item.quantity;
    if (quantity > stock) return null;
    totals.set(line, quantity);
    validated.push({ productId: product.id, variantId: variant?.id, name: product.nameEn, nameAr: product.nameAr, price, quantity: item.quantity, image: product.image, attributes: variant?.attributes });
  }
  return validated;
}

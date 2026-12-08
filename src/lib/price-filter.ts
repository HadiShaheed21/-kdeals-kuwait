export function priceWithinRange(price: number, min: string, max: string): boolean {
  return price >= (min === '' ? 0 : Number(min)) && price <= (max === '' ? Infinity : Number(max));
}

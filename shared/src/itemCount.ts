/** Product rows and total units differ when a cart contains multiples. */
export function itemCount(items: readonly { quantity: number }[]): string {
  const products = items.length;
  const units = items.reduce((sum, item) => sum + item.quantity, 0);
  const label = `${products} ${products === 1 ? 'product' : 'products'}`;
  return units === products ? label : `${label} · ${units} units`;
}

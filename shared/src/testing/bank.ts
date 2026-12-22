import type { Product, QuestionBank, QuestionDef } from '../content';

/** Deliberately invented goods, example.invalid sources and round-number prices. Never production content. */
export function createFixtureBank(): QuestionBank {
  const products: Product[] = [];
  const questions: QuestionDef[] = [];
  function product(label: string): string {
    const id = `test-widget-${label}`;
    products.push({
      id, name: `Test Widget ${label}`, brand: 'Imaginary Workshop', model: `FICTION-${label}`,
      description: 'An invented test object. It is not a real item for sale.', packageSize: '1 imaginary unit',
      specs: ['Fictional fixture'], priceCents: (products.length + 10) * 100,
      retailer: 'Pretend Shop', sourceUrl: `https://example.invalid/products/${id}`, verifiedOn: '2026-01-01',
      membershipPricing: false, priceNote: null, needsRecheck: false, image: null, imageCredit: null,
      category: 'novelty', difficulty: 1,
    });
    return id;
  }
  function question(type: QuestionDef['type'], label: string): string {
    const id = `test-question-${label}`;
    if (type === 'cart' || type === 'showcase') {
      questions.push({ id, type, title: `Imaginary ${label}`, subtitle: 'Fictional fixture bundle', items: [{ productId: product(`${label}-a`), quantity: 2 }, { productId: product(`${label}-b`), quantity: 1 }] });
    } else if (type === 'higher_lower') {
      const productId = product(label);
      questions.push({ id, type, productId, proposedPriceCents: products[products.length - 1]!.priceCents + 100 });
    } else questions.push({ id, type, productId: product(label) });
    return id;
  }
  const single = Array.from({ length: 5 }, (_, i) => question('single', `single-${i + 1}`));
  const cart = Array.from({ length: 3 }, (_, i) => question('cart', `cart-${i + 1}`));
  const higherLower = Array.from({ length: 6 }, (_, i) => question('higher_lower', `choice-${i + 1}`));
  const showcase = [question('showcase', 'showcase')];
  const backups = (['single', 'cart', 'higher_lower', 'showcase'] as const).map(type => question(type, `backup-${type.replace('_', '-')}`));
  const tiebreakers = Array.from({ length: 5 }, (_, i) => question('tiebreaker', `tie-${i + 1}`));
  return {
    schemaVersion: 1, generatedOn: '2026-01-01', products, questions,
    lineup: { rounds: [
      { id: 'round1', type: 'single', questionIds: single }, { id: 'round2', type: 'cart', questionIds: cart },
      { id: 'round3', type: 'higher_lower', questionIds: higherLower }, { id: 'round4', type: 'showcase', questionIds: showcase },
    ], backups, tiebreakers },
  };
}

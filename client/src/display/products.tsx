import { useState } from 'react';
import type { PublicActiveQuestion, PublicProduct, RevealedPrices } from '../../../shared/src';
import { CategoryIllustration, formatCents } from '../core';

export const RETAIL_RULE = 'Regular retail price — no sales, no coupons';

/** The kit's vertical ProductCard has no TV landscape / seven-item variant. */
function ProductImage({ product }: { product: PublicProduct }) {
  const [failed, setFailed] = useState<string | null>(null);
  let source: string | null = null;
  try {
    const url = new URL(product.imageUrl, window.location.href);
    if (product.imageUrl && url.origin === window.location.origin && /^https?:$/.test(url.protocol)) source = url.href;
  } catch { /* A malformed public image uses the bundled category artwork. */ }
  return <div className="tv-product-image">{source && failed !== source
    ? <img src={source} alt={product.name} onError={() => setFailed(source)} decoding="async"/>
    : <CategoryIllustration category={product.category}/>}</div>;
}

export function ProductFeature({ product, quantity = 1, compact = false }: { product: PublicProduct; quantity?: number; compact?: boolean }) {
  return <article className={`tv-feature ${compact ? 'tv-feature-compact' : ''}`}>
    <ProductImage product={product}/>
    <div className="tv-feature-copy">
      <p className="tv-kicker">{product.brand}{quantity > 1 && ` · ${quantity} packages`}</p>
      <h2>{product.name}</h2>
      <p className="tv-size">{product.packageSize}</p>
      <ul>{product.specs.map((spec, index) => <li key={index}>{spec}</li>)}</ul>
      <p className="tv-retailer">{product.retailer}{product.membershipPricing && ' · Membership price'}</p>
    </div>
  </article>;
}

export function ProductGrid({ active, compact = false }: { active: Exclude<PublicActiveQuestion, { stage: 'preview' }>; compact?: boolean }) {
  const question = active.question;
  if (!('items' in question)) return <ProductFeature product={question.product} compact={compact}/>;
  const prices: RevealedPrices | null = 'revealedPrices' in active ? active.revealedPrices : null;
  const singleShowcaseItem = question.type === 'showcase' && active.stage === 'presenting' && active.presentationStep < question.items.length;
  if (singleShowcaseItem) {
    const item = question.items.at(-1);
    return item ? <div className="tv-showcase-feature" key={item.product.id}>
      <p className="tv-kicker">A little something extra · Item {active.presentationStep + 1}</p>
      <ProductFeature product={item.product} quantity={item.quantity}/>
    </div> : null;
  }
  return <div className={`tv-product-grid ${compact ? 'tv-product-grid-compact' : ''} ${prices ? 'tv-product-grid-prices' : ''}`} data-count={question.items.length}>
    {question.items.map(({ product, quantity }, index) => {
      const price = prices?.items.find(item => item.productId === product.id);
      return <article key={product.id} className="tv-product-tile" data-revealed={!!price}>
        {!prices && <ProductImage product={product}/>}
        <div className="tv-tile-copy">
          {(!compact || prices) && <p className="tv-tile-brand">{!compact && question.items.length < 7 && `${product.brand} · `}{product.retailer}{product.membershipPricing && ' · Members'}</p>}
          <h3>{product.name}</h3>
          {!prices && <p>{compact && `${product.retailer}${product.membershipPricing ? ' · Members' : ''} · `}{quantity} × {product.packageSize}</p>}
          {!compact && product.specs[0] && <p className="tv-key-spec">{product.specs[0]}</p>}
        </div>
        {prices && <div className="tv-item-price" key={price ? `revealed-${product.id}` : `sealed-${product.id}`}>
          <span>{price ? formatCents(price.subtotalCents) : '—'}</span>
          <small>{price ? `${formatCents(price.unitPriceCents)} each × ${price.quantity}` : `Item ${index + 1} · coming up`}</small>
        </div>}
      </article>;
    })}
  </div>;
}

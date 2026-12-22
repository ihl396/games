import { expectTypeOf, it } from 'vitest';
import type { DisplayView, HostView, PlayerView, PublicActiveQuestion, PublicProduct } from './views';

it('keeps private product fields and suggestions out of public/host contracts', () => {
  expectTypeOf<Extract<keyof PublicProduct, 'priceCents' | 'sourceUrl' | 'model' | 'priceNote'>>().toEqualTypeOf<never>();
  expectTypeOf<Extract<keyof Extract<PublicActiveQuestion, { stage: 'preview' }>, 'question' | 'revealedPrices' | 'answers'>>().toEqualTypeOf<never>();
  expectTypeOf<Extract<keyof Extract<PublicActiveQuestion, { stage: 'bidding' | 'closed' }>, 'revealedPrices' | 'answers'>>().toEqualTypeOf<never>();
  expectTypeOf<Extract<keyof NonNullable<HostView['activeQuestion']>, 'suggestions' | 'currentAttempt'>>().toEqualTypeOf<never>();
  expectTypeOf<Extract<keyof DisplayView, 'ownTeam'>>().toEqualTypeOf<never>();
  expectTypeOf<PlayerView['ownTeam']>().not.toEqualTypeOf<never>();
});

import { validateBank, type Product, type QuestionBank, type QuestionDef, type ResolvedLineup, type ResolvedQuestion } from '../../../shared/src';

export function bankFromLineup(lineup: ResolvedLineup): QuestionBank {
  const products: Product[] = [];
  const resolved = [...lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions), ...lineup.backups, ...lineup.tiebreakers];
  const questions = resolved.map((question): QuestionDef => {
    if ('items' in question) {
      const items = question.items.map(({ product, quantity }) => {
        products.push(product);
        return { productId: product.id, quantity };
      });
      return { id: question.id, type: question.type, title: question.title, subtitle: question.subtitle, items };
    }
    products.push(question.product);
    if (question.type === 'higher_lower') return { id: question.id, type: question.type, productId: question.product.id, proposedPriceCents: question.proposedPriceCents };
    return { id: question.id, type: question.type, productId: question.product.id };
  });
  const result = validateBank({
    schemaVersion: 1, generatedOn: lineup.bankGeneratedOn, products, questions,
    lineup: {
      rounds: lineup.rounds.map(round => ({ id: round.id, type: round.type, questionIds: round.questions.map(question => question.id) })),
      backups: lineup.backups.map(question => question.id),
      tiebreakers: lineup.tiebreakers.map(question => question.id),
    },
  });
  if (!result.ok) throw new Error(`This room’s lineup cannot be exported as an importable bank: ${result.issues.map(issue => `${issue.path}: ${issue.message}`).join('; ')}`);
  return result.bank;
}

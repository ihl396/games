import { z } from 'zod';
import { centsSchema } from './money';

export const PRODUCT_CATEGORIES = ['household', 'grocery', 'christmas_decor', 'kitchen_appliance', 'electronics', 'luxury_home', 'novelty', 'surprisingly_expensive', 'pet', 'personal_care', 'party_supplies', 'cars', 'golf', 'clothing'] as const;
export const productCategorySchema = z.enum(PRODUCT_CATEGORIES);
export type ProductCategory = z.infer<typeof productCategorySchema>;
export const slugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Expected a kebab-case slug');
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Expected a valid calendar date');
const filenameSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, 'Expected a local filename without directories');
export const productSchema = z.object({
  id: slugSchema, name: z.string().min(1), brand: z.string(), model: z.string().nullable(),
  description: z.string().min(1), packageSize: z.string().min(1), specs: z.array(z.string()).max(5),
  priceCents: centsSchema, retailer: z.string().min(1), sourceUrl: z.string().url().startsWith('https://'),
  verifiedOn: dateSchema, membershipPricing: z.boolean(), priceNote: z.string().nullable(), needsRecheck: z.boolean(),
  image: filenameSchema.nullable(), imageCredit: z.string().nullable(), category: productCategorySchema,
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
}).strict();
export type Product = z.infer<typeof productSchema>;
export const questionItemSchema = z.object({ productId: slugSchema, quantity: z.number().int().positive().safe() }).strict();
export const questionDefSchema = z.discriminatedUnion('type', [
  z.object({ id: slugSchema, type: z.literal('single'), productId: slugSchema }).strict(),
  z.object({ id: slugSchema, type: z.literal('cart'), title: z.string().min(1), subtitle: z.string().nullable(), items: z.array(questionItemSchema).min(1) }).strict(),
  z.object({ id: slugSchema, type: z.literal('higher_lower'), productId: slugSchema, proposedPriceCents: centsSchema }).strict(),
  z.object({ id: slugSchema, type: z.literal('showcase'), title: z.string().min(1), subtitle: z.string().nullable(), items: z.array(questionItemSchema).min(1) }).strict(),
  z.object({ id: slugSchema, type: z.literal('tiebreaker'), productId: slugSchema }).strict(),
]);
export type QuestionDef = z.infer<typeof questionDefSchema>;
export type QuestionType = QuestionDef['type'];
export type OfficialQuestionType = Exclude<QuestionType, 'tiebreaker'>;
export const questionBankSchema = z.object({
  schemaVersion: z.literal(1), generatedOn: dateSchema, products: z.array(productSchema), questions: z.array(questionDefSchema),
  lineup: z.object({
    rounds: z.tuple([
      z.object({ id: z.literal('round1'), type: z.literal('single'), questionIds: z.array(slugSchema).length(5) }).strict(),
      z.object({ id: z.literal('round2'), type: z.literal('cart'), questionIds: z.array(slugSchema).length(5) }).strict(),
      z.object({ id: z.literal('round3'), type: z.literal('higher_lower'), questionIds: z.array(slugSchema).length(6) }).strict(),
      z.object({ id: z.literal('round4'), type: z.literal('showcase'), questionIds: z.array(slugSchema).length(1) }).strict(),
    ]),
    backups: z.array(slugSchema), tiebreakers: z.array(slugSchema).min(5),
  }).strict(),
}).strict();
export type QuestionBank = z.infer<typeof questionBankSchema>;
export interface BankValidationIssue { path: string; message: string }
export type BankValidationResult = { ok: true; bank: QuestionBank } | { ok: false; issues: BankValidationIssue[] };
/** Shape plus cross-reference checks. No I/O, source fetching, image fetching or content mutation. */
export function validateBank(input: unknown): BankValidationResult {
  const parsed = questionBankSchema.safeParse(input);
  if (!parsed.success) return { ok: false, issues: parsed.error.issues.map(issue => ({ path: issue.path.join('.'), message: issue.message })) };
  const bank = parsed.data;
  const issues: BankValidationIssue[] = [];
  const issue = (path: string, message: string) => { issues.push({ path, message }); };
  const products = new Map<string, Product>();
  bank.products.forEach((product, index) => {
    if (products.has(product.id)) issue(`products.${index}.id`, `Duplicate product id: ${product.id}`);
    products.set(product.id, product);
  });
  const questions = new Map<string, QuestionDef>();
  const usedProducts = new Set<string>();
  bank.questions.forEach((question, index) => {
    const path = `questions.${index}`;
    if (questions.has(question.id)) issue(`${path}.id`, `Duplicate question id: ${question.id}`);
    questions.set(question.id, question);
    const ids = 'items' in question ? question.items.map(item => item.productId) : [question.productId];
    for (const id of ids) {
      if (!products.has(id)) issue(path, `Unknown product: ${id}`);
      if (usedProducts.has(id)) issue(path, `Product ${id} is duplicated; a product may appear in only one question (use quantity for multiples)`);
      usedProducts.add(id);
    }
    if (question.type === 'higher_lower' && products.get(question.productId)?.priceCents === question.proposedPriceCents) issue(path, 'Proposed price must not equal actual price');
    if ('items' in question) {
      const total = question.items.reduce((sum, item) => sum + (products.get(item.productId)?.priceCents ?? 0) * item.quantity, 0);
      if (!Number.isSafeInteger(total)) issue(path, 'Question total must be safe integer cents');
    }
  });
  const usedQuestions = new Set<string>();
  const check = (id: string, path: string, type: QuestionType | 'backup') => {
    const question = questions.get(id);
    if (!question) issue(path, `Unknown question: ${id}`);
    else if (type === 'backup' ? question.type === 'tiebreaker' : question.type !== type) issue(path, `Question ${id} has the wrong type for ${type}`);
    if (usedQuestions.has(id)) issue(path, `Question ${id} appears in multiple lineup positions`);
    usedQuestions.add(id);
  };
  bank.lineup.rounds.forEach((round, index) => round.questionIds.forEach(id => check(id, `lineup.rounds.${index}`, round.type)));
  bank.lineup.backups.forEach(id => check(id, 'lineup.backups', 'backup'));
  bank.lineup.tiebreakers.forEach(id => check(id, 'lineup.tiebreakers', 'tiebreaker'));
  return issues.length ? { ok: false, issues } : { ok: true, bank };
}

/** Server-owned frozen products. These types may be sent to hosts only. */
export type ResolvedQuestion =
  | { id: string; type: 'single'; product: Product }
  | { id: string; type: 'cart'; title: string; subtitle: string | null; items: { product: Product; quantity: number }[] }
  | { id: string; type: 'higher_lower'; product: Product; proposedPriceCents: number }
  | { id: string; type: 'showcase'; title: string; subtitle: string | null; items: { product: Product; quantity: number }[] }
  | { id: string; type: 'tiebreaker'; product: Product };
export type ResolvedRound<T extends OfficialQuestionType> = { id: import('./constants').RoundId; type: T; questions: Extract<ResolvedQuestion, { type: T }>[] };
export interface ResolvedLineup {
  bankGeneratedOn: string;
  rounds: [
    ResolvedRound<'single'> & { id: 'round1' }, ResolvedRound<'cart'> & { id: 'round2' },
    ResolvedRound<'higher_lower'> & { id: 'round3' }, ResolvedRound<'showcase'> & { id: 'round4' },
  ];
  backups: Exclude<ResolvedQuestion, { type: 'tiebreaker' }>[];
  tiebreakers: Extract<ResolvedQuestion, { type: 'tiebreaker' }>[];
}

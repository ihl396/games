import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PRODUCT_CATEGORIES, validateBank } from '../../../shared/src/index';
import type { BankValidationIssue, Product, QuestionBank, ResolvedLineup, ResolvedQuestion } from '../../../shared/src/index';
import type { ContentRepository, ContentRepositoryDependencies } from '../contracts/http';
import { HttpError } from './errors';
import { imageExtension } from './images';

const issueMessage = (issues: BankValidationIssue[]) => issues.map(issue => `${issue.path || 'bank'}: ${issue.message}`).join('; ');
function checkedBank(input: unknown): QuestionBank {
  const result = validateBank(input);
  if (!result.ok) throw new Error(`Invalid question bank: ${issueMessage(result.issues)}`);
  return result.bank;
}
const missingFile = (error: unknown) => error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');
const mediaTypes: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };

function localFile(directory: string, filename: string): Buffer | null {
  try {
    if (lstatSync(directory).isSymbolicLink()) return null;
    const filenamePath = path.join(directory, filename);
    if (!lstatSync(filenamePath).isFile()) return null;
    if (path.dirname(realpathSync(filenamePath)) !== realpathSync(directory)) return null;
    return readFileSync(filenamePath);
  } catch (error) {
    if (missingFile(error)) return null;
    throw error;
  }
}

/** A line can contain an answer. Only the current TV projection chooses the clip. */
export function announcementAudio(contentDir: string, line: string): Buffer | null {
  const id = createHash('sha256').update(line, 'utf8').digest('hex');
  return localFile(path.join(contentDir, 'announcer'), `${id}.mp3`);
}

export function createContentRepository({ config, store }: ContentRepositoryDependencies): ContentRepository {
  // Validate the shipped copy independently even when a host override exists.
  const shipped = checkedBank(JSON.parse(readFileSync(path.join(config.contentDir, 'bank.json'), 'utf8')));
  const uploads = path.join(config.dataDir, 'uploads');
  const shippedImages = path.join(config.contentDir, 'images');
  const loadBank = () => checkedBank(store.loadBank(structuredClone(shipped)));
  return {
    loadBank,
    validateBank,
    replaceBank(input) {
      const result = validateBank(input);
      if (!result.ok) return { ok: false, error: { code: 'BAD_REQUEST', message: issueMessage(result.issues) } };
      store.saveBank(result.bank);
      return { ok: true };
    },
    resetBank() {
      store.resetBank();
      return structuredClone(shipped);
    },
    resolveLineup(input = loadBank()): ResolvedLineup {
      const bank = checkedBank(input);
      const products = new Map(bank.products.map(product => [product.id, product]));
      const product = (id: string): Product => structuredClone(products.get(id)!);
      const questions = new Map<string, ResolvedQuestion>(bank.questions.map(question => {
        let resolved: ResolvedQuestion;
        if ('items' in question) resolved = { id: question.id, type: question.type, title: question.title, subtitle: question.subtitle, items: question.items.map(item => ({ product: product(item.productId), quantity: item.quantity })) };
        else if (question.type === 'higher_lower') resolved = { id: question.id, type: question.type, product: product(question.productId), proposedPriceCents: question.proposedPriceCents };
        else resolved = { id: question.id, type: question.type, product: product(question.productId) };
        return [question.id, resolved];
      }));
      const typed = <T extends ResolvedQuestion['type']>(ids: string[], type: T): Extract<ResolvedQuestion, { type: T }>[] =>
        ids.map(id => {
          const question = questions.get(id)!;
          if (question.type !== type) throw new Error('Validated lineup contains an inconsistent question type');
          return question as Extract<ResolvedQuestion, { type: T }>;
        });
      return {
        bankGeneratedOn: bank.generatedOn,
        rounds: [
          { id: 'round1', type: 'single', questions: typed(bank.lineup.rounds[0].questionIds, 'single') },
          { id: 'round2', type: 'cart', questions: typed(bank.lineup.rounds[1].questionIds, 'cart') },
          { id: 'round3', type: 'higher_lower', questions: typed(bank.lineup.rounds[2].questionIds, 'higher_lower') },
          { id: 'round4', type: 'showcase', questions: typed(bank.lineup.rounds[3].questionIds, 'showcase') },
        ],
        backups: bank.lineup.backups.map(id => questions.get(id)!).filter((question): question is Exclude<ResolvedQuestion, { type: 'tiebreaker' }> => question.type !== 'tiebreaker'),
        tiebreakers: typed(bank.lineup.tiebreakers, 'tiebreaker'),
      };
    },
    lookupMedia(filename) {
      if (filename.length > 255 || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(filename) || filename.includes('..')) return null;
      const extension = path.extname(filename).toLowerCase();
      const contentType = mediaTypes[extension];
      if (!contentType) return null;
      // SVG is reserved for the trusted, shipped category illustrations; uploads are raster only.
      const directories = extension === '.svg'
        ? PRODUCT_CATEGORIES.some(category => filename === `${category}.svg`) ? [path.join(shippedImages, 'fallback')] : []
        : [uploads, shippedImages];
      for (const directory of directories) {
        const bytes = localFile(directory, filename);
        if (bytes) return { contentType, bytes };
      }
      return null;
    },
    saveImage(upload) {
      const extension = imageExtension(upload);
      mkdirSync(uploads, { recursive: true, mode: 0o700 });
      if (lstatSync(uploads).isSymbolicLink()) throw new HttpError('INTERNAL', 'Image storage is unavailable');
      const filename = `image-${randomBytes(24).toString('hex')}.${extension}`;
      writeFileSync(path.join(uploads, filename), upload.bytes, { flag: 'wx', mode: 0o600 });
      return { filename };
    },
  };
}

import { mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedQuestion } from '../../../shared/src/index';
import { PRODUCT_CATEGORIES, validateBank } from '../../../shared/src/index';
import { createFixtureBank } from '../../../shared/src/testing/index';
import { createContentRepository } from './content';
import { MAX_IMAGE_BYTES } from './images';
import { PNG, testConfig, testStore, WEBP } from './test-support';

const directories: string[] = [];
afterEach(() => { for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup() {
  const fixture = testConfig(); directories.push(fixture.directory);
  const store = testStore(fixture.directory);
  return { ...fixture, store, content: createContentRepository({ config: fixture.config, store }) };
}

describe('question bank repository', () => {
  it('independently loads and validates the actual shipped bank against the frozen shared schema', () => {
    const { content, config } = setup();
    const shipped = JSON.parse(readFileSync(path.join(config.contentDir, 'bank.json'), 'utf8'));
    expect(validateBank(shipped)).toMatchObject({ ok: true });
    expect(content.loadBank()).toEqual(shipped);
    expect(content.loadBank().products).toHaveLength(100);
    expect(content.loadBank().questions).toHaveLength(50);
    expect(content.resolveLineup().backups.map(q => q.type)).toEqual(
      expect.arrayContaining(['single', 'cart', 'higher_lower', 'showcase']));
    expect(content.resolveLineup().rounds.map(round => round.questions.length)).toEqual([5, 5, 6, 1]);
  });
  it('prefers persisted edits across restart, rejects every validation issue without saving, and resets', () => {
    const { content, config, store, directory } = setup();
    const bank = createFixtureBank();
    expect(content.replaceBank(bank)).toEqual({ ok: true });
    const restarted = createContentRepository({ config, store: testStore(directory) });
    expect(restarted.loadBank()).toEqual(bank);
    bank.products[0]!.priceCents = -1;
    bank.products[1]!.sourceUrl = 'http://invalid.example';
    const validation = validateBank(bank);
    expect(validation.ok).toBe(false);
    const result = content.replaceBank(bank);
    expect(result.ok).toBe(false);
    if (validation.ok || result.ok) throw new Error('Invalid bank accepted');
    for (const issue of validation.issues) expect(result.error.message).toContain(`${issue.path}: ${issue.message}`);
    expect(store.saveBank).toHaveBeenCalledTimes(1);
    expect(content.loadBank()).toEqual(createFixtureBank());
    expect(content.resetBank()).toEqual(JSON.parse(readFileSync(path.join(config.contentDir, 'bank.json'), 'utf8')));
    expect(createContentRepository({ config, store: testStore(directory) }).loadBank()).toEqual(content.loadBank());
  });
  it('resolves every type in lineup order into detached full products that survive later edits and reset', () => {
    const { content } = setup();
    const bank = createFixtureBank(); bank.lineup.rounds[0].questionIds.reverse();
    const lineup = content.resolveLineup(bank);
    expect(lineup.rounds[0].questions.map(question => question.id)).toEqual(bank.lineup.rounds[0].questionIds);
    const all = [...lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions), ...lineup.backups, ...lineup.tiebreakers];
    expect(all).toHaveLength(bank.questions.length);
    for (const question of all) for (const product of 'items' in question ? question.items.map(item => item.product) : [question.product]) {
      expect(product).toEqual(bank.products.find(item => item.id === product.id));
      expect(product).not.toBe(bank.products.find(item => item.id === product.id));
    }
    const frozen = structuredClone(lineup);
    bank.products[0]!.priceCents += 333;
    content.replaceBank(bank); content.resetBank();
    expect(lineup).toEqual(frozen);
    const returned = content.loadBank(); returned.products[0]!.name = 'mutated';
    expect(content.loadBank().products[0]!.name).not.toBe('mutated');
  });
  it('fails loudly for a corrupt persisted bank instead of silently reverting to shipped content', () => {
    const { config, store } = setup();
    vi.mocked(store.loadBank).mockReturnValue({ ...createFixtureBank(), products: [] });
    expect(() => createContentRepository({ config, store }).loadBank()).toThrow('Invalid question bank');
  });
});

describe('local image storage', () => {
  it('accepts PNG, JPEG and WebP bytes, generates price-free filenames and ignores the supplied path', () => {
    const { content, config, directory } = setup();
    const jpeg = readFileSync(path.join(config.contentDir, 'images/dawn-powerwash-fresh-16-fl-oz.jpg'));
    for (const [mimeType, bytes, ext] of [['image/png', PNG, 'png'], ['image/jpeg', jpeg, 'jpg'], ['image/webp', WEBP, 'webp']] as const) {
      const saved = content.saveImage({ field: 'image', filename: '../../price-12345.html', mimeType, bytes });
      expect(saved.filename).toMatch(new RegExp(`^image-[a-f0-9]{48}\\.${ext}$`));
      expect(saved.filename).not.toContain('price');
      expect(content.lookupMedia(saved.filename)).toEqual({ contentType: mimeType, bytes });
    }
    expect(readdirSync(path.join(directory, 'uploads'))).toHaveLength(3);
  });
  it('rejects MIME mismatches, truncated containers, oversized bytes and spoofed magic without writing', () => {
    const { content, directory } = setup();
    for (const bytes of [Buffer.from('<svg onload="bad()"/>'), PNG.subarray(0, -1), Buffer.concat([PNG, Buffer.from('extra')]), Buffer.alloc(MAX_IMAGE_BYTES + 1), Buffer.from('89504e470d0a1a0a', 'hex')]) {
      expect(() => content.saveImage({ field: 'image', filename: 'photo.png', mimeType: 'image/png', bytes })).toThrow();
    }
    expect(() => content.saveImage({ field: 'image', filename: 'photo.jpg', mimeType: 'image/jpeg', bytes: PNG })).toThrow();
    expect(readdirSync(directory)).not.toContain('uploads');
  });
  it('serves uploaded, shipped and category assets and refuses traversal, non-image files and symlinks', () => {
    const { content, config, directory } = setup();
    const file = 'dawn-powerwash-fresh-16-fl-oz.jpg';
    const shipped = readFileSync(path.join(config.contentDir, 'images', file));
    expect(content.lookupMedia(file)?.bytes).toEqual(shipped);
    mkdirSync(path.join(directory, 'uploads'));
    writeFileSync(path.join(directory, 'uploads', file), 'uploaded wins');
    expect(Buffer.from(content.lookupMedia(file)!.bytes).toString()).toBe('uploaded wins');
    for (const category of PRODUCT_CATEGORIES) expect(content.lookupMedia(`${category}.svg`)).toMatchObject({ contentType: 'image/svg+xml' });
    writeFileSync(path.join(directory, 'secret.png'), 'private');
    symlinkSync(path.join(directory, 'secret.png'), path.join(directory, 'uploads/leak.png'));
    for (const unsafe of ['../secret.png', 'a/secret.png', 'a\\secret.png', '%2e%2e%2fsecret.png', 'x..png', '.hidden.png', 'leak.png', 'bank.json', 'game.sqlite', 'file.html', 'bad.svg', 'a\0.png', 'missing.png']) expect(content.lookupMedia(unsafe)).toBeNull();
    rmSync(path.join(directory, 'uploads'), { recursive: true });
    symlinkSync(directory, path.join(directory, 'uploads'));
    expect(content.lookupMedia('secret.png')).toBeNull();
    expect(() => content.saveImage({ field: 'image', filename: 'safe.png', mimeType: 'image/png', bytes: PNG })).toThrow();
  });
});

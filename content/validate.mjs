#!/usr/bin/env node
// Offline, dependency-free validation of the literal spec section 8 interface.
import { readFile, lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const errors = [];
const categories = ['household', 'grocery', 'christmas_decor', 'kitchen_appliance', 'electronics', 'luxury_home', 'novelty', 'surprisingly_expensive', 'pet', 'personal_care', 'party_supplies', 'cars', 'golf', 'clothing'];
const types = ['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker'];
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const fail = (where, message) => errors.push(`${where}: ${message}`);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function fields(value, required, where) {
  if (!object(value)) { fail(where, 'must be an object'); return false; }
  for (const key of required) if (!Object.hasOwn(value, key)) fail(`${where}.${key}`, 'missing required field');
  for (const key of Object.keys(value)) if (!required.includes(key)) fail(`${where}.${key}`, 'unknown field');
  return true;
}
function string(value, where) {
  if (typeof value !== 'string' || !value.trim()) { fail(where, 'must be a non-empty string'); return false; }
  return true;
}
function nullableString(value, where) { if (value !== null) string(value, where); }
function array(value, where) {
  if (!Array.isArray(value)) { fail(where, 'must be an array'); return []; }
  return value;
}
function positive(value, where) {
  if (!Number.isSafeInteger(value) || value <= 0) { fail(where, 'must be a positive safe integer'); return false; }
  return true;
}
function id(value, where) {
  if (typeof value !== 'string' || !slug.test(value)) { fail(where, 'must be a kebab-case slug'); return false; }
  return true;
}
function date(value, where) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) { fail(where, 'must be YYYY-MM-DD'); return null; }
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) { fail(where, 'must be a real calendar date'); return null; }
  return time;
}
function https(value, where) {
  try {
    const url = new URL(value);
    if (typeof value !== 'string' || url.protocol !== 'https:' || !url.hostname || url.username || url.password) throw new Error();
  } catch { fail(where, 'must be an absolute HTTPS URL without credentials'); }
}
async function json(filename) {
  try { return JSON.parse(await readFile(path.join(root, filename), 'utf8')); }
  catch (error) { fail(filename, `cannot read valid JSON (${error.message})`); return null; }
}
async function localFile(filename, where) {
  try {
    const stat = await lstat(filename);
    if (!stat.isFile()) { fail(where, 'must be a regular local file, not a symlink or directory'); return null; }
    return stat;
  } catch (error) { fail(where, `file unavailable (${error.code ?? error.message})`); return null; }
}
// Compare both integer cents and whole-dollar prices; punctuation cannot conceal a price.
function priceLeak(value, cents, where) {
  if (typeof value !== 'string' || !Number.isSafeInteger(cents) || cents <= 0) return;
  const digits = value.replace(/[^0-9]/g, '');
  const representations = [String(cents)];
  if (cents % 100 === 0) representations.push(String(cents / 100));
  if (representations.some(token => digits.includes(token))) fail(where, 'contains the associated product price digits');
}
const [bank, research] = await Promise.all([json('bank.json'), json('research-log.json')]);
const products = new Map();
const questions = new Map();
const globalIds = new Set();
const categoryCounts = Object.fromEntries(categories.map(category => [category, 0]));
let imageCount = 0;
let recheckCount = 0;
let generated = null;
let productRows = [];
let questionRows = [];
if (fields(bank, ['schemaVersion', 'generatedOn', 'products', 'questions', 'lineup'], 'bank')) {
  if (bank.schemaVersion !== 1) fail('bank.schemaVersion', 'must be 1');
  generated = date(bank.generatedOn, 'bank.generatedOn');
  productRows = array(bank.products, 'bank.products');
  questionRows = array(bank.questions, 'bank.questions');
}
if (productRows.length < 100) fail('bank.products', `need at least 100 products; found ${productRows.length}`);
const productFields = ['id', 'name', 'brand', 'model', 'description', 'packageSize', 'specs', 'priceCents', 'retailer', 'sourceUrl', 'verifiedOn', 'membershipPricing', 'priceNote', 'needsRecheck', 'image', 'imageCredit', 'category', 'difficulty'];
for (const [index, product] of productRows.entries()) {
  const at = `products[${index}]`;
  if (!fields(product, productFields, at)) continue;
  if (id(product.id, `${at}.id`)) {
    if (globalIds.has(product.id)) fail(`${at}.id`, `duplicate id ${product.id}`);
    globalIds.add(product.id);
    if (!products.has(product.id)) products.set(product.id, product);
  }
  for (const field of ['name', 'brand', 'description', 'packageSize', 'retailer']) string(product[field], `${at}.${field}`);
  for (const field of ['model', 'priceNote', 'image', 'imageCredit']) nullableString(product[field], `${at}.${field}`);
  const specs = array(product.specs, `${at}.specs`);
  if (specs.length > 5) fail(`${at}.specs`, 'must contain at most 5 bullets');
  specs.forEach((spec, i) => string(spec, `${at}.specs[${i}]`));
  positive(product.priceCents, `${at}.priceCents`);
  https(product.sourceUrl, `${at}.sourceUrl`);
  date(product.verifiedOn, `${at}.verifiedOn`); // Cross-checked against the dated research batch below.
  for (const field of ['membershipPricing', 'needsRecheck']) if (typeof product[field] !== 'boolean') fail(`${at}.${field}`, 'must be a boolean');
  if (product.needsRecheck === true) recheckCount++;
  if (!categories.includes(product.category)) fail(`${at}.category`, 'unknown category');
  else categoryCounts[product.category]++;
  if (!Number.isInteger(product.difficulty) || product.difficulty < 1 || product.difficulty > 5) fail(`${at}.difficulty`, 'must be an integer from 1 to 5');
  priceLeak(product.id, product.priceCents, `${at}.id`);
  if (product.image === null) {
    if (product.imageCredit !== null) fail(`${at}.imageCredit`, 'must be null when no image exists');
  } else if (typeof product.image === 'string') {
    priceLeak(product.image, product.priceCents, `${at}.image`);
    const ext = path.extname(product.image);
    if (!['.jpg', '.png', '.webp'].includes(ext) || product.image !== `${product.id}${ext}` || path.basename(product.image) !== product.image) {
      fail(`${at}.image`, 'must be <productId>.jpg, .png or .webp with no path components');
    } else {
      const filename = path.join(root, 'images', product.image);
      const stat = await localFile(filename, `${at}.image`);
      if (stat) {
        imageCount++;
        if (stat.size > 500000) fail(`${at}.image`, `exceeds 500 KB (${stat.size} bytes)`);
        if (!stat.size) fail(`${at}.image`, 'image is empty');
        const bytes = await readFile(filename);
        const valid = ext === '.jpg' ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
          : ext === '.png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
        if (!valid) fail(`${at}.image`, 'contents do not match the named image format');
      }
    }
    if (typeof product.imageCredit !== 'string' || !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(product.imageCredit)) fail(`${at}.imageCredit`, 'must name the image source domain');
  }
}
for (const category of categories) {
  if (categoryCounts[category] < 2) fail(`category ${category}`, `need at least 2 products; found ${categoryCounts[category]}`);
  const filename = path.join(root, 'images', 'fallback', `${category}.svg`);
  if (await localFile(filename, `fallback/${category}.svg`)) {
    const svg = await readFile(filename, 'utf8');
    if (!/<svg\b[^>]*\bxmlns=["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(svg) || !/<\/svg\s*>/.test(svg) || !/\bviewBox=/.test(svg)) fail(`fallback/${category}.svg`, 'must be a complete SVG with namespace and viewBox');
    if (/<(?:script|foreignObject|image)\b|\b(?:href|xlink:href)\s*=|\bon\w+\s*=|url\s*\(/i.test(svg)) fail(`fallback/${category}.svg`, 'must be self-contained original vector art without scripts or external assets');
  }
}
const usage = new Map();
function productReference(productId, at, questionId) {
  id(productId, at);
  if (!products.has(productId)) fail(at, `unknown product ${String(productId)}`);
  else {
    const locations = usage.get(productId) ?? [];
    locations.push(at);
    usage.set(productId, locations);
    priceLeak(questionId, products.get(productId).priceCents, `${at} question id`);
  }
}
for (const [index, question] of questionRows.entries()) {
  const at = `questions[${index}]`;
  if (!object(question)) { fail(at, 'must be an object'); continue; }
  const required = ['id', 'type'];
  if (['single', 'higher_lower', 'tiebreaker'].includes(question.type)) required.push('productId');
  if (question.type === 'higher_lower') required.push('proposedPriceCents');
  if (['cart', 'showcase'].includes(question.type)) required.push('title', 'subtitle', 'items');
  fields(question, required, at);
  if (id(question.id, `${at}.id`)) {
    if (globalIds.has(question.id)) fail(`${at}.id`, `duplicate id ${question.id}`);
    globalIds.add(question.id);
    if (!questions.has(question.id)) questions.set(question.id, question);
  }
  if (!types.includes(question.type)) fail(`${at}.type`, 'unknown question type');
  if (['single', 'higher_lower', 'tiebreaker'].includes(question.type)) productReference(question.productId, `${at}.productId`, question.id);
  if (question.type === 'higher_lower') {
    const valid = positive(question.proposedPriceCents, `${at}.proposedPriceCents`);
    const actual = products.get(question.productId)?.priceCents;
    if (valid && Number.isSafeInteger(actual) && actual > 0) {
      const gap = BigInt(Math.abs(question.proposedPriceCents - actual));
      if (gap === 0n) fail(at, 'higher/lower proposed price equals actual price');
      if (gap * 10n < BigInt(actual) || gap * 10n > BigInt(actual) * 6n) fail(at, 'higher/lower price gap must be 10–60% of actual');
    }
  }
  if (['cart', 'showcase'].includes(question.type)) {
    string(question.title, `${at}.title`);
    nullableString(question.subtitle, `${at}.subtitle`);
    const items = array(question.items, `${at}.items`);
    const [min, max] = question.type === 'cart' ? [5, 7] : [4, 6];
    if (items.length < min || items.length > max) fail(`${at}.items`, `must contain ${min}–${max} products`);
    let total = 0n;
    for (const [i, item] of items.entries()) {
      const itemAt = `${at}.items[${i}]`;
      if (!fields(item, ['productId', 'quantity'], itemAt)) continue;
      productReference(item.productId, `${itemAt}.productId`, question.id);
      const valid = positive(item.quantity, `${itemAt}.quantity`);
      const cents = products.get(item.productId)?.priceCents;
      if (valid && Number.isSafeInteger(cents) && cents > 0) total += BigInt(cents) * BigInt(item.quantity);
    }
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) fail(at, 'derived total exceeds safe integer cents');
  }
}
for (const [productId] of products) {
  const locations = usage.get(productId) ?? [];
  if (!locations.length) fail(`product ${productId}`, 'is unused; every product must belong to one question');
  if (locations.length > 1) fail(`product ${productId}`, `reused in ${locations.join(', ')}`);
}
const assignments = new Map();
function questionReference(questionId, at, expectedType) {
  id(questionId, at);
  const question = questions.get(questionId);
  if (!question) fail(at, `unknown question ${String(questionId)}`);
  else {
    const locations = assignments.get(questionId) ?? [];
    locations.push(at);
    assignments.set(questionId, locations);
    if (expectedType && question.type !== expectedType) fail(at, `must reference a ${expectedType} question; found ${question.type}`);
  }
  return question;
}
function direction(question) {
  if (!question || question.type !== 'higher_lower') return null;
  const actual = products.get(question.productId)?.priceCents;
  if (!Number.isSafeInteger(actual) || !Number.isSafeInteger(question.proposedPriceCents) || actual === question.proposedPriceCents) return null;
  return actual > question.proposedPriceCents ? 'higher' : 'lower';
}
if (fields(bank?.lineup, ['rounds', 'backups', 'tiebreakers'], 'lineup')) {
  const rounds = array(bank.lineup.rounds, 'lineup.rounds');
  if (rounds.length !== 4) fail('lineup.rounds', 'must contain exactly four rounds');
  const official = { higher: 0, lower: 0 };
  const expected = [['round1', 'single', 5], ['round2', 'cart', 5], ['round3', 'higher_lower', 6], ['round4', 'showcase', 1]];
  rounds.forEach((round, index) => {
    const at = `lineup.rounds[${index}]`;
    if (!fields(round, ['id', 'type', 'questionIds'], at)) return;
    const rule = expected[index];
    if (rule && (round.id !== rule[0] || round.type !== rule[1])) fail(at, `must be ${rule[0]} with type ${rule[1]}`);
    if (!rule) fail(at, 'unexpected extra round');
    const ids = array(round.questionIds, `${at}.questionIds`);
    if (rule && ids.length !== rule[2]) fail(at, `must contain exactly ${rule[2]} questions; found ${ids.length}`);
    ids.forEach((questionId, i) => {
      const q = questionReference(questionId, `${at}.questionIds[${i}]`, rule?.[1]);
      if (index === 2 && direction(q)) official[direction(q)]++;
    });
  });
  if (official.higher !== 3 || official.lower !== 3) fail('lineup.rounds[2]', `must split 3 higher / 3 lower; found ${official.higher} / ${official.lower}`);
  const backupCounts = { single: 0, cart: 0, higher_lower: 0, higher: 0, lower: 0 };
  array(bank.lineup.backups, 'lineup.backups').forEach((questionId, index) => {
    const q = questionReference(questionId, `lineup.backups[${index}]`);
    if (!q) return;
    if (q.type === 'tiebreaker') fail(`lineup.backups[${index}]`, 'tiebreakers must only appear in the tiebreaker lineup');
    if (['single', 'cart', 'higher_lower'].includes(q.type)) backupCounts[q.type]++;
    if (direction(q)) backupCounts[direction(q)]++;
  });
  for (const [type, minimum] of [['single', 3], ['cart', 1], ['higher_lower', 2], ['higher', 1], ['lower', 1]]) {
    if (backupCounts[type] < minimum) fail('lineup.backups', `need at least ${minimum} ${type} backup(s); found ${backupCounts[type]}`);
  }
  const ties = array(bank.lineup.tiebreakers, 'lineup.tiebreakers');
  if (ties.length < 5) fail('lineup.tiebreakers', 'need at least five tiebreakers');
  ties.forEach((questionId, i) => questionReference(questionId, `lineup.tiebreakers[${i}]`, 'tiebreaker'));
}
for (const [questionId] of questions) {
  const locations = assignments.get(questionId) ?? [];
  if (locations.length !== 1) fail(`question ${questionId}`, `must appear in exactly one lineup location; found ${locations.length}${locations.length ? ` (${locations.join(', ')})` : ''}`);
}
const logged = new Set();
let latestFreeze = null;
const logRows = array(research, 'research-log');
for (const [index, entry] of logRows.entries()) {
  const at = `research-log[${index}]`;
  if (!fields(entry, ['productId', 'sourceUrl', 'observedPriceText', 'observedAt', 'method', 'notes', 'frozenOn'], at)) continue;
  id(entry.productId, `${at}.productId`);
  if (logged.has(entry.productId)) fail(at, `duplicate product entry ${entry.productId}`);
  logged.add(entry.productId);
  https(entry.sourceUrl, `${at}.sourceUrl`);
  string(entry.observedPriceText, `${at}.observedPriceText`);
  string(entry.notes, `${at}.notes`);
  const observed = date(entry.observedAt, `${at}.observedAt`);
  // Expanding the bank preserves the original freeze for existing prices.
  const frozen = date(entry.frozenOn, `${at}.frozenOn`);
  if (frozen !== null) {
    latestFreeze = Math.max(latestFreeze ?? frozen, frozen);
    if (observed !== null && (observed > frozen || frozen - observed > 14 * 86400000)) fail(`${at}.observedAt`, 'must be within 14 days on or before this batch was frozen');
  }
  if (!['product_page', 'retailer_listing', 'search_snippet'].includes(entry.method)) fail(`${at}.method`, 'must be product_page, retailer_listing or search_snippet');
  const product = products.get(entry.productId);
  if (!product) { fail(at, `unknown product ${String(entry.productId)}`); continue; }
  if (entry.sourceUrl !== product.sourceUrl) fail(`${at}.sourceUrl`, 'does not match product.sourceUrl');
  if (entry.observedAt !== product.verifiedOn) fail(`${at}.observedAt`, 'must match the product verifiedOn date');
  if (product.needsRecheck !== (entry.method !== 'product_page')) fail(`${at}.method`, 'method does not agree with needsRecheck');
  if (typeof entry.observedPriceText === 'string') {
    const values = [...entry.observedPriceText.matchAll(/\$\s*([0-9][0-9,]*)(?:\.([0-9]{2}))?(?![0-9])/g)].map(match => Number(match[1].replaceAll(',', '')) * 100 + Number(match[2] ?? 0));
    if (!values.includes(product.priceCents)) fail(`${at}.observedPriceText`, 'must include the recorded price as a dollar amount');
  }
}
if (latestFreeze !== generated) fail('bank.generatedOn', 'must match the most recent price freeze');
for (const [productId] of products) if (!logged.has(productId)) fail('research-log', `missing entry for ${productId}`);
if (recheckCount * 2 >= productRows.length && productRows.length) fail('research-log', 'prices not confirmed on product pages must be a minority');
if (errors.length) {
  console.error(`content: FAIL — ${errors.length} violation(s)`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exitCode = 1;
} else {
  console.log(`content: OK — ${productRows.length} products, ${questionRows.length} questions, ${imageCount} images, ${recheckCount} needsRecheck`);
}

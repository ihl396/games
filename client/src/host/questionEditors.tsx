import { useState } from 'react';
import { PRODUCT_CATEGORIES, type Product, type ResolvedQuestion } from '../../../shared/src';
import { productPatchSchema, questionPatchSchema } from '../../../shared/src/commands';
import { ExternalLink } from 'lucide-react';
import { ConfirmDialog, Input, MoneyInput, formatCents } from '../core';
import { Select } from './fields';
import type { HostControls } from './model';

export function recheckReason(product: Product): string | null {
  const reasons = [product.needsRecheck ? 'the bank flags this price as unconfirmed' : null, product.retailer.trim().toLowerCase() === 'costco same-day' ? 'Costco Same-Day delivery pricing needs a local check' : null].filter(Boolean);
  return reasons.length ? reasons.join('; ') : null;
}
export function ProductRecheck({ product }: { product: Product }) {
  const reason = recheckReason(product);
  return reason && <p className="host-warning"><strong>⚠ Re-check price:</strong> {reason}. <a href={product.sourceUrl} aria-label={`Source for ${product.name}`} target="_blank" rel="noreferrer">Source <ExternalLink size={15} aria-hidden="true"/></a></p>;
}
export function ProductEditor({ product, controls: c, close }: { product: Product; controls: HostControls; close: () => void }) {
  const [draft, setDraft] = useState(product); const [price, setPrice] = useState<number | null>(product.priceCents);
  const [issues, setIssues] = useState<string[]>([]);
  function update<K extends keyof Product>(key: K, value: Product[K]) { setDraft(current => ({ ...current, [key]: value })); }
  const save = async () => {
    const { id: _id, ...fields } = draft;
    const parsed = productPatchSchema.safeParse({ ...fields, priceCents: price });
    if (!parsed.success) { setIssues(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)); throw new Error('Please correct the product details below.'); }
    await c.execute({ type: 'lineup.editProduct', productId: product.id, patch: parsed.data }); close();
  };
  return <ConfirmDialog open title={`Edit ${product.name}`} confirmLabel="Save product" onCancel={close} onConfirm={save}><fieldset disabled={c.disabled} className="host-stack">
    <ProductRecheck product={draft}/>
    {(['name', 'brand', 'model', 'description', 'packageSize', 'retailer', 'sourceUrl', 'verifiedOn', 'priceNote', 'imageCredit'] as const).map(key => <Input key={key} label={({ name: 'Product name', brand: 'Brand', model: 'Model or item number', description: 'Description', packageSize: 'Package size', retailer: 'Retailer', sourceUrl: 'Source link', verifiedOn: 'Verified on', priceNote: 'Price note', imageCredit: 'Image credit' })[key]} type={key === 'sourceUrl' ? 'url' : key === 'verifiedOn' ? 'date' : 'text'} value={draft[key] ?? ''} onChange={event => update(key, ['model', 'priceNote', 'imageCredit'].includes(key) ? event.target.value || null : event.target.value)}/>)}
    <MoneyInput label="Actual regular retail price" valueCents={price} onValueChange={setPrice}/>
    <Input label="Specifications · separate up to five with semicolons" value={draft.specs.join(';')} onChange={event => update('specs', event.target.value ? event.target.value.split(';') : [])}/>
    <Select label="Category" value={draft.category} onChange={event => { const category = PRODUCT_CATEGORIES.find(category => category === event.target.value); if (category) update('category', category); }}>{PRODUCT_CATEGORIES.map(category => <option key={category} value={category}>{category.replaceAll('_', ' ')}</option>)}</Select>
    <Select label="Difficulty" value={draft.difficulty} onChange={event => update('difficulty', Number(event.target.value) as Product['difficulty'])}>{[1, 2, 3, 4, 5].map(value => <option value={value} key={value}>{value}</option>)}</Select>
    <label className="host-check"><input type="checkbox" checked={draft.membershipPricing} onChange={event => update('membershipPricing', event.target.checked)}/>Membership price</label><label className="host-check"><input type="checkbox" checked={draft.needsRecheck} onChange={event => update('needsRecheck', event.target.checked)}/>Price needs re-checking</label>
    <Input label="Local image filename" value={draft.image ?? ''} onChange={event => update('image', event.target.value || null)}/>
    <Input label="Upload a product image" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
      const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
      void c.task(async () => { const mimeType = file.type; if (mimeType !== 'image/jpeg' && mimeType !== 'image/png' && mimeType !== 'image/webp') throw new Error('Choose a JPEG, PNG or WebP image.'); const result = await c.api.uploadImage({ field: 'image', filename: file.name, mimeType, bytes: new Uint8Array(await file.arrayBuffer()) }); update('image', result.filename); }, 'Image uploaded. Save the product to use it.').catch(() => {});
    }}/>
    {issues.length > 0 && <ul role="alert">{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
  </fieldset></ConfirmDialog>;
}
export function QuestionEditor({ question, controls: c, close }: { question: ResolvedQuestion; controls: HostControls; close: () => void }) {
  const [price, setPrice] = useState<number | null>(question.type === 'higher_lower' ? question.proposedPriceCents : null);
  const [title, setTitle] = useState('title' in question ? question.title : ''); const [subtitle, setSubtitle] = useState('subtitle' in question ? question.subtitle ?? '' : '');
  return <ConfirmDialog open title="Edit question" confirmLabel="Save question" onCancel={close} onConfirm={async () => {
    const patch = question.type === 'higher_lower' ? { proposedPriceCents: price } : { title, subtitle: subtitle || null };
    const parsed = questionPatchSchema.safeParse(patch); if (!parsed.success) throw new Error(parsed.error.issues.map(issue => issue.message).join('; '));
    await c.execute({ type: 'lineup.editQuestion', questionId: question.id, patch: parsed.data }); close();
  }}><fieldset disabled={c.disabled} className="host-stack">{question.type === 'higher_lower' ? <><MoneyInput label="Proposed price" valueCents={price} onValueChange={setPrice}/><p>Actual {formatCents(question.product.priceCents)} · {question.product.retailer}. Proposed and actual prices must differ.</p></> : <><Input label="Question title" required value={title} onChange={event => setTitle(event.target.value)}/><Input label="Subtitle" value={subtitle} onChange={event => setSubtitle(event.target.value)}/></>}</fieldset></ConfirmDialog>;
}

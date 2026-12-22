import { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, CircleAlert, Database, Dices, ExternalLink, Gift, ListPlus, LockKeyhole, Package, Pencil, Search, ShoppingBasket, Shuffle, Trophy, Undo2 } from 'lucide-react';
import { ROUNDS, type BankValidationIssue, type Product, type ResolvedLineup, type ResolvedQuestion, type RoundId } from '../../../shared/src';
import { itemCount } from '../../../shared/src/itemCount';
import { Button, formatCents } from '../core';
import { BankTools } from './bankTools';
import { ProductEditor, ProductRecheck, QuestionEditor, recheckReason } from './questionEditors';
import { legal, questionItems, questionLabels, questionName, type HostControls } from './model';
import { dealOrder, lineupOrder, shuffleOrder } from './shuffle';
import './questions.css';

type GroupId = RoundId | 'backups' | 'tiebreakers';
const labels = { round1: 'Singles', round2: 'Carts', round3: 'Higher / lower', round4: 'Showcase', tiebreakers: 'Tiebreakers', backups: 'Backups' };
const icons = { round1: Package, round2: ShoppingBasket, round3: ArrowUp, round4: Gift, tiebreakers: Trophy, backups: ListPlus };
type Order = ReturnType<typeof lineupOrder>;

function groupsOf(lineup: ResolvedLineup): { id: GroupId; questions: ResolvedQuestion[] }[] {
  return [...lineup.rounds, { id: 'tiebreakers', questions: lineup.tiebreakers }, { id: 'backups', questions: lineup.backups }];
}
function flagged(question: ResolvedQuestion) {
  return questionItems(question).some(({ product }) => recheckReason(product));
}
function matches(question: ResolvedQuestion, query: string) {
  return [questionName(question), ...questionItems(question).flatMap(({ product }) =>
    [product.name, product.brand, product.retailer, product.model, product.category, product.packageSize])]
    .some(text => text?.toLowerCase().includes(query));
}
function Thumbnail({ product }: { product: Product }) {
  const [failed, setFailed] = useState<string | null>(null);
  return product.image && product.image !== failed
    ? <img className="question-photo" src={'/media/' + encodeURIComponent(product.image)} onError={() => setFailed(product.image)} alt=""/>
    : <span className="question-symbol"><Package size={21}/></span>;
}

function ProductDetails({ product, quantity, bundle, edit }: {
  product: Product; quantity: number; bundle: boolean; edit: (() => void) | undefined;
}) {
  return <div className="host-product-line question-product">
    {bundle && <Thumbnail product={product}/>}
    <div>
      {bundle && <strong>{quantity} × {product.name} · {formatCents(product.priceCents * quantity)}</strong>}
      <div className="product-meta">
        <span>{product.retailer} · {product.packageSize}{quantity > 1 && ' · ' + formatCents(product.priceCents) + ' each'}{product.membershipPricing && ' · Membership price'}</span>
        <details>
          <summary>Specs</summary>
          <p>{product.description}</p>
          <p>{[product.brand, product.model, ...product.specs].filter(Boolean).join(' · ')}</p>
          <p>Verified {product.verifiedOn}{product.priceNote && ' · ' + product.priceNote}</p>
        </details>
      </div>
      <ProductRecheck product={product}/>
    </div>
    <div className="host-row">
      {!recheckReason(product) && <a href={product.sourceUrl} aria-label={`Source for ${product.name}`} target="_blank" rel="noreferrer">
        Source <ExternalLink size={16} aria-hidden="true"/>
      </a>}
      {edit && <Button variant="secondary" aria-label="Edit product" onClick={edit}><Pencil size={16} aria-hidden="true"/>Edit</Button>}
    </div>
  </div>;
}

function Swap({ question, controls: c }: { question: ResolvedQuestion; controls: HostControls }) {
  const [choice, setChoice] = useState('');
  const options = c.view.lineup.backups.filter(candidate => candidate.type === question.type);
  const selected = options.find(option => option.id === choice);
  if (!options.length) return null;
  return <form className="question-swap" onSubmit={event => {
    event.preventDefault();
    if (selected) c.attempt({ type: 'lineup.swap', questionId: question.id, backupQuestionId: selected.id });
  }}>
    <select className="host-select" aria-label={`Backup for ${questionName(question)}`} value={selected?.id ?? ''} disabled={c.disabled} onChange={event => setChoice(event.target.value)}>
      <option value="">Choose a backup</option>
      {options.map(candidate => <option key={candidate.id} value={candidate.id}>{questionName(candidate)}</option>)}
    </select>
    <Button type="submit" variant="secondary" disabled={c.disabled || !selected}>Swap</Button>
  </form>;
}

interface RowProps {
  question: ResolvedQuestion; index: number; group: GroupId; count: number; searching: boolean;
  controls: HostControls; expanded: boolean; toggle: () => void;
  editProduct: (product: Product) => void; editQuestion: (question: ResolvedQuestion) => void;
}

function QuestionRow({ question: q, index, group, count, searching, controls: c, expanded, toggle, editProduct, editQuestion }: RowProps) {
  const name = questionName(q);
  const items = questionItems(q);
  const total = items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0);
  const official = group !== 'tiebreakers' && group !== 'backups';
  const movable = official && count > 1 && legal(c, 'lineup.move');
  const editable = legal(c, 'lineup.editProduct');
  const kind = searching ? labels[group] : group === 'backups' ? questionLabels[q.type] : '';
  const hint = q.type === 'higher_lower'
    ? `${formatCents(q.proposedPriceCents)} · ${total > q.proposedPriceCents ? 'Higher' : 'Lower'}`
    : 'items' in q ? itemCount(items) : q.product.retailer;
  return <article className="question-row" data-expanded={expanded}>
    <div className="question-summary">
      <button type="button" className="question-open" aria-expanded={expanded} aria-label={`Details for ${name}`} onClick={toggle}>
        <span className="question-index">{index + 1}</span>
        {'product' in q ? <Thumbnail product={q.product}/> : <span className="question-symbol">
          {q.type === 'cart' ? <ShoppingBasket/> : <Gift/>}
        </span>}
        <span className="question-name"><strong>{name}</strong><small>
          {flagged(q) && <span className="question-flag"><CircleAlert size={15} aria-hidden="true"/>Check price</span>}
          {kind && kind + ' · '}{hint}
        </small></span>
        <strong className="question-price">{formatCents(total)}</strong>
        <ChevronDown className="question-chevron" size={18} aria-hidden="true"/>
      </button>
      {movable && <div className="question-moves">
        {([-1, 1] as const).map(step => {
          const Icon = step < 0 ? ArrowUp : ArrowDown;
          const target = index + step;
          return <button type="button" key={step} disabled={c.disabled || target < 0 || target >= count}
            aria-label={`Move ${name} ${step < 0 ? 'earlier' : 'later'}`}
            onClick={() => c.attempt({ type: 'lineup.move', questionId: q.id, toIndex: target })}><Icon size={18}/></button>;
        })}
      </div>}
    </div>
    {expanded && <div className="question-details">
      {'items' in q && q.subtitle && <p>{q.subtitle}</p>}
      {items.map(({ product, quantity }) => <ProductDetails key={product.id} product={product} quantity={quantity}
        bundle={'items' in q} edit={editable && !c.disabled ? () => editProduct(product) : undefined}/>)}
      <div className="host-row question-actions">
        {legal(c, 'lineup.editQuestion') && ('items' in q || q.type === 'higher_lower') &&
          <Button variant="secondary" disabled={c.disabled} onClick={() => editQuestion(q)}><Pencil size={16} aria-hidden="true"/>Edit question</Button>}
        {official && legal(c, 'lineup.swap') && <Swap question={q} controls={c}/>}
      </div>
    </div>}
  </article>;
}

export function QuestionsPanel({ controls: c, initialIssues = [] }: { controls: HostControls; initialIssues?: BankValidationIssue[] }) {
  const { lineup } = c.view;
  const [product, setProduct] = useState<Product | null>(null);
  const [question, setQuestion] = useState<ResolvedQuestion | null>(null);
  const [bank, setBank] = useState(initialIssues.length > 0);
  const [group, setGroup] = useState<GroupId>('round1');
  const [open, setOpen] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [undo, setUndo] = useState<{ before: Order; after: Order } | null>(null);
  const editable = legal(c, 'lineup.reorder');
  const current = lineupOrder(lineup);
  const canUndo = undo && current.questionIds.join(',') === undo.after.questionIds.join(',');
  const groups = groupsOf(lineup);
  const active = groups.find(g => g.id === group)!;
  const round = lineup.rounds.find(r => r.id === group);
  const hasSpare = round && lineup.backups.some(q => q.type === round.type);
  const query = search.trim().toLowerCase();
  const all = groups.flatMap(g => g.questions.map((q, index) => ({ q, index, group: g.id, count: g.questions.length })));
  const visible = all.filter(entry => query ? matches(entry.q, query) : entry.group === group);
  function choose(id: GroupId) { setGroup(id); setOpen(null); setSearch(''); }
  function reorder(order: Order, restore = false) {
    void c.execute(order).then(() => {
      setUndo(restore ? null : { before: current, after: order });
      setOpen(null);
      setSearch('');
    }).catch(() => {});
  }
  return <div className="questions">
    <div className="questions-header">
      <div className="host-row">
        <h2>Questions</h2>
        <span>{lineup.rounds.reduce((sum, r) => sum + r.questions.length, 0)} in play · {all.reduce((sum, { q }) => sum + questionItems(q).length, 0)} products</span>
      </div>
      <div className="host-row">
        <Button variant="secondary" aria-expanded={bank} onClick={() => setBank(!bank)}><Database size={17} aria-hidden="true"/>Bank</Button>
        {editable ? <>
          {canUndo && <Button variant="secondary" disabled={c.disabled} onClick={() => reorder(undo.before, true)}><Undo2 size={17} aria-hidden="true"/>Undo</Button>}
          <Button variant="secondary" disabled={c.disabled} title="Reorder the same questions within each round and the tiebreakers" onClick={() => reorder(shuffleOrder(lineup))}>
            <Shuffle size={17} aria-hidden="true"/>Shuffle all
          </Button>
          <Button disabled={c.disabled} title="Draw from the lineup and matching backups in every round" onClick={() => reorder(dealOrder(lineup))}>
            <Dices size={19} aria-hidden="true"/>New lineup
          </Button>
        </> : <span><LockKeyhole size={16} aria-hidden="true"/>Read only</span>}
      </div>
    </div>
    {bank && <BankTools controls={c} initialIssues={initialIssues}/>}
    <div className="questions-body">
      <div className="question-groups">
        <label className="question-search"><Search size={18} aria-hidden="true"/>
          <input type="search" aria-label="Search all questions" placeholder="Find a product" value={search} onChange={event => { setSearch(event.target.value); setOpen(null); }}/>
        </label>
        <nav aria-label="Question groups">
          {groups.map(({ id, questions }) => {
            const Icon = icons[id];
            return <button type="button" key={id} aria-label={labels[id]} aria-current={!query && group === id ? 'true' : undefined} onClick={() => choose(id)}>
              <Icon size={19} aria-hidden="true"/>{labels[id]}
              {questions.some(flagged) && <CircleAlert size={15} className="question-flag" aria-label="Check price"/>}
              <span>{questions.length}</span>
            </button>;
          })}
        </nav>
        <select className="host-select" aria-label="Question group" value={query ? '' : group} onChange={event => choose(event.target.value as GroupId)}>
          {query && <option disabled value="">Search</option>}
          {groups.map(({ id, questions }) => <option key={id} value={id}>{labels[id]} ({questions.length})</option>)}
        </select>
      </div>
      <section className="question-list" aria-label="Questions">
        <div className="question-list-header">
          <h3>{query ? `${visible.length} results` : ROUNDS.find(r => r.id === group)?.name ?? labels[group]}</h3>
          {editable && !query && <div className="host-row">
            {active.questions.length > 1 && <Button variant="secondary" disabled={c.disabled} onClick={() => reorder(shuffleOrder(lineup, group))}>
              <Shuffle size={17} aria-hidden="true"/>Shuffle
            </Button>}
            {round && hasSpare && <Button variant="secondary" title="Draw from this round and its backups" disabled={c.disabled} onClick={() => reorder(dealOrder(lineup, round.id))}>
              <Dices size={18} aria-hidden="true"/>Draw
            </Button>}
          </div>}
        </div>
        {visible.map(entry => <QuestionRow key={entry.q.id} question={entry.q} index={entry.index} count={entry.count}
          group={entry.group} searching={!!query} controls={c} expanded={open === entry.q.id}
          toggle={() => setOpen(open === entry.q.id ? null : entry.q.id)} editProduct={setProduct} editQuestion={setQuestion}/>)}
        {!visible.length && <p className="question-empty">{query ? 'No matches.' : 'No backups remain.'}</p>}
      </section>
    </div>
    {product && <ProductEditor key={product.id} product={product} controls={c} close={() => setProduct(null)}/>}
    {question && <QuestionEditor key={question.id} question={question} controls={c} close={() => setQuestion(null)}/>}
  </div>;
}

import { useState } from 'react';
import { ArrowDown, ArrowUp, LockKeyhole, Send } from 'lucide-react';
import type { Ack, BidValue } from '../../../shared/src/commands';
import type { PlayerCommandInput } from '../core';
import { Button, ConfirmDialog, MoneyInput, formatCents } from '../core';

export function answerText(value: BidValue): string { return value.kind === 'price' ? formatCents(value.amountCents) : value.choice === 'higher' ? 'Higher' : 'Lower'; }

interface BidControlsProps {
  captain: boolean;
  choiceQuestion: boolean;
  enabled: boolean;
  busy: boolean;
  execute: (command: PlayerCommandInput, success: string) => Promise<Ack>;
}

export function BidControls({ captain, choiceQuestion, enabled, busy, execute }: BidControlsProps) {
  const [amount, setAmount] = useState<number | null>(null);
  const [choice, setChoice] = useState<'higher' | 'lower' | null>(null);
  const [confirmation, setConfirmation] = useState<BidValue | null>(null);
  const value: BidValue | null = choiceQuestion ? choice ? { kind: 'choice', choice } : null : amount === null ? null : { kind: 'price', amountCents: amount };
  const ready = enabled && !busy;
  function review() {
    if (!value || !ready) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setConfirmation(value);
  }
  return <section className="player-dock" aria-label={captain ? 'Official team answer' : 'Private team suggestion'}>
    <form className="player-bid-form" onSubmit={event => {
      event.preventDefault();
      if (!value || !ready) return;
      if (captain) review();
      else void execute({ type: 'suggestion.set', value }, `Shared ${answerText(value)} with your team.`);
    }}>
      {choiceQuestion ? <div className="player-choice-buttons" role="group" aria-label={captain ? 'Your team answer' : 'Your suggestion'}>
        {(['higher', 'lower'] as const).map(option => {
          const Icon = option === 'higher' ? ArrowUp : ArrowDown;
          return <Button key={option} variant={choice === option ? 'primary' : 'secondary'} aria-label={option === 'higher' ? '↑ Higher' : '↓ Lower'} aria-pressed={choice === option} disabled={!ready} onClick={() => setChoice(option)}>
            <Icon size={22} aria-hidden="true"/>{option === 'higher' ? 'Higher' : 'Lower'}
          </Button>;
        })}
      </div> : <MoneyInput label={captain ? 'Official bid ($)' : 'Your suggestion ($)'} valueCents={amount} onValueChange={setAmount} placeholder="0.00" disabled={!ready} enterKeyHint="done" maxLength={12}/>}
      <Button type="submit" aria-label={captain ? 'Review & lock' : 'Send suggestion'} disabled={!ready || value === null} busy={busy}>
        {captain ? <><LockKeyhole size={18} aria-hidden="true"/>Review</> : <><Send size={18} aria-hidden="true"/>Send</>}
      </Button>
    </form>
    <ConfirmDialog open={captain && confirmation !== null && enabled} title={`Lock in ${confirmation ? answerText(confirmation) : ''}?`} confirmLabel="Yes, lock in" onCancel={() => setConfirmation(null)} onConfirm={async () => {
      if (!confirmation || !enabled || busy) return;
      const ack = await execute({ type: 'bid.submit', value: confirmation }, `Locked in ${answerText(confirmation)}.`);
      if (!ack.ok) throw new Error(ack.error.message);
      setConfirmation(null);
    }}><p>This is your team’s final answer.</p>{confirmation?.kind === 'price' && confirmation.amountCents >= 1_000_000 && <p><strong>That is {formatCents(confirmation.amountCents)} — please double-check the dollars and cents.</strong></p>}</ConfirmDialog>
  </section>;
}

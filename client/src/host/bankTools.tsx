import { useState } from 'react';
import { Download, FileDown, RotateCcw, RefreshCw } from 'lucide-react';
import { validateBank, type BankValidationIssue } from '../../../shared/src';
import { Button, Input } from '../core';
import { bankFromLineup } from './lineupExport';
import { downloadFile, legal, type HostControls } from './model';

export function BankTools({ controls: c, initialIssues }: { controls: HostControls; initialIssues: BankValidationIssue[] }) {
  const [issues, setIssues] = useState(initialIssues);
  const locked = c.disabled || c.view.phase !== 'lobby';
  function exportFile(room: boolean) {
    void c.task(async () => {
      const bank = room ? bankFromLineup(c.view.lineup) : await c.api.getBank();
      downloadFile(room ? `room-${c.view.roomCode}-lineup.json` : 'question-bank.json', JSON.stringify(bank, null, 2), 'application/json');
    }, 'Exported. Keep the answers private.').catch(() => {});
  }
  function importFile(file: File) {
    void c.task(async () => {
      let input: unknown;
      try { input = JSON.parse(await file.text()) as unknown; }
      catch { setIssues([{ path: 'file', message: 'This file is not readable JSON. Nothing was changed.' }]); return; }
      const result = validateBank(input);
      if (!result.ok) { setIssues(result.issues); return; }
      setIssues([]);
      c.confirm({
        title: 'Replace the saved question bank?', label: 'Import bank',
        description: `The file is valid. ${result.bank.products.length} products and ${result.bank.questions.length} questions will replace the saved bank for new rooms. Existing rooms keep their lineups until reloaded.`,
        action: () => c.task(() => c.api.replaceBank(result.bank), 'Bank imported. Reload to use it here.'),
      });
    }).catch(() => {});
  }
  return <section className="bank-tools" aria-label="Bank tools">
    <div className="host-row">
      {legal(c, 'lineup.reload') && <Button variant="secondary" disabled={locked} onClick={() => c.confirm({
        title: 'Reload this room’s lineup?', label: 'Reload lineup',
        description: 'The saved bank replaces this room’s questions, edits and order. Your roster and settings stay.',
        action: () => c.execute({ type: 'lineup.reload' }),
      })}><RefreshCw size={17} aria-hidden="true"/>Reload from bank</Button>}
      <Button variant="secondary" disabled={c.disabled} aria-label="Export this room’s lineup" onClick={() => exportFile(true)}>
        <FileDown size={17} aria-hidden="true"/>Export lineup
      </Button>
      <Button variant="secondary" disabled={c.disabled} aria-label="Export bank for new rooms" onClick={() => exportFile(false)}>
        <Download size={17} aria-hidden="true"/>Export bank
      </Button>
      <Button variant="danger" disabled={locked} onClick={() => c.confirm({
        title: 'Restore the shipped question bank?', label: 'Reset bank',
        description: 'Replace the saved bank with the original. Export any edits first. Existing rooms keep their lineup until reloaded.',
        action: () => c.task(() => c.api.resetBank(), 'Original bank restored. Reload to use it here.'),
      })}><RotateCcw size={17} aria-hidden="true"/>Reset bank</Button>
    </div>
    <p>The lineup includes room edits. The bank supplies new rooms. Both exports contain answers.</p>
    <Input label="Import a question bank · JSON file" type="file" accept=".json,application/json" disabled={locked} onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) importFile(file);
    }}/>
    {issues.length > 0 && <div role="alert" className="host-warning"><strong>Import stopped · nothing changed</strong>
      <ul>{issues.map((issue, index) => <li key={index}><strong>{issue.path || 'Bank'}:</strong> {issue.message}</li>)}</ul></div>}
  </section>;
}

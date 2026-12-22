import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateBank, type QuestionBank } from '../../../shared/src';
import { editedLineupFixture, hostFixture, hostProps } from './catalogue';
import { bankFromLineup } from './lineupExport';
import { downloadFile } from './model';
import { HostScreen } from './screen';

vi.mock('./model', async importOriginal => ({ ...await importOriginal<typeof import('./model')>(), downloadFile: vi.fn() }));
afterEach(() => vi.clearAllMocks());

function expandBank(bank: QuestionBank) {
  const question = (id: string) => {
    const definition = bank.questions.find(candidate => candidate.id === id)!;
    if ('items' in definition) return { ...definition, items: definition.items.map(({ productId, quantity }) => ({ product: bank.products.find(product => product.id === productId), quantity })) };
    const { productId, ...fields } = definition;
    return { ...fields, product: bank.products.find(product => product.id === productId) };
  };
  return {
    bankGeneratedOn: bank.generatedOn,
    rounds: bank.lineup.rounds.map(({ questionIds, ...round }) => ({ ...round, questions: questionIds.map(question) })),
    backups: bank.lineup.backups.map(question),
    tiebreakers: bank.lineup.tiebreakers.map(question),
  };
}

describe('room lineup exports', () => {
  it('round trips every edited field, swap and order through JSON and the shared bank validator', () => {
    const view = editedLineupFixture();
    const before = structuredClone(view.lineup);
    const result = validateBank(JSON.parse(JSON.stringify(bankFromLineup(view.lineup))));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(expandBank(result.bank)).toEqual(before);
    expect(view.lineup).toEqual(before);
  });

  it('exports the bank used by new rooms separately from room edits', async () => {
    const bank = bankFromLineup(hostFixture().lineup);
    const getBank = vi.fn().mockResolvedValue(bank);
    const props = { ...hostProps(editedLineupFixture()), initialPanel: 'questions' as const, api: { ...hostProps().api, getBank } };
    render(<HostScreen {...props}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Bank' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export bank for new rooms' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledWith('question-bank.json', JSON.stringify(bank, null, 2), 'application/json'));
    expect(getBank).toHaveBeenCalledTimes(1);
    expect(expandBank(bank)).not.toEqual(props.view!.lineup);
  });

  it('downloads the latest room snapshot and re-imports its validated lineup unchanged', async () => {
    const getBank = vi.fn(); const replaceBank = vi.fn().mockResolvedValue({ ok: true });
    const props = { ...hostProps(), initialPanel: 'questions' as const, api: { ...hostProps().api, getBank, replaceBank } };
    const rendered = render(<HostScreen {...props}/>);
    const view = editedLineupFixture();
    rendered.rerender(<HostScreen {...props} view={view}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Bank' }));
    fireEvent.click(screen.getByRole('button', { name: 'Export this room’s lineup' }));
    await waitFor(() => expect(downloadFile).toHaveBeenCalledTimes(1));
    const [filename, contents, mimeType] = vi.mocked(downloadFile).mock.calls[0]!;
    expect(filename).toBe('room-ABC234-lineup.json'); expect(mimeType).toBe('application/json');
    expect(getBank).not.toHaveBeenCalled();
    const validation = validateBank(JSON.parse(contents));
    expect(validation.ok).toBe(true);
    if (!validation.ok) throw new Error(JSON.stringify(validation.issues));
    await waitFor(() => expect(screen.getByLabelText('Import a question bank · JSON file')).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Import a question bank · JSON file'), { target: { files: [{ name: filename, text: async () => contents }] } });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('The file is valid'); expect(replaceBank).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import bank' }));
    await waitFor(() => expect(replaceBank).toHaveBeenCalledWith(validation.bank));
    expect(expandBank(replaceBank.mock.calls[0]![0] as QuestionBank)).toEqual(view.lineup);
  });
});

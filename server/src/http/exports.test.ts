import { rmSync } from 'node:fs';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFinishedFixture } from '../testing/fixtures';
import { exportCsv } from './csv';
import { exportFixture, testApp } from './test-support';

const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });

/** Parse RFC 4180 cells, including embedded quotes/newlines, to check the spreadsheet's values. */
function readCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  const input = csv.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (char === ',' && !quoted) { row.push(value); value = ''; }
    else if (char === '\r' && input[i + 1] === '\n' && !quoted) { row.push(value); rows.push(row); row = []; value = ''; i++; }
    else value += char;
  }
  return rows;
}

describe('spreadsheet results exports', () => {
  it('returns the exact JSON DTO and one downloadable UTF-8 CSV with standings, answers, actual prices, points and adjustments', async () => {
    const fixture = testApp(); directories.push(fixture.directory);
    const exported = exportFixture();
    exported.scoreLedger.push({ id: 'manual-1', teamId: 'team-1', questionId: null, attempt: null, points: -50, reason: 'Correction, with "quotes"\nand a newline', void: false, createdAt: exported.exportedAt });
    vi.mocked(fixture.runtime.rooms.exportRoom).mockReturnValue({ ok: true, data: exported });
    vi.mocked(fixture.runtime.rooms.getRoom).mockReturnValue(createFinishedFixture());
    const json = await request(fixture.app).get('/api/rooms/abc234/export.json').set('Authorization', fixture.authorization).expect(200, exported);
    expect(json.headers['content-disposition']).toContain('ABC234-results.json');
    const csv = await request(fixture.app).get('/api/rooms/abc234/export.csv').set('Authorization', fixture.authorization).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('ABC234-results.csv');
    const rows = readCsv(csv.text);
    expect(rows[0]).toEqual(['Final standings']);
    expect(rows[2]).toEqual(['1', exported.room.teams[0]!.name, String(exported.room.leaderboard[0]!.totalPoints)]);
    const first = exported.room.history[0]!;
    const firstRows = rows.filter(row => row[0] === first.question.id);
    expect(firstRows).toHaveLength(6);
    const exact = firstRows.find(row => row[4] === exported.room.teams[0]!.name)!;
    expect(exact[5]).toBe(String(first.attempts[0]!.bids[0]!.value.kind === 'price' ? first.attempts[0]!.bids[0]!.value.amountCents : ''));
    expect(exact[6]).toBe(String('product' in first.question ? first.question.product.priceCents : 0));
    expect(exact[7]).toBe('200');
    expect(firstRows.find(row => row[4] === exported.room.teams[5]!.name)?.slice(5, 8)).toEqual(['', exact[6], '0']);
    const cart = exported.room.history.find(history => history.question.type === 'cart')!.question;
    if (!('items' in cart)) throw new Error('Expected cart');
    expect(rows.find(row => row[0] === cart.id)?.[6]).toBe(String(cart.items.reduce((sum, item) => sum + item.quantity * item.product.priceCents, 0)));
    const higherLower = exported.room.history.find(history => history.question.type === 'higher_lower')!;
    expect(rows.find(row => row[0] === higherLower.question.id)?.[5]).toMatch(/^(higher|lower)$/);
    expect(rows.at(-1)).toEqual([exported.room.teams[0]!.name, "'-50", 'Correction, with "quotes"\nand a newline', 'false', String(exported.exportedAt)]);
    expect(rows.findIndex(row => row[0] === 'Manual adjustments')).toBeGreaterThan(rows.findIndex(row => row[0] === 'Per-question answers (all prices in cents)'));
  });
  it('neutralizes every formula prefix and leading whitespace/control bypass while preserving CSV escaping', () => {
    for (const name of ['=HYPERLINK("https://invalid")', '+SUM(1,2)', '-1+2', '@SUM(1,2)', ' \t=1+2', '\r\n=1+2']) {
      const exported = exportFixture();
      exported.room.teams[0]!.name = name;
      exported.room.history[0]!.question = { ...exported.room.lineup.rounds[0].questions[0]!, product: { ...exported.room.lineup.rounds[0].questions[0]!.product, name } };
      exported.scoreLedger.push({ id: 'manual', teamId: exported.room.teams[0]!.id, questionId: null, attempt: null, points: 10, reason: name, void: false, createdAt: 100 });
      const rows = readCsv(exportCsv(exported, createFinishedFixture()));
      const cells = rows.flat();
      expect(cells).toContain(`'${name}`);
      expect(cells).not.toContain(name);
      expect(cells.some(cell => /^[\s]*[=+@-]/.test(cell))).toBe(false);
    }
  });
  it('retains earlier rebid answers with zero points and voided histories without double-counting', () => {
    const exported = exportFixture();
    const rebid = exported.room.history.find(history => history.attempts.length === 2)!;
    const rows = readCsv(exportCsv(exported, createFinishedFixture())).filter(row => row[0] === rebid.question.id);
    expect(rows).toHaveLength(12);
    expect(rows.filter(row => row[3] === '1').every(row => row[7] === '0' && row[9] === 'Superseded attempt')).toBe(true);
    expect(rows.find(row => row[3] === '2' && row[4] === exported.room.teams[0]!.name)?.[7]).toBe('200');
    rebid.invalidated = true;
    expect(readCsv(exportCsv(exported, createFinishedFixture())).filter(row => row[0] === rebid.question.id).every(row => row[7] === '0' && row[8] === 'true')).toBe(true);
  });
  it('uses persisted eligibility for missing answers after an invalidated tiebreak, excluding other teams', () => {
    const state = createFinishedFixture();
    const history = state.history.at(-1)!;
    history.invalidated = true;
    history.attempts[0]!.lockedBids = {};
    state.tiebreakResults = [];
    const rows = readCsv(exportCsv(exportFixture(state), state)).filter(row => row[0] === history.questionId);
    expect(rows.map(row => row[4])).toEqual(['Jingle Bell Rockers', 'The Ho Ho Homies']);
    expect(rows.every(row => row[5] === '' && row[7] === '0' && row[8] === 'true')).toBe(true);
  });
  it('includes the current unscored question during an in-progress export', () => {
    const state = createFinishedFixture();
    const exported = exportFixture(state);
    const question = exported.room.lineup.rounds[0].questions[0]!;
    exported.room.history = [];
    exported.room.phase = 'question';
    exported.room.activeQuestion = {
      id: question.id, type: question.type, question, stage: 'bidding', roundId: 'round1', questionNumber: 1, questionCount: 5,
      attempt: 1, eligibleTeamIds: ['team-1', 'team-2'], presentationStep: 0, revealProgress: { revealedItemCount: 0, totalRevealed: false },
      timer: { status: 'running', durationMs: 30_000, deadlineAt: 1000 }, lockedBids: [{ teamId: 'team-1', value: { kind: 'price', amountCents: 900 } }],
      allOver: null, actualTotalCents: question.product.priceCents, higherLowerAnswer: null, results: null,
    };
    const rows = readCsv(exportCsv(exported, createFinishedFixture())).filter(row => row[0] === question.id);
    expect(rows).toHaveLength(2); expect(rows[0]![5]).toBe('900'); expect(rows[1]![5]).toBe('');
    expect(rows.every(row => row[9] === 'bidding')).toBe(true);
  });
});

import { readFile } from 'node:fs/promises';
import { test, expect, devices, type Page } from '@playwright/test';
import type { ExportJsonResponse, HostView, PlayerView } from '../shared/src';
import { Traffic } from './traffic';
import { decodeJoinQR } from './qr';
import { assertGuestCannotHost } from './browser-auth';

test('a full party through host, phone and TV, with secrecy, authorization and recovery', async ({ browser, browserName }, testInfo) => {
  const baseURL = process.env.E2E_BASE_URL!;
  const desktop = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce', acceptDownloads: true });
  const phoneContext = await browser.newContext({ ...devices[browserName === 'webkit' ? 'iPhone 13' : 'Pixel 7'], baseURL, reducedMotion: 'reduce' });
  const host = await desktop.newPage(), tv = await desktop.newPage(), phone = await phoneContext.newPage();
  const hostTraffic = await Traffic.attach(host, 'host'), tvTraffic = await Traffic.attach(tv, 'display'), phoneTraffic = await Traffic.attach(phone, 'player');
  const view = () => {
    const current = hostTraffic.latest<HostView>();
    if (!current) throw new Error(`Host URL ${host.url()}: no host state has arrived`);
    return current;
  };
  async function text(page: Page, value: string | RegExp) {
    await expect(page.getByText(value, { exact: typeof value === 'string' }).first(), `URL ${page.url()}: expected visible text ${String(value)}`).toBeVisible();
  }
  async function next(label: string) {
    await test.step(`Console next: ${label} / URL ${host.url()}`, async () => {
      const before = view().version;
      const button = host.getByRole('region', { name: 'Live show controls' }).getByRole('button', { name: label, exact: true });
      await expect(button, `Host URL ${host.url()}: expected next-step button “${label}”; actual stage ${view().phase}/${view().activeQuestion?.stage}`).toBeVisible();
      await button.click();
      await expect.poll(() => view().version, { message: `Host URL ${host.url()}: “${label}” should advance server version ${before}; actual version` }).toBeGreaterThan(before);
    });
  }
  async function stage(expected: string, heading: string) {
    await expect.poll(() => view().activeQuestion?.stage, { message: `Host ${host.url()}: expected question stage ${expected}; actual stage` }).toBe(expected);
    await expect(tv.getByRole('heading', { name: heading, exact: true }), `TV ${tv.url()}: expected stage ${expected} heading “${heading}”`).toBeVisible();
  }
  async function panel(label: string) { await host.getByRole('navigation', { name: 'Host panels' }).getByRole('button', { name: label, exact: true }).click(); }
  const dominant = host.getByRole('region', { name: 'Live show controls' }).locator('.host-next-button');
  const otherControls = host.locator('section').filter({ has: host.getByRole('heading', { name: 'Other show controls', exact: true }) });
  const completedTiebreaks: string[] = [];
  let forcedRivalId = '';
  let forcedWinnerId = '';
  async function arrangePrizeTie(ownTeamId: string) {
    await test.step('Recovery deliberately ties first place and the console warns before sharing its prize', async () => {
      await panel('Settings');
      await host.getByLabel('Tiebreaker · seconds', { exact: true }).fill('15');
      await host.getByRole('button', { name: 'Save settings', exact: true }).click();
      await expect.poll(() => view().settings.timersSeconds.tiebreaker).toBe(15);
      const points = Math.max(...view().teams.map(team => team.totalPoints)) + 100;
      forcedRivalId = view().teams.find(team => team.id !== ownTeamId)!.id;
      await panel('Recovery');
      for (const teamId of [ownTeamId, forcedRivalId]) {
        const before = view().teams.find(team => team.id === teamId)!.totalPoints;
        await host.getByRole('button', { name: 'Adjust a team’s score', exact: true }).click();
        const dialog = host.getByRole('dialog', { name: 'Adjust a team’s score', exact: true });
        await dialog.getByLabel('Team to adjust', { exact: true }).selectOption(teamId);
        await dialog.getByLabel('Points to add or subtract', { exact: true }).fill(String(points - before));
        await dialog.getByLabel('Reason · required', { exact: true }).fill('Browser regression: deliberate first-place tie');
        await dialog.getByRole('button', { name: 'Apply score adjustment', exact: true }).click();
        await expect(dialog).toHaveCount(0);
        await expect.poll(() => view().teams.find(team => team.id === teamId)?.totalPoints).toBe(points);
      }
      expect(view().leaderboard.filter(entry => entry.rank === 1).map(entry => entry.teamId).sort(), 'Score recovery must establish exactly the two intended first-place teams').toEqual([ownTeamId, forcedRivalId].sort());
      await panel('Run show');
      await expect(dominant).toHaveAccessibleName('Run the tiebreaker for 1st place');
      const before = view().version;
      await otherControls.getByRole('button', { name: 'Start the finale', exact: true }).click();
      const dialog = host.getByRole('dialog', { name: 'Start the finale with shared places?', exact: true });
      await expect(dialog).toBeVisible();
      for (const teamId of [ownTeamId, forcedRivalId]) await expect(dialog).toContainText(view().teams.find(team => team.id === teamId)!.name);
      await expect(dialog).toContainText('will share 1st place and its prize.');
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
      expect(view().version, 'Cancelling shared prizes must not start the finale').toBe(before);
      await expect(dominant).toHaveAccessibleName('Run the tiebreaker for 1st place');
    });
  }
  async function settlePrizeTies(ownTeamId: string) {
    await expect(dominant).toBeVisible();
    while (/Run the tiebreaker/.test(await dominant.innerText())) {
      const label = (await dominant.innerText()).match(/Run the tiebreaker for (?:1st|2nd|3rd) place/)![0];
      await test.step(`${label}: teaser, product, phone bid, reveal and result`, async () => {
        await next(label);
        const active = view().activeQuestion!;
        expect(active.type).toBe('tiebreaker');
        expect(completedTiebreaks, 'Every attempt must use a new tiebreak question').not.toContain(active.id);
        const scores = view().teams.map(team => ({ id: team.id, points: team.totalPoints }));
        await stage('preview', 'Up next…');
        await text(tv, 'The prize-place tiebreak');
        await next('Show the product');
        if (active.question.type !== 'tiebreaker') throw new Error('Expected a tiebreak product');
        await text(tv, active.question.product.name);
        await next('Open bidding');
        await stage('bidding', 'Make your best guess');
        if (active.eligibleTeamIds.includes(ownTeamId)) {
          const otherTeams = active.eligibleTeamIds.filter(id => id !== ownTeamId);
          await expect.poll(() => otherTeams.every(id => view().activeQuestion!.lockedBids.some(bid => bid.teamId === id)), { message: 'Tied simulated captains must lock their bids before the phone chooses a distinct distance' }).toBe(true);
          await host.getByRole('button', { name: '+2s', exact: true }).click();
          const distances = view().activeQuestion!.lockedBids.map(bid => {
            if (bid.value.kind !== 'price') throw new Error('Tiebreak requires price bids');
            return Math.abs(bid.value.amountCents - active.actualTotalCents);
          });
          let difference = 0;
          while (distances.includes(difference)) difference++;
          const cents = active.actualTotalCents + difference;
          await phone.getByLabel('Official bid ($)', { exact: true }).fill((cents / 100).toFixed(2));
          await phone.getByRole('button', { name: 'Review & lock', exact: true }).click();
          await phone.getByRole('dialog').getByRole('button', { name: 'Yes, lock in', exact: true }).click();
          await expect.poll(() => view().activeQuestion!.lockedBids.find(bid => bid.teamId === ownTeamId)?.value).toEqual({ kind: 'price', amountCents: cents });
          await text(phone, `✓ Locked in · ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100)}`);
          if (active.eligibleTeamIds.length === 2 && otherTeams[0] === forcedRivalId) forcedWinnerId = difference === 0 ? ownTeamId : forcedRivalId;
        } else {
          await text(phone, 'You’re spectating this tiebreaker');
          await expect(phone.getByLabel('Official bid ($)', { exact: true })).toHaveCount(0);
          await expect.poll(() => view().activeQuestion!.lockedBids.length, { message: 'Every tied simulated captain must bid' }).toBe(active.eligibleTeamIds.length);
        }
        await next('Close bidding');
        await stage('closed', 'Bids are in.');
        await next('Reveal the bids');
        await stage('bids_revealed', 'Let’s see those guesses!');
        await next('Reveal the price');
        await stage('price_reveal', 'The moment of truth');
        await text(tv, new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(active.actualTotalCents / 100));
        await next('Show the points');
        await stage('results', 'The tiebreak result');
        const result = view().tiebreakResults.find(result => result.questionId === active.id)!;
        expect(result.teamIds.slice().sort()).toEqual(active.eligibleTeamIds.slice().sort());
        expect(view().teams.map(team => ({ id: team.id, points: team.totalPoints })), 'Sudden death changes places, never scores').toEqual(scores);
        if (active.eligibleTeamIds.includes(ownTeamId)) {
          expect(result.entries.filter(entry => entry.rank === 1).map(entry => entry.teamId), 'The deliberately distinct bid must produce the expected unique winner').toEqual([forcedWinnerId]);
          expect(view().leaderboard.find(entry => entry.teamId === forcedWinnerId)?.rank).toBe(1);
          const loser = forcedWinnerId === ownTeamId ? forcedRivalId : ownTeamId;
          expect(view().leaderboard.find(entry => entry.teamId === loser)?.rank).toBe(2);
        }
        completedTiebreaks.push(active.id);
      });
    }
  }
  try {
    await test.step('Host signs in and creates a real room', async () => {
      await host.goto('/host');
      await host.getByLabel('Host password', { exact: true }).fill(process.env.E2E_HOST_PASSWORD!);
      await host.getByRole('button', { name: 'Sign in', exact: true }).click();
      await host.getByRole('button', { name: 'Create a room', exact: true }).click();
      await expect.poll(() => hostTraffic.latest<HostView>()?.phase, { message: `Host ${host.url()}: expected newly created lobby` }).toBe('lobby');
    });
    const code = view().roomCode;
    await test.step('Set short timers and the actual QR join address through Settings', async () => {
      await panel('Settings');
      await host.getByLabel('Public base address', { exact: true }).fill(baseURL);
      await host.getByRole('button', { name: 'Use this join address', exact: true }).click();
      await expect.poll(() => view().joinUrl, { message: 'Join URL must use this ephemeral real server' }).toBe(`${baseURL}/play/${code}`);
      for (const label of ['Mystery product', 'Shopping cart', 'Higher or lower', 'Showcase', 'Tiebreaker']) await host.getByLabel(`${label} · seconds`, { exact: true }).fill('6');
      await host.getByLabel('Extend by · seconds', { exact: true }).fill('2');
      await host.getByLabel('Mute TV sound', { exact: true }).check();
      await host.getByRole('button', { name: 'Save settings', exact: true }).click();
      await expect.poll(() => Object.values(view().settings.timersSeconds), { message: 'Expected all five timers saved as six seconds' }).toEqual([6, 6, 6, 6, 6]);
    });
    await test.step('Register 22 simulated players into six teams through the roster console', async () => {
      await panel('Roster');
      await host.getByLabel('Simulated player count', { exact: true }).fill('22');
      await host.getByRole('button', { name: 'Add simulated players', exact: true }).click();
      await expect.poll(() => view().players.filter(player => player.isBot && player.teamId).length, { timeout: 30_000, message: 'Host expected 22 registered, assigned simulated players; actual count' }).toBe(22);
      expect(view().teams.map(team => team.memberIds.length).sort(), 'Expected six teams distributed 3,3,4,4,4,4').toEqual([3, 3, 4, 4, 4, 4]);
      await expect(host.getByRole('heading', { name: 'The party · 22 players', exact: true })).toBeVisible();
    });
    let ownTeamId = '';
    let teamName = '';
    await test.step('Phone uses join page, names itself, joins a team; TV QR decodes to the same address', async () => {
      await tv.goto(`/display/${code}`);
      await text(tv, code);
      await text(tv, /22 guests/);
      const target = await decodeJoinQR(tv.getByRole('img', { name: 'Scan to join', exact: true }));
      expect(target, `TV ${tv.url()}: expected QR payload ${baseURL}/play/${code}; actual decoded content`).toBe(`${baseURL}/play/${code}`);
      await phone.goto('/');
      await phone.getByLabel('Room code', { exact: true }).fill(code.toLowerCase());
      await phone.getByRole('button', { name: 'Join the party', exact: true }).click();
      await expect(phone, 'Join page must navigate to the decoded TV QR target').toHaveURL(target);
      await phone.getByLabel('Display name', { exact: true }).fill('Browser Captain');
      await phone.getByRole('button', { name: 'Let’s play', exact: true }).click();
      const full = view().teams.find(team => team.memberIds.length === 4)!;
      await expect(phone.getByRole('button', { name: `${full.name} is full`, exact: true }), 'Full teams must reject joining in the controller').toBeDisabled();
      const team = view().teams.find(team => team.memberIds.length === 3)!;
      ownTeamId = team.id; teamName = team.name;
      await phone.getByRole('button', { name: `Join ${team.name}`, exact: true }).click();
      await text(phone, 'You’re on the list!');
      await text(tv, 'Browser Captain');
      await expect(host.getByRole('heading', { name: 'The party · 23 players', exact: true })).toBeVisible();
      await host.getByText('Browser Captain', { exact: true }).click();
      const details = host.getByRole('group').filter({ has: host.getByLabel('Name for Browser Captain', { exact: true }) });
      await details.getByRole('button', { name: 'Make captain', exact: true }).click();
      await text(phone, 'You’re the captain. You submit your team’s official answer.');
      expect(view().teams.find(team => team.id === ownTeamId)?.captainId, 'Host must make the browser player the captain').toBe(phoneTraffic.latest<PlayerView>()?.playerId);
    });
    await test.step('A removed guest rejoins from the same phone with a new player identity', async () => {
      const removedId = phoneTraffic.latest<PlayerView>()!.playerId;
      const details = host.getByRole('group').filter({ has: host.getByLabel('Name for Browser Captain', { exact: true }) });
      await details.getByRole('button', { name: 'Remove player', exact: true }).click();
      await host.getByRole('dialog', { name: 'Remove Browser Captain?', exact: true }).getByRole('button', { name: 'Remove player', exact: true }).click();
      await expect.poll(() => view().players.some(player => player.id === removedId)).toBe(false);
      await expect(phone.getByLabel('Display name', { exact: true })).toBeVisible();
      await phone.getByLabel('Display name', { exact: true }).fill('Browser Captain');
      await phone.getByRole('button', { name: 'Let’s play', exact: true }).click();
      await phone.getByRole('button', { name: `Join ${teamName}`, exact: true }).click();
      await text(phone, 'You’re on the list!');
      await expect.poll(() => phoneTraffic.latest<PlayerView>()?.playerId).not.toBe(removedId);
      const replacementId = phoneTraffic.latest<PlayerView>()!.playerId;
      await expect.poll(() => view().players.find(player => player.id === replacementId)?.teamId).toBe(ownTeamId);
      expect(view().players).toHaveLength(23);
      await host.getByText('Browser Captain', { exact: true }).click();
      await details.getByRole('button', { name: 'Make captain', exact: true }).click();
      await text(phone, 'You’re the captain. You submit your team’s official answer.');
      await expect.poll(() => view().teams.find(team => team.id === ownTeamId)?.captainId).toBe(replacementId);
    });
    await test.step('Guest stored credentials cannot read host data, impersonate host, or drive the game', async () => {
      await assertGuestCannotHost(phone, code);
      const guestHost = await phoneContext.newPage();
      await guestHost.goto('/host');
      await expect(guestHost.getByLabel('Host password', { exact: true }), `Guest URL ${guestHost.url()}: expected sign-in form`).toBeVisible();
      await expect(guestHost.getByRole('region', { name: 'Live show controls' })).toHaveCount(0);
      await guestHost.close();
      expect(view().phase, 'Rejected guest game.start must leave room in lobby').toBe('lobby');
    });
    await panel('Run show');
    const observed = new Set<string>();
    let tvMark = 0, phoneMark = 0;
    await next('Start the show');
    const questionCount = view().lineup.rounds.reduce((sum, round) => sum + round.questions.length, 0);
    expect(questionCount).toBe(17);
    for (let index = 0; index < questionCount; index++) {
      if (view().phase === 'round_intro') {
        await expect(tv.getByRole('heading', { name: view().round!.name, exact: true })).toBeVisible();
        await next('Get the first question ready');
      }
      const active = view().activeQuestion!;
      const id = active.id, type = active.type, actual = active.actualTotalCents;
      const name = `${index + 1}/${questionCount} ${type} ${id}`;
      observed.add(type);
      await test.step(`${name}: product → countdown → locks → bids → price → points`, async () => {
        await stage('preview', 'Up next…');
        await next('Show the product');
        const question = view().activeQuestion!.question;
        const products = 'items' in question ? question.items.map(item => item.product) : [question.product];
        await text(tv, products[0]!.name);
        if (type === 'showcase') {
          while (view().activeQuestion!.presentationStep < products.length) {
            await next(view().activeQuestion!.presentationStep >= products.length - 1 ? 'Show the whole showcase' : 'Show the next item');
          }
          for (const product of products) await text(tv, product.name);
        }
        await next('Open bidding');
        await stage('bidding', 'Make your best guess');
        await expect(tv.getByRole('timer'), `TV ${tv.url()}: ${name} must show a real countdown`).toHaveText(/^[1-6]$/);
        if (type === 'higher_lower') await phone.getByRole('button', { name: active.higherLowerAnswer === 'higher' ? '↑ Higher' : '↓ Lower', exact: true }).click();
        else await phone.getByLabel('Official bid ($)', { exact: true }).fill('0.01');
        await phone.getByRole('button', { name: 'Review & lock', exact: true }).click();
        await phone.getByRole('dialog').getByRole('button', { name: 'Yes, lock in', exact: true }).click();
        const lockedText = type === 'higher_lower' ? active.higherLowerAnswer === 'higher' ? 'Higher' : 'Lower' : '$0.01';
        await text(phone, `✓ Locked in · ${lockedText}`);
        await text(tv, '✓ Locked in');
        await expect.poll(() => view().activeQuestion?.lockedBids.find(bid => bid.teamId === ownTeamId)?.value,
          { message: `${name}: host must receive the real phone's locked answer` }).toEqual(type === 'higher_lower' ? { kind: 'choice', choice: active.higherLowerAnswer } : { kind: 'price', amountCents: 1 });
        if (index === 0) await test.step('Pause, reload phone, go offline and recover the same locked answer, extend and resume', async () => {
          await host.getByRole('button', { name: 'Pause', exact: true }).click();
          await expect.poll(() => view().activeQuestion?.timer.status).toBe('paused');
          await phone.reload();
          await text(phone, `✓ Locked in · ${lockedText}`);
          await expect(phone.getByLabel('Display name', { exact: true }), 'Reload must silently resume, without a name form').toHaveCount(0);
          await phoneContext.setOffline(true);
          await text(phone, 'Reconnecting… Your place is saved. Please wait.');
          await text(phone, `✓ Locked in · ${lockedText}`);
          await phoneContext.setOffline(false);
          await expect(phone.getByText('Reconnecting… Your place is saved. Please wait.', { exact: true })).toHaveCount(0);
          await text(phone, `✓ Locked in · ${lockedText}`);
          const remaining = view().activeQuestion!.timer.status === 'paused' ? view().activeQuestion!.timer : null;
          await host.getByRole('button', { name: '+2s', exact: true }).click();
          await expect.poll(() => { const timer = view().activeQuestion!.timer; return timer.status === 'paused' ? timer.remainingMs : null; }).toBe(remaining?.status === 'paused' ? remaining.remainingMs + 2000 : -1);
          await next('Resume bidding');
        });
        await expect.poll(() => view().activeQuestion?.stage === 'closed' || (view().activeQuestion?.lockedBids.length ?? 0) >= 3,
          { message: `${name}: expected phone plus simulated team bids, or server timer expiry` }).toBe(true);
        if (index === 1) {
          await expect.poll(() => view().activeQuestion?.stage, { message: `${name}: server countdown must close bidding automatically`, timeout: 10_000 }).toBe('closed');
        } else if (view().activeQuestion?.stage === 'bidding') await next('Close bidding');
        await stage('closed', 'Bids are in.');
        // A one-cent bid is under every price in this bank, so no all-over
        // branch can steal the console's next action in this complete party.
        await next('Reveal the bids');
        await stage('bids_revealed', 'Let’s see those guesses!');
        await text(tv, type === 'higher_lower' ? active.higherLowerAnswer === 'higher' ? '↑ Higher' : '↓ Lower' : '$0.01');
        await tvTraffic.assertSecret(actual, tvMark, name);
        await phoneTraffic.assertSecret(actual, phoneMark, name);
        const tvReveal = tvTraffic.mark(), phoneReveal = phoneTraffic.mark();
        await next('Reveal the price');
        await stage('price_reveal', 'The moment of truth');
        if (index === 0) {
          await tv.reload();
          await expect(tv.getByRole('heading', { name: 'The moment of truth', exact: true }), 'TV reload must resume the current reveal').toBeVisible();
        }
        while (!view().activeQuestion!.revealProgress.totalRevealed) {
          await tvTraffic.assertSecret(actual, tvMark, `${name} / partial reveal; total still secret`);
          await phoneTraffic.assertSecret(actual, phoneMark, `${name} / partial reveal; total still secret`);
          await next(view().activeQuestion!.revealProgress.revealedItemCount >= products.length ? 'Reveal the total' : 'Reveal the next price');
        }
        await tvTraffic.assertRevealed(actual, tvReveal, name);
        await phoneTraffic.assertRevealed(actual, phoneReveal, name);
        await text(tv, new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(actual / 100));
        if ('items' in question) expect(actual, `${name}: actual total must equal sum(price × quantity)`).toBe(question.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0));
        await next('Show the points');
        await stage('results', 'Points on the board!');
        await expect(phone.getByRole('heading', { name: 'How did you do?', exact: true })).toBeVisible();
        const ownResult = view().activeQuestion!.results!.find(result => result.teamId === ownTeamId)!;
        const scoring = type === 'showcase' ? view().settings.scoring.showcase : view().settings.scoring.standard;
        const expectedPoints = type === 'higher_lower' ? view().settings.scoring.higherLowerCorrect : ownResult.rank !== null && ownResult.rank <= 3 ? scoring.places[ownResult.rank - 1] : 0;
        expect(ownResult.points, `${name}: ${teamName} expected ${expectedPoints} points; actual ${JSON.stringify(ownResult)}`).toBe(expectedPoints);
        expect(ownResult.outcome, `${name}: real phone's answer must qualify`).toBe(type === 'higher_lower' ? 'correct' : 'qualifying');
        if (index === questionCount - 1) await arrangePrizeTie(ownTeamId);
        await settlePrizeTies(ownTeamId);
        if ((await dominant.innerText()).includes('Start the finale with shared places')) {
          await otherControls.getByRole('button', { name: 'Show the standings', exact: true }).click();
        } else await next('Show the standings');
        await expect.poll(() => view().phase).toBe('leaderboard');
        await expect(tv.getByRole('heading', { name: 'Who’s sleighing it?', exact: true })).toBeVisible();
        await expect(phone.getByRole('heading', { name: 'Look at you go!', exact: true })).toBeVisible();
      });
      if (index < questionCount - 1) {
        // Mark before asking for the next question: preview and round-intro
        // snapshots are part of the secrecy window, too.
        tvMark = tvTraffic.mark(); phoneMark = phoneTraffic.mark();
        await next('Get the next question ready');
      }
    }
    expect([...observed].sort(), 'The browser party must complete every official question type').toEqual(['cart', 'higher_lower', 'showcase', 'single']);
    expect(completedTiebreaks.length, 'Every run must exercise sudden death').toBeGreaterThan(0);
    expect(forcedWinnerId, 'The deliberately tied first prize must have a unique winner').not.toBe('');
    await test.step('Run the finale through first place, awards, standings and game end', async () => {
      if ((await dominant.innerText()).includes('Start the finale with shared places')) {
        expect(view().lineup.tiebreakers.every(question => completedTiebreaks.includes(question.id)), 'Shared places are offered only after exhausting the tiebreak pool').toBe(true);
        await dominant.click();
        const dialog = host.getByRole('dialog', { name: 'Start the finale with shared places?', exact: true });
        for (const entry of view().leaderboard.filter(entry => entry.rank <= 3 && view().leaderboard.filter(other => other.rank === entry.rank).length > 1)) {
          await expect(dialog).toContainText(view().teams.find(team => team.id === entry.teamId)!.name);
        }
        await dialog.getByRole('button', { name: 'Start the finale with shared places', exact: true }).click();
      } else {
        expect(new Set(view().leaderboard.filter(entry => entry.rank <= 3).map(entry => entry.rank)).size, 'No prize-place tie may bypass sudden death').toBe(view().leaderboard.filter(entry => entry.rank <= 3).length);
        await next('Start the finale');
      }
      await expect.poll(() => view().final?.step).toBe('intro');
      const ownRank = view().leaderboard.find(entry => entry.teamId === ownTeamId)!.rank;
      expect([1, 2], 'The phone team must receive one of the deliberately tied prizes').toContain(ownRank);
      const prize = view().settings.prizes.find(prize => prize.place === ownRank)!;
      const phoneFinale = phone.getByRole('region', { name: 'Finale', exact: true });
      async function phonePlacing(revealed: boolean) {
        await expect.poll(() => phoneTraffic.latest<PlayerView>()?.final?.step).toBe(view().final!.step);
        await expect(phoneFinale).toBeVisible();
        if (revealed) {
          await expect(phoneFinale.getByText(`place ${ownRank}`, { exact: true })).toBeVisible();
          await expect(phoneFinale.getByText(prize.name, { exact: true })).toBeVisible();
        } else {
          await expect(phoneFinale.getByRole('heading', { name: 'Eyes on the TV', exact: true })).toBeVisible();
          await expect(phoneFinale).not.toContainText(/Your team finished|place \d|Your prize/);
          await expect(phone.getByText(prize.name, { exact: true })).toHaveCount(0);
        }
      }
      await phonePlacing(false);
      let ownPlaceRevealed = false;
      while (view().final?.step !== 'standings') {
        const current = view().final!.step;
        const ranks = current === 'intro' ? [3, 2, 1] : current === 'third' ? [2, 1] : current === 'second' ? [1] : [];
        const rank = ranks.find(rank => view().leaderboard.some(entry => entry.rank === rank));
        await next(rank ? `Celebrate ${rank === 3 ? '3rd' : rank === 2 ? '2nd' : '1st'} place` : current === 'awards' ? 'Show the final standings' : 'Show the party awards');
        if (rank) await expect(tv.getByRole('heading', { name: new RegExp(`${rank === 3 ? '3rd' : rank === 2 ? '2nd' : '1st'} place!`) })).toBeVisible();
        ownPlaceRevealed ||= rank === ownRank;
        await phonePlacing(ownPlaceRevealed);
        if (rank === 1) for (const entry of view().leaderboard.filter(entry => entry.rank === 1)) {
          const team = view().teams.find(team => team.id === entry.teamId)!;
          await expect(tv.getByRole('region', { name: `Place 1: ${team.name}`, exact: true })).toBeVisible();
        }
        if (rank === 1) {
          const winner = view().teams.find(team => team.id === forcedWinnerId)!;
          const loser = view().teams.find(team => team.id === (forcedWinnerId === ownTeamId ? forcedRivalId : ownTeamId))!;
          await expect(tv.getByRole('region', { name: `Place 1: ${winner.name}`, exact: true }), 'The sudden-death winner must occupy the higher TV podium').toBeVisible();
          await expect(tv.getByRole('region', { name: `Place 2: ${loser.name}`, exact: true })).toBeVisible();
        }
      }
      const end = host.getByRole('region', { name: 'Live show controls' }).getByRole('button', { name: 'End the game', exact: true });
      await end.click();
      await host.getByRole('dialog').getByRole('button', { name: 'End the game', exact: true }).click();
      await expect.poll(() => view().phase).toBe('ended');
      await expect(tv.getByRole('heading', { name: 'Merry Christmas, everyone!', exact: true })).toBeVisible();
    });
    await test.step('Download JSON and CSV results through the host console', async () => {
      await panel('Recovery');
      for (const format of ['JSON', 'CSV'] as const) {
        const waiting = host.waitForEvent('download');
        await host.getByRole('button', { name: `Export results as ${format}`, exact: true }).click();
        const download = await waiting;
        expect(download.suggestedFilename(), `Expected ${format} results filename`).toBe(`results-${code}.${format.toLowerCase()}`);
        const file = testInfo.outputPath(download.suggestedFilename());
        await download.saveAs(file);
        const contents = await readFile(file, 'utf8');
        expect(contents, `Console ${host.url()}: expected nonempty ${format} export`).not.toBe('');
        if (format === 'JSON') {
          const exported = JSON.parse(contents) as ExportJsonResponse;
          expect(exported.room.phase, 'Export must reflect completed game').toBe('ended');
          expect(exported.room.history.filter(question => !question.invalidated && question.question.type !== 'tiebreaker'), 'Export must contain every scored official question').toHaveLength(questionCount);
          expect(exported.room.history.filter(question => !question.invalidated && question.question.type === 'tiebreaker').map(question => question.question.id), 'Export must also retain every completed sudden-death question').toEqual(completedTiebreaks);
          expect(exported.room.players, 'Export keeps 22 simulated players and the real guest').toHaveLength(23);
          expect(exported.room.leaderboard, 'Downloaded final standings must match live console').toEqual(view().leaderboard);
          for (const team of exported.room.teams) expect(exported.scoreLedger.filter(event => event.teamId === team.id && !event.void).reduce((total, event) => total + event.points, 0), `Final score ledger for ${team.name}`).toBe(team.totalPoints);
        } else expect(contents, 'CSV must identify the real guest’s team').toContain(teamName);
      }
    });
  } catch (error) {
    const pages = await Promise.all([host, phone, tv].map(async page => `URL ${page.url()}\nACTUAL VISIBLE TEXT\n${await page.locator('body').innerText({ timeout: 2000 }).catch(() => '[page unavailable]')}`));
    await testInfo.attach('screen URLs and actual text at failure', { body: pages.join('\n\n'), contentType: 'text/plain' });
    await testInfo.attach('last host state', { body: JSON.stringify(hostTraffic.latest(), null, 2), contentType: 'application/json' });
    throw error;
  } finally {
    await phoneContext.setOffline(false);
    await phoneContext.close(); await desktop.close();
  }
});

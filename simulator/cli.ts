import { pathToFileURL } from 'node:url';
import { roomCodeSchema } from '../shared/src/index';
import { runDemo } from './demo';
import { PlayerFleet } from './players';
import { baseUrl } from './protocol';

export const HELP = `Christmas Price Party simulator

Join an existing room (the host advances the game):
  npm run simulate -- --url http://HOST:PORT --room CODE --players 22 --seed 1

Create and play a complete unattended game:
  npm run simulate -- --url http://HOST:PORT --host-password PASSWORD --players 22 --seed 1
  HOST_PASSWORD can supply the password with --demo instead.

Options:
  --url URL                 Server address (default http://localhost:3000)
  --room CODE               Existing room with registration open
  --players N               Bots to add, 1–80; demo 2–24 (default 22)
  --seed N                  Integer seed (default 1)
  --host-password PASSWORD  Create a room and drive the host console protocol
  --demo                    Create a room using HOST_PASSWORD
  --seconds N               Demo bidding timer, 1–3600 seconds (default 5)
  --help                    Show this help

Ctrl-C disconnects all bots. The host can remove their roster entries with Remove bots.
A seed reproduces decisions with the same roster, questions and host flow.
`;

export interface CliOptions { url: string; room?: string; players: number; seed: number; password?: string; seconds: number; help: boolean }
export function parseArgs(args: string[], environment: NodeJS.ProcessEnv = process.env): CliOptions {
  const values = new Map<string, string>();
  let demo = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === '--help' || arg === '-h') return { url: 'http://localhost:3000', players: 22, seed: 1, seconds: 5, help: true };
    if (arg === '--demo') { demo = true; continue; }
    if (!['--url', '--room', '--players', '--seed', '--host-password', '--seconds'].includes(arg)) throw new Error(`Unknown argument: ${arg}`);
    const value = args[++index];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    if (values.has(arg)) throw new Error(`Repeated argument: ${arg}`);
    values.set(arg, value);
  }
  const integer = (key: string, fallback: number, min: number, max: number) => {
    const raw = values.get(key);
    const value = raw === undefined ? fallback : Number(raw);
    if ((raw !== undefined && !raw.trim()) || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${key} must be an integer from ${min} to ${max}.`);
    return value;
  };
  const password = values.get('--host-password') ?? (demo ? environment.HOST_PASSWORD : undefined);
  const room = values.get('--room');
  if (demo && !password) throw new Error('--demo requires HOST_PASSWORD or --host-password.');
  if (room && password) throw new Error('Choose --room or unattended demo mode.');
  if (!room && !password) throw new Error('Supply --room or --host-password (or --demo with HOST_PASSWORD).');
  const players = integer('--players', 22, password ? 2 : 1, password ? 24 : 80);
  return {
    url: baseUrl(values.get('--url') ?? 'http://localhost:3000'), players,
    seed: integer('--seed', 1, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    seconds: integer('--seconds', 5, 1, 3600), help: false,
    ...(room ? { room: roomCodeSchema.parse(room) } : {}), ...(password ? { password } : {}),
  };
}

export async function main(args = process.argv.slice(2)): Promise<number> {
  let options: CliOptions;
  try { options = parseArgs(args); } catch (error) { console.error(error instanceof Error ? error.message : error); return 1; }
  if (options.help) { console.log(HELP); return 0; }
  const abort = new AbortController();
  const interrupt = () => abort.abort();
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  let fleet: PlayerFleet | undefined;
  try {
    if (options.password) {
      await runDemo({ url: options.url, password: options.password, players: options.players, seed: options.seed, seconds: options.seconds, signal: abort.signal, log: console.log });
    } else {
      let finish!: () => void;
      const completed = new Promise<void>(resolve => { finish = resolve; });
      let last = '';
      let ended = false;
      fleet = new PlayerFleet({
        onStatus: console.log,
        onEmpty: finish,
        onState: view => {
          const active = view.activeQuestion;
          const status = `${view.phase}${active ? ` / ${active.id} / ${active.stage} (attempt ${active.attempt})` : ''}`;
          if (status !== last) { console.log(status); last = status; }
          if (view.phase === 'ended' && !ended) {
            ended = true;
            console.log(view.leaderboard.map(entry => `${entry.rank}. ${view.teams.find(team => team.id === entry.teamId)?.name}: ${entry.totalPoints} points`).join('\n'));
            finish();
          }
        },
      });
      const close = () => { void fleet?.close(); finish(); };
      abort.signal.addEventListener('abort', close, { once: true });
      try {
        const added = await fleet.add({ baseUrl: options.url, roomCode: options.room!, count: options.players, seed: options.seed });
        if (!added.playerIds.length) throw new Error('No seats available for bots.');
        if (abort.signal.aborted) close();
        await completed;
      } finally { abort.signal.removeEventListener('abort', close); }
    }
    if (abort.signal.aborted) { console.log('Simulator interrupted; bots disconnected.'); return 130; }
    return 0;
  } catch (error) {
    if (abort.signal.aborted) { console.log('Simulator interrupted; bots disconnected.'); return 130; }
    console.error(`Simulator failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await fleet?.close();
    process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();

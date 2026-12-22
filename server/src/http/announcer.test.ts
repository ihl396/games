import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { readConfig } from '../config';
import { createAnnouncer } from './announcer';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

function setup() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn() });
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
  const voice = createAnnouncer('/venv/bin/python')!;
  return { child, voice, reply: (value: string) => stdout.write(JSON.stringify(Buffer.from(value).toString('base64')) + '\n') };
}

it('opts in only with an absolute executable path', () => {
  expect(readConfig({}).announcerPython).toBeUndefined();
  expect(readConfig({ ANNOUNCER_PYTHON: 'python' }).announcerPython).toBeUndefined();
  expect(readConfig({ ANNOUNCER_PYTHON: '/venv/bin/python' }).announcerPython).toBe('/venv/bin/python');
});

it('shares identical in-flight requests and reuses the worker and most recent clip', async () => {
  const { child, voice, reply } = setup();
  expect(spawn).toHaveBeenCalledExactlyOnceWith('/venv/bin/python', ['-u', 'scripts/announcer.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const line = 'The "Snow"\nTeam!';
  const first = voice.synthesize(line);
  expect(voice.synthesize(line)).toBe(first);
  expect(await voice.synthesize('Busy')).toBeNull();
  expect(child.stdin.read().toString()).toBe(JSON.stringify(line) + '\n');
  reply('clip');
  expect(await first).toEqual(Buffer.from('clip'));
  expect(await voice.synthesize(line)).toEqual(Buffer.from('clip'));
  expect(child.stdin.read()).toBeNull();
  const second = voice.synthesize('Next');
  reply('new');
  expect(await second).toEqual(Buffer.from('new'));
  expect(spawn).toHaveBeenCalledOnce();
  voice.close();
  expect(child.kill).toHaveBeenCalledOnce();
});

it('never mixes a late response into the next cue and resolves pending work on shutdown', async () => {
  vi.useFakeTimers();
  const { voice, child, reply } = setup();
  const first = voice.synthesize('first');
  vi.advanceTimersByTime(4_000);
  expect(await first).toBeNull();
  expect(await voice.synthesize('second')).toBeNull();
  reply('late');
  const next = voice.synthesize('second');
  reply('current');
  expect(await next).toEqual(Buffer.from('current'));
  const pending = voice.synthesize('last');
  voice.close();
  voice.close();
  expect(await pending).toBeNull();
  expect(child.kill).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('falls back quietly on worker errors, malformed audio or oversized text', async () => {
  const { voice, child } = setup();
  expect(await voice.synthesize('x'.repeat(301))).toBeNull();
  expect(child.stdin.read()).toBeNull();
  for (const response of ['null', 'bad-json', '"bad base64"']) {
    const pending = voice.synthesize('try me');
    child.stdout.write(response + '\n');
    expect(await pending).toBeNull();
  }
  const pending = voice.synthesize('try again');
  child.emit('error', new Error('unavailable'));
  expect(await pending).toBeNull();
  expect(await voice.synthesize('skip')).toBeNull();
});

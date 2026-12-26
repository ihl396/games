import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readConfig } from '../config';
import { createAnnouncer } from './announcer';

vi.mock('node:child_process', () => ({ spawn: vi.fn() }));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.mocked(spawn).mockReset(); });

const python = '/venv/bin/python';

function fakeWorker() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn() });
  vi.mocked(spawn).mockReturnValueOnce(child as unknown as ReturnType<typeof spawn>);
  return {
    child,
    sent: () => stdin.read()?.toString(),
    reply: (value: string) => stdout.write(JSON.stringify(Buffer.from(value).toString('base64')) + '\n'),
  };
}

it('opts in only with an absolute executable path', () => {
  expect(readConfig({}).announcerPython).toBeUndefined();
  expect(readConfig({ ANNOUNCER_PYTHON: 'python' }).announcerPython).toBeUndefined();
  expect(readConfig({ ANNOUNCER_PYTHON: python }).announcerPython).toBe(python);
});

it('serializes different lines, shares active and queued work, and remembers more than the last clip', async () => {
  const { child, sent, reply } = fakeWorker();
  const voice = createAnnouncer(python);
  expect(spawn).toHaveBeenCalledExactlyOnceWith(python, ['-u', 'scripts/announcer.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const line = 'The "Snow"\nTeam!';
  const first = voice.synthesize(line);
  const second = voice.synthesize('Next');
  expect(voice.synthesize(line)).toBe(first);
  expect(voice.synthesize('Next')).toBe(second);
  expect(sent()).toBe(JSON.stringify(line) + '\n');
  reply('clip');
  expect(await first).toEqual(Buffer.from('clip'));
  expect(sent()).toBe('"Next"\n');
  reply('new');
  expect(await second).toEqual(Buffer.from('new'));
  expect(await voice.synthesize(line)).toEqual(Buffer.from('clip'));
  expect(sent()).toBeUndefined();
  expect(spawn).toHaveBeenCalledOnce();
  voice.close();
  expect(child.kill).toHaveBeenCalledOnce();
});

it('bounds the queue, rejects invalid text, and releases every caller on shutdown', async () => {
  const { child, sent } = fakeWorker();
  const voice = createAnnouncer(python);
  for (const text of ['', '   ', 'x'.repeat(301)]) expect(await voice.synthesize(text)).toBeNull();
  const jobs = ['one', 'two', 'three', 'four'].map(voice.synthesize);
  expect(voice.synthesize('four')).toBe(jobs[3]);
  expect(await voice.synthesize('overflow')).toBeNull();
  expect(sent()).toBe('"one"\n');
  voice.close();
  voice.close();
  child.emit('exit');
  expect(await Promise.all(jobs)).toEqual([null, null, null, null]);
  expect(await voice.synthesize('after close')).toBeNull();
  expect(child.kill).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('evicts the least recently used clip when the cache fills', async () => {
  const { reply, sent } = fakeWorker();
  const voice = createAnnouncer(python);
  for (let i = 0; i <= 16; i++) {
    if (i === 16) expect(await voice.synthesize('0')).toEqual(Buffer.from('0'));
    const job = voice.synthesize(String(i));
    expect(sent()).toBe(JSON.stringify(String(i)) + '\n');
    reply(String(i));
    await job;
  }
  expect(await voice.synthesize('0')).toEqual(Buffer.from('0'));
  const evicted = voice.synthesize('1');
  expect(sent()).toBe('"1"\n');
  reply('fresh');
  expect(await evicted).toEqual(Buffer.from('fresh'));
  voice.close();
});

it('replaces a hung worker and ignores late events from it while serving another line', async () => {
  const old = fakeWorker(), fresh = fakeWorker();
  const voice = createAnnouncer(python);
  const first = voice.synthesize('first');
  vi.advanceTimersByTime(8_500);
  const next = voice.synthesize('second');
  expect(voice.synthesize('first')).toBe(first);
  vi.advanceTimersByTime(500);
  expect(await first).toBeNull();
  expect(old.child.kill).toHaveBeenCalledOnce();
  expect(spawn).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(250);
  expect(fresh.sent()).toBe('"second"\n');
  old.reply('late');
  old.child.emit('exit');
  old.child.stdin.emit('error', new Error('broken pipe'));
  old.child.stdout.emit('error', new Error('reader closed'));
  fresh.reply('current');
  expect(await next).toEqual(Buffer.from('current'));
  expect(fresh.child.kill).not.toHaveBeenCalled();
  voice.close();
});

it('rejects an expired reply even if the event loop has not run its timer', async () => {
  const old = fakeWorker(), fresh = fakeWorker();
  const voice = createAnnouncer(python);
  const first = voice.synthesize('late');
  vi.setSystemTime(Date.now() + 9_001);
  old.reply('expired');
  expect(await first).toBeNull();
  const next = voice.synthesize('late');
  vi.advanceTimersByTime(250);
  expect(fresh.sent()).toBe('"late"\n');
  fresh.reply('fresh');
  expect(await next).toEqual(Buffer.from('fresh'));
  voice.close();
});

it.each(['exit', 'error', 'stdin', 'output', 'null', 'bad-json', '"bad base64"'])('retries once after %s without losing the queued cue', async failure => {
  const old = fakeWorker(), fresh = fakeWorker();
  const voice = createAnnouncer(python);
  const first = voice.synthesize('first');
  const second = voice.synthesize('second');
  if (failure === 'exit') old.child.emit('exit');
  else if (failure === 'error') old.child.emit('error', new Error('worker unavailable'));
  else if (failure === 'stdin') old.child.stdin.emit('error', new Error('pipe closed'));
  else if (failure === 'output') old.child.stdout.emit('error', new Error('reader failed'));
  else old.child.stdout.write(failure + '\n');
  vi.advanceTimersByTime(249);
  expect(spawn).toHaveBeenCalledOnce();
  expect(voice.synthesize('first')).toBe(first);
  vi.advanceTimersByTime(1);
  expect(fresh.sent()).toBe('"first"\n');
  fresh.reply('retried');
  expect(await first).toEqual(Buffer.from('retried'));
  expect(fresh.sent()).toBe('"second"\n');
  fresh.reply('second');
  expect(await second).toEqual(Buffer.from('second'));
  voice.close();
});

it('backs off after repeated failures, drops only the failed line and resets after success', async () => {
  const first = fakeWorker(), retry = fakeWorker(), next = fakeWorker(), warm = fakeWorker();
  const voice = createAnnouncer(python);
  const failed = voice.synthesize('bad');
  const queued = voice.synthesize('good');
  first.child.stdout.write('null\n');
  vi.advanceTimersByTime(250);
  retry.child.stdout.write('null\n');
  expect(await failed).toBeNull();
  vi.advanceTimersByTime(499);
  expect(spawn).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(next.sent()).toBe('"good"\n');
  next.reply('good');
  expect(await queued).toEqual(Buffer.from('good'));
  next.child.emit('exit');
  vi.advanceTimersByTime(250);
  expect(spawn).toHaveBeenCalledTimes(4);
  expect(warm.sent()).toBeUndefined();
  voice.close();
});

it('keeps one deadline across queueing, backoff and a retry', async () => {
  const first = fakeWorker(), second = fakeWorker();
  const voice = createAnnouncer(python);
  const jobs = ['slow', 'waiting'].map(voice.synthesize);
  vi.advanceTimersByTime(8_500);
  first.child.emit('exit');
  vi.advanceTimersByTime(500);
  expect(await Promise.all(jobs)).toEqual([null, null]);
  expect(second.sent()).toBe('"slow"\n');
  voice.close();
  expect(vi.getTimerCount()).toBe(0);
});

it('does not spin on a bad installation and cancels a scheduled restart on close', async () => {
  vi.mocked(spawn).mockImplementation(() => { throw new Error('unable to spawn'); });
  const voice = createAnnouncer(python);
  vi.advanceTimersByTime(60_000);
  expect(spawn).toHaveBeenCalledTimes(2);
  const pending = voice.synthesize('later');
  expect(spawn).toHaveBeenCalledTimes(3);
  voice.close();
  expect(await pending).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
});

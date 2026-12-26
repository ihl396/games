import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createInterface, type Interface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

const MAX_PENDING = 4; // One active request and up to three waiting lines.
const DEADLINE_MS = 9_000;
const CACHE_SIZE = 16;
const RESTART_MS = 250;

interface Pending {
  line: string;
  result: Promise<Buffer | null>;
  resolve: (audio: Buffer | null) => void;
  timer: NodeJS.Timeout;
  deadline: number;
  attempts: number;
}

interface Worker {
  child: ChildProcessByStdio<Writable, Readable, null>;
  output: Interface;
}

function decode(raw: string): Buffer | null {
  try {
    const encoded: unknown = JSON.parse(raw);
    if (typeof encoded !== 'string' || !encoded || encoded.length >= 2_000_000) return null;
    const bytes = Buffer.from(encoded, 'base64');
    return bytes.length && bytes.toString('base64') === encoded ? bytes : null;
  } catch { return null; }
}

/** One local voice model per server. No shell commands, ports or remote speech service. */
export function createAnnouncer(python: string) {
  const pending = new Map<string, Pending>();
  const cache = new Map<string, Buffer>();
  let active: Pending | undefined;
  let worker: Worker | undefined;
  let restart: NodeJS.Timeout | undefined;
  let backoff = 0;
  let closed = false;

  function complete(job: Pending, audio: Buffer | null) {
    clearTimeout(job.timer);
    pending.delete(job.line);
    if (active === job) active = undefined;
    if (audio) {
      if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
      cache.set(job.line, audio);
    }
    job.resolve(audio);
  }

  function retire(signal: NodeJS.Signals) {
    const old = worker;
    worker = undefined;
    old?.output.close();
    old?.child.kill(signal);
  }

  function failed() {
    // The protocol has no request IDs. Never reuse a failed or timed-out worker.
    retire('SIGKILL');
    if (active && (active.attempts >= 2 || Date.now() >= active.deadline)) complete(active, null);
    active = undefined;
    backoff = Math.min(backoff ? backoff * 2 : RESTART_MS, 4_000);
    restart = setTimeout(() => {
      restart = undefined;
      // Try to keep the model warm once. A broken installation should not respawn forever.
      if (pending.size || backoff === RESTART_MS) pump();
    }, backoff);
    restart.unref();
  }

  function launch(): Worker {
    const child = spawn(python, ['-u', 'scripts/announcer.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const output = createInterface({ input: child.stdout });
    const source = { child, output };
    const fail = () => { if (worker === source) failed(); };
    child.on('error', fail);
    child.once('exit', fail);
    child.stdin.on('error', fail);
    // readline removes its own error handler on close. The pipe can still fail during teardown.
    child.stdout.on('error', fail);
    output.on('error', fail);
    output.once('close', fail);
    output.on('line', raw => {
      if (worker !== source || !active) return;
      const audio = decode(raw);
      if (!audio || Date.now() >= active.deadline) return failed();
      backoff = 0;
      complete(active, audio);
      // Drain this chunk before assigning another line to the untagged protocol.
      if (pending.size) queueMicrotask(pump);
    });
    return source;
  }

  function pump() {
    if (closed || active || restart) return;
    for (const job of pending.values()) {
      if (Date.now() < job.deadline) {
        active = job;
        job.attempts++;
        break;
      }
      complete(job, null);
    }
    try {
      worker ??= launch();
      if (active) worker.child.stdin.write(JSON.stringify(active.line) + '\n');
    } catch { failed(); }
  }

  function synthesize(line: string): Promise<Buffer | null> {
    if (closed || line.length > 300 || !line.trim()) return Promise.resolve(null);
    const hit = cache.get(line);
    if (hit) {
      cache.delete(line);
      cache.set(line, hit);
      return Promise.resolve(hit);
    }
    const existing = pending.get(line);
    if (existing) return existing.result;
    if (pending.size >= MAX_PENDING) return Promise.resolve(null);

    let resolve!: Pending['resolve'];
    const result = new Promise<Buffer | null>(done => { resolve = done; });
    // Waiting and retries count toward the same deadline as synthesis.
    const timer = setTimeout(() => {
      const running = active === job;
      complete(job, null);
      if (running) failed();
    }, DEADLINE_MS);
    const job = { line, result, resolve, timer, deadline: Date.now() + DEADLINE_MS, attempts: 0 };
    pending.set(line, job);
    pump();
    return result;
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(restart);
    retire('SIGTERM');
    for (const job of pending.values()) complete(job, null);
    cache.clear();
  }

  pump();
  return { synthesize, close };
}

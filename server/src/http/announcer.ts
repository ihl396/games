import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

interface Pending {
  line: string;
  result: Promise<Buffer | null>;
  resolve: (audio: Buffer | null) => void;
  timer: NodeJS.Timeout;
}

/** One local voice model per server. No shell commands, ports or remote speech service. */
export function createAnnouncer(python: string) {
  let child: ChildProcessByStdio<Writable, Readable, null>;
  try {
    child = spawn(python, ['-u', 'scripts/announcer.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
  } catch {
    return undefined;
  }
  const output = createInterface({ input: child.stdout });
  let pending: Pending | undefined;
  let last: { line: string; audio: Buffer } | undefined;
  let closed = false;

  function complete(audio: Buffer | null) {
    if (!pending) return;
    clearTimeout(pending.timer);
    if (audio) last = { line: pending.line, audio };
    pending.resolve(audio);
    pending = undefined;
  }

  function close() {
    if (closed) return;
    closed = true;
    complete(null);
    output.close();
    child.kill();
  }

  child.once('error', close);
  child.once('exit', close);
  child.stdin.on('error', close);
  output.on('error', close);
  output.on('close', close);
  output.on('line', raw => {
    if (!pending) return;
    try {
      const encoded: unknown = JSON.parse(raw);
      const bytes = typeof encoded === 'string' && encoded.length < 2_000_000 ? Buffer.from(encoded, 'base64') : null;
      complete(bytes?.length && bytes.toString('base64') === encoded ? bytes : null);
    } catch { complete(null); }
  });

  function synthesize(line: string): Promise<Buffer | null> {
    if (closed || !line || line.length > 300) return Promise.resolve(null);
    if (last?.line === line) return Promise.resolve(last.audio);
    if (pending) return pending.line === line ? pending.result : Promise.resolve(null);

    let resolve!: Pending['resolve'];
    const result = new Promise<Buffer | null>(done => { resolve = done; });
    // The protocol has no IDs. Keep the slot occupied after timeout so a late
    // response can never become the answer to a different request.
    pending = { line, result, resolve, timer: setTimeout(() => resolve(null), 4_000) };
    child.stdin.write(JSON.stringify(line) + '\n');
    return result;
  }

  return { synthesize, close };
}

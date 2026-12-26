import { expect, type Page } from '@playwright/test';
import type { HostView, PlayerView, DisplayView } from '../shared/src';

interface WireEntry { source: string; text: string; kind: 'http' | 'websocket'; mime: string }
type View = HostView | PlayerView | DisplayView;

/** Installed before navigation: includes HTML, lazy chunks, media responses,
 * polling responses, and both directions of every WebSocket. */
export class Traffic {
  readonly entries: WireEntry[] = [];
  readonly failures: string[] = [];
  private pending = new Set<Promise<void>>();
  private view: View | null = null;
  static async attach(page: Page, role: View['role']): Promise<Traffic> {
    // Chromium can report cached font responses after reload without retaining
    // bodies for Network.getResponseBody. A pass-through route disables the
    // browser HTTP cache, so every response inspected below has real bytes.
    // Continue the browser's request unchanged (including offline behaviour);
    // do not replace it with an API fetch or ignore unreadable responses.
    await page.route('**/*', route => route.continue());
    return new Traffic(page, role);
  }
  private constructor(readonly page: Page, readonly role: View['role']) {
    page.on('response', response => {
      const record = { source: `${response.status()} ${response.url()}`, kind: 'http' as const, mime: response.headers()['content-type'] ?? '', text: '' };
      this.entries.push(record);
      const work = response.body().then(body => { record.text = body.toString('utf8'); this.observe(record.text); }).catch((error: unknown) => {
        // Redirects and 204/304 responses have no entity; other read failures
        // would leave a hole in the secrecy proof and are reported explicitly.
        if (response.status() !== 204 && (response.status() < 300 || response.status() >= 400)) this.failures.push(`${record.source}: ${String(error)}`);
      }).finally(() => this.pending.delete(work));
      this.pending.add(work);
    });
    page.on('websocket', socket => {
      socket.on('framereceived', ({ payload }) => this.frame('received', socket.url(), payload));
      socket.on('framesent', ({ payload }) => this.frame('sent', socket.url(), payload));
    });
  }
  private frame(direction: string, url: string, payload: string | Buffer) {
    const text = typeof payload === 'string' ? payload : payload.toString('utf8');
    this.entries.push({ source: `WS ${direction} ${url}`, text, kind: 'websocket', mime: 'application/json' });
    if (direction === 'received') this.observe(text);
  }
  private observe(text: string) {
    for (const packet of text.split('\x1e')) {
      const start = packet.indexOf('["state",');
      if (start < 0) continue;
      try {
        const [, view] = JSON.parse(packet.slice(start)) as [string, View];
        if (view.role === this.role && (!this.view || view.version >= this.view.version)) this.view = view;
      } catch { /* Non-state frames and binary assets are still retained above. */ }
    }
  }
  latest<T extends View>(): T | null { return this.view as T | null; }
  mark() { return this.entries.length; }
  async flush() { while (this.pending.size) await Promise.all([...this.pending]); }
  async assertSecret(cents: number, from: number, question: string) {
    await this.flush();
    expect(this.failures, `${this.role} ${this.page.url()} ${question}: expected every response body to be captured; actual unreadable bodies`).toEqual([]);
    const dollar = `$${(cents / 100).toFixed(2)}`;
    const formatted = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
    const number = new RegExp(`(?<![\\w.])${cents}(?![\\w.])`);
    const priceField = new RegExp(`(?:priceCents|actualTotalCents|unitPriceCents|subtotalCents)["']?\\s*[:=]\\s*${cents}(?!\\d)`);
    const leaks = this.entries.slice(from).filter(entry => {
      // A bare integer in code can be a timeout or CSS constant. In executable
      // assets require a price binding/currency literal; in wire JSON inspect
      // every exact scalar except the state revision. It regularly reaches
      // 99 and 399, which are also prices in cents for inexpensive products.
      const code = /javascript|css|font|image/.test(entry.mime);
      const payload = entry.text.replace(/"version":\d+(?=,"serverNow":)/g, '"version":null');
      return (code ? priceField.test(entry.text) : number.test(payload)) || entry.text.includes(dollar) || entry.text.includes(formatted);
    });
    expect(leaks.map(entry => ({ source: entry.source, excerpt: entry.text.slice(Math.max(0, entry.text.search(number) - 100), entry.text.search(number) + 220) })),
      `${this.role} URL ${this.page.url()} / ${question}: expected secret ${cents} cents (${formatted}) absent before reveal; actual leaks`).toEqual([]);
  }
  async assertRevealed(cents: number, from: number, question: string) {
    await expect.poll(() => this.entries.slice(from).some(entry => new RegExp(`"actualTotalCents":${cents}(?!\\d)`).test(entry.text)),
      { message: `${this.role} URL ${this.page.url()} / ${question}: expected a received actualTotalCents=${cents} after reveal; actual traffic never contained it` }).toBe(true);
  }
}

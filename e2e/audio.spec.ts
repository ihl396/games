import { expect, test } from '@playwright/test';
import { Traffic } from './traffic';

test('the host can balance the live TV mix and mute tracks without losing their levels', async ({ page: host, context }) => {
  const tv = await context.newPage();
  const traffic = await Traffic.attach(host, 'host');
  const base = process.env.E2E_BASE_URL!;
  const button = (name: string) => host.getByRole('button', { name, exact: true });
  const slider = (name: string) => host.getByRole('slider', { name: `${name} volume`, exact: true });
  const toggle = (name: string) => host.getByRole('checkbox', { name, exact: true }).click();
  const panel = (name: string) => host.getByRole('navigation', { name: 'Host panels' }).getByRole('button', { name, exact: true }).click();

  // Chromium suspends gain processing when the last spoken clip ends. A silent input
  // keeps each lobby channel rendering so gain.value reflects later slider changes.
  type MeteredWindow = typeof window & { tvMixNodes: GainNode[] };
  await tv.addInitScript(() => {
    const channels: GainNode[] = [];
    Object.assign(window, { tvMixNodes: channels });
    const createGain = AudioContext.prototype.createGain;
    AudioContext.prototype.createGain = function () {
      const node = createGain.call(this);
      const silent = this.createConstantSource();
      silent.offset.value = 0;
      silent.connect(node);
      silent.start();
      channels.push(node);
      return node;
    };
  });
  async function expectMix(master: number, music: number, voice: number, effects: number) {
    const target = (level: number) => expect.closeTo(level * master, 3);
    await expect.poll(() => tv.evaluate(() => {
      const [effects, music, voice] = (window as MeteredWindow).tvMixNodes;
      return { effects: effects?.gain.value, music: music?.gain.value, voice: voice?.gain.value };
    })).toEqual({ effects: target(.18 * effects), music: target(.48 * music), voice: target(voice) });
  }
  async function saveAndCheck(...levels: Parameters<typeof expectMix>) {
    await button('Save settings').click();
    await expect(button('Save settings')).toBeDisabled();
    await expectMix(...levels);
  }

  await host.goto(`${base}/host`);
  await host.getByLabel('Host password').fill(process.env.E2E_HOST_PASSWORD!);
  await button('Sign in').click();
  await button('Create a room').click();
  await expect.poll(() => traffic.latest()?.roomCode).toBeTruthy();
  await tv.goto(`${base}/display/${traffic.latest()!.roomCode}`);
  await tv.getByRole('button', { name: 'Tap to enable sound' }).click();
  await panel('Settings');
  await expectMix(.8, 1, 1, 1);

  await slider('Music').fill('25');
  await saveAndCheck(.8, .25, 1, 1);
  await expect(slider('Master')).toHaveValue('80');
  await expect(slider('Voice')).toHaveValue('100');
  await slider('Voice').fill('65');
  await slider('Effects').fill('0');
  await saveAndCheck(.8, .25, .65, 0);

  await toggle('Mute TV sound');
  await saveAndCheck(0, 0, 0, 0);
  await panel('Run show');
  await panel('Settings');
  await expect(slider('Effects')).toHaveValue('0');
  await expect(slider('Music')).toHaveValue('25');
  await expect(slider('Voice')).toHaveValue('65');
  await toggle('Mute TV sound');
  await saveAndCheck(.8, .25, .65, 0);

  await slider('Master').fill('50');
  await slider('Effects').fill('40');
  await toggle('Sound effects');
  await toggle('Christmas music');
  await saveAndCheck(.5, 0, .65, 0);
  await toggle('Christmas music');
  await toggle('Spoken cues');
  await toggle('Sound effects');
  await saveAndCheck(.5, .25, 0, .4);
  await toggle('Spoken cues');
  await saveAndCheck(.5, .25, .65, .4);
});

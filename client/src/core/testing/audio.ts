import { vi } from 'vitest';

class FakeAudioParam {
  setValueAtTime = vi.fn<(value: number, time: number) => void>();
  linearRampToValueAtTime = vi.fn<(value: number, time: number) => void>();
  exponentialRampToValueAtTime = vi.fn<(value: number, time: number) => void>();
  setTargetAtTime = vi.fn<(value: number, time: number, timeConstant: number) => void>();
}

class FakeAudioNode {
  connect = vi.fn<(destination: FakeAudioNode) => void>();
  disconnect = vi.fn<() => void>();
}

class FakeGainNode extends FakeAudioNode {
  gain = new FakeAudioParam();
}

class FakeOscillatorNode extends FakeAudioNode {
  type: OscillatorType = 'sine';
  frequency = new FakeAudioParam();
  start = vi.fn<(when: number) => void>();
  stop = vi.fn<(when?: number) => void>();
  onended: (() => void) | null = null;
}

/** Records the output graph and automation timeline without an audio device. */
export class FakeAudioContext {
  state: AudioContextState = 'suspended';
  currentTime = 42;
  destination = new FakeAudioNode();
  gains: FakeGainNode[] = [];
  oscillators: FakeOscillatorNode[] = [];
  createGain = vi.fn(() => { const gain = new FakeGainNode(); this.gains.push(gain); return gain; });
  createOscillator = vi.fn(() => { const voice = new FakeOscillatorNode(); this.oscillators.push(voice); return voice; });
  resume = vi.fn(async () => { this.state = 'running'; });
  close = vi.fn(async () => { this.state = 'closed'; });
  createContext = vi.fn(() => this as unknown as AudioContext);
}

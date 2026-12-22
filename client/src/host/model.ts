import type { ReactNode } from 'react';
import type { Ack, AppError, HostCommandData } from '../../../shared/src/commands';
import type { HostNetworkResponse, RoomSummary } from '../../../shared/src/rest';
import type { HostView } from '../../../shared/src/views';
import type { ResolvedQuestion } from '../../../shared/src';
import type { ConnectionStatus, CountdownValue, HostCommandInput, RestClient } from '../core';

export type HostPanel = 'show' | 'roster' | 'settings' | 'questions' | 'recovery';
export type HostApi = Pick<RestClient, 'getBank' | 'replaceBank' | 'resetBank' | 'uploadImage' | 'exportJson' | 'exportCsv' | 'addBots' | 'removeBots'>;
export interface HostScreenProps {
  signedIn: boolean;
  view: HostView | null;
  status: ConnectionStatus;
  countdown: CountdownValue;
  send: (command: HostCommandInput) => Promise<Ack<HostCommandData>>;
  api: HostApi;
  rooms: RoomSummary[];
  network: HostNetworkResponse | null;
  selectedRoom: string | null;
  onLogin: (password: string) => Promise<void>;
  onSelectRoom: (code: string | null) => void;
  onCreateRoom: () => Promise<void>;
  onRefreshRooms: () => Promise<void>;
  reason?: AppError | null;
  storageWarning?: string | null;
  loading?: boolean;
  pendingCount?: number;
  initialPanel?: HostPanel;
  error?: string | null;
  initialError?: string;
  initialScoreDialog?: boolean;
  initialImportIssues?: { path: string; message: string }[];
}
export interface Confirmation { title: string; description: ReactNode; label: string; destructive?: boolean; action: () => Promise<unknown> }
export interface HostControls {
  view: HostView;
  disabled: boolean;
  api: HostApi;
  execute: (command: HostCommandInput) => Promise<HostCommandData | undefined>;
  attempt: (command: HostCommandInput) => void;
  task: <T>(work: () => Promise<T>, success?: string) => Promise<T>;
  confirm: (confirmation: Confirmation) => void;
}
export const phaseLabels = { lobby: 'Lobby', round_intro: 'Intro', question: 'Live', leaderboard: 'Standings', final: 'Finale', ended: 'Ended' } as const;
export const stageLabels = { preview: 'Up next', presenting: 'Meet the product', bidding: 'Bidding is open', closed: 'Bids are in', bids_revealed: 'Bids on screen', price_reveal: 'Price reveal', results: 'Points on screen' } as const;
export const questionLabels = { single: 'Mystery product', cart: 'Shopping cart', higher_lower: 'Higher or lower', showcase: 'Showcase', tiebreaker: 'Tiebreaker' } as const;
export function placeLabel(place: number) {
  const lastTwoDigits = place % 100;
  const lastDigit = place % 10;
  const suffix = lastTwoDigits >= 11 && lastTwoDigits <= 13 ? 'th' : lastDigit === 1 ? 'st' : lastDigit === 2 ? 'nd' : lastDigit === 3 ? 'rd' : 'th';
  return `${place}${suffix}`;
}
export const questionName = (question: ResolvedQuestion) => 'product' in question ? question.product.name : question.title;
export const questionItems = (question: ResolvedQuestion) => 'items' in question ? question.items : [{ product: question.product, quantity: 1 }];
export const legal = (controls: HostControls, type: HostCommandInput['type']) => controls.view.legalCommands.includes(type);
export function downloadFile(name: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'RATE_LIMITED') return `${error instanceof Error ? error.message : 'Too many attempts.'} Please wait before trying again.`;
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}
export function loginErrorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'RATE_LIMITED') return 'Too many sign-in attempts. Please wait before trying again, or restart the server for the fastest recovery. The sign-in limit is held in server memory.';
  return errorMessage(error);
}

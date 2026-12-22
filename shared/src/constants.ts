export const LIMITS = {
  playerName: 20, teamName: 24, roomCode: 6,
  minTeams: 2, maxTeams: 10, maxTeamCapacity: 8,
  minBidCents: 1, maxBidCents: 100_000_000,
  maxTimerSeconds: 3_600, maxBidGraceMs: 5_000,
} as const;
/** Reserved, case-sensitive deviceId prefix for public bot joins; cosmetic/removal marker only, never authorization. */
export const BOT_DEVICE_ID_PREFIX = 'bot:';
export const PALETTE = { evergreen: '#102E24', red: '#B8202E', gold: '#D4AF37', ivory: '#FFF6E5', charcoal: '#151515' } as const;
export const DEFAULT_TEAM_NAMES = [
  'The Sleighers', 'Resting Grinch Face', 'Jingle Bell Rockers', 'The Ho Ho Homies',
  'Naughty Listers', 'Claus Encounters', 'Fa La La Llamas', 'Mistle-Toes', 'Yule Be Sorry', 'Elf-Made Millionaires',
] as const;
export const TEAM_ICON_KEYS = ['santa', 'tree', 'snowman', 'reindeer', 'gift', 'bell', 'star', 'gingerbread', 'stocking', 'candle'] as const;
export const TEAM_COLOUR_KEYS = ['red', 'green', 'gold', 'blue', 'purple', 'pink', 'orange', 'teal', 'silver', 'lime'] as const;
export type TeamIconKey = typeof TEAM_ICON_KEYS[number];
export type TeamColourKey = typeof TEAM_COLOUR_KEYS[number];
export const TEAM_COLOURS: Record<TeamColourKey, string> = {
  red: '#E64B56', green: '#36B57A', gold: '#D4AF37', blue: '#6495ED', purple: '#B58AE6',
  pink: '#ED8FB5', orange: '#EF9A48', teal: '#40C6C1', silver: '#C4CFD9', lime: '#B4D957',
};
export const ROUNDS = [
  { id: 'round1', type: 'single', name: 'Come On Down!', count: 5, defaultTimerSeconds: 30 },
  { id: 'round2', type: 'cart', name: "Santa's Shopping Cart", count: 3, defaultTimerSeconds: 45 },
  { id: 'round3', type: 'higher_lower', name: 'Naughty or Pricey', count: 6, defaultTimerSeconds: 15 },
  { id: 'round4', type: 'showcase', name: 'Christmas Showcase Showdown', count: 1, defaultTimerSeconds: 90 },
] as const;
export type RoundId = typeof ROUNDS[number]['id'];
export const PHASES = ['lobby', 'round_intro', 'question', 'leaderboard', 'final', 'ended'] as const;
export type RoomPhase = typeof PHASES[number];
export const QUESTION_STAGES = ['preview', 'presenting', 'bidding', 'closed', 'bids_revealed', 'price_reveal', 'results'] as const;
export type QuestionStage = typeof QUESTION_STAGES[number];
export const FINAL_STEPS = ['intro', 'third', 'second', 'first', 'awards', 'standings'] as const;
export type FinalStep = typeof FINAL_STEPS[number];
export const SOUND_CUES = ['intro', 'player_joined', 'countdown_tick', 'final_five', 'bid_locked', 'correct', 'overbid', 'price_reveal', 'exact_price_jackpot', 'leaderboard', 'winner'] as const;
export type SoundCue = typeof SOUND_CUES[number];

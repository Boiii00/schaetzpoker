export type HostMode = 'play' | 'moderate' | 'display';
export type DrinkMode = 'off' | 'easy' | 'medium' | 'hard';
export type Role = 'player' | 'spectator';
export type Phase =
  | 'lobby' | 'estimating'
  | 'betting1' | 'hint1' | 'betting2' | 'hint2' | 'betting3' | 'reveal' | 'betting4'
  | 'showdown' | 'roundEnd' | 'gameOver';
export type PlayerStatus = 'active' | 'folded' | 'allin' | 'waiting' | 'out';
export type ActionType = 'fold' | 'check' | 'call' | 'raise' | 'allin';

export interface Question { id: string; question: string; hint1: string; hint2: string; answer: number; category: string; }

export interface Player {
  id: string; name: string; avatar: string; color: number; bot?: boolean;
  chips: number; status: PlayerStatus; seat: number;
  estimate?: number; diff?: number;
  betRound: number; betStreet: number; acted: boolean;
  isDealer: boolean; isSB: boolean; isBB: boolean;
}
export interface SidePot { amount: number; eligible: string[]; winners: string[]; contributors: string[]; }
export interface WinRecord { playerId: string; amount: number; }
export interface LastAction { playerId: string; action: ActionType | 'estimate' | 'blinds'; amount: number; }

export interface GameState {
  phase: Phase; round: number; players: Player[];
  pot: number; currentBet: number; minRaise: number;
  blindSB: number; blindBB: number;
  dealerIndex: number; activeIndex: number;
  question: Question | null;
  hint1Revealed: boolean; hint2Revealed: boolean; answerRevealed: boolean; estimatesRevealed: boolean;
  endsAt: number | null; durationSec: number; paused: boolean;
  lastAction: LastAction | null;
  winners: WinRecord[]; sidePots: SidePot[];
  usedQuestionIds: string[];
  chipsAtRoundStart: Record<string, number>;
  hostId: string; hostMode: HostMode; drinkMode: DrinkMode;
  gameWinnerId: string | null; note: string | null;
}

export type ClientMsg =
  | { type: 'join'; player: { id: string; name: string; avatar: string; color: number }; role: Role }
  | { type: 'estimate'; value: number }
  | { type: 'action'; action: ActionType; raiseTo: number }
  | { type: 'host'; cmd: string; payload?: Record<string, unknown> }
  | { type: 'ping' };

export type ServerMsg =
  | { type: 'welcome'; state: GameState; youId: string; role: Role; hostMode: HostMode }
  | { type: 'sync'; state: GameState }
  | { type: 'error'; message: string }
  | { type: 'kicked' };

import type { GameState, HostMode, Phase, Player, Question, ActionType, DrinkMode } from '../types';
import { blindsForRound, assignDealer, firstToAct, distributeShowdown, stillInRound, isInGame } from './poker';

export function makePlayer(id: string, name: string, avatar: string, color: number, bot = false): Player {
  return { id, name, avatar, color, bot, chips: 10000, status: 'waiting', seat: 0, betRound: 0, betStreet: 0, acted: false, isDealer: false, isSB: false, isBB: false };
}

export function createGame(hostId: string, hostMode: HostMode, drinkMode: DrinkMode = 'off'): GameState {
  return {
    phase: 'lobby', round: 0, players: [], pot: 0, currentBet: 0, minRaise: 20,
    blindSB: 10, blindBB: 20, dealerIndex: -1, activeIndex: -1,
    question: null, hint1Revealed: false, hint2Revealed: false, answerRevealed: false, estimatesRevealed: false,
    endsAt: null, durationSec: 0, paused: false, lastAction: null,
    winners: [], sidePots: [], usedQuestionIds: [], chipsAtRoundStart: {}, hostId, hostMode, drinkMode,
    gameWinnerId: null, note: null,
  };
}

function refreshSeats(s: GameState) { s.players.forEach((p, i) => (p.seat = i)); }
function syncPot(s: GameState) { s.pot = s.players.reduce((a, p) => a + p.betRound, 0); }

export function pickQuestion(s: GameState, pool: Question[]): Question | null {
  let avail = pool.filter(q => !s.usedQuestionIds.includes(q.id));
  if (!avail.length) { s.usedQuestionIds = []; avail = pool; }
  if (!avail.length) return null;
  const q = avail[Math.floor(Math.random() * avail.length)];
  s.usedQuestionIds.push(q.id);
  return q;
}

/** Runde starten: Frage ziehen, Schätzphase (Blinds werden erst danach gepostet). */
export function startRound(s: GameState, pool: Question[]): boolean {
  const alive = s.players.filter(isInGame);
  if (alive.length < 2) { s.note = 'Mindestens 2 Spieler mit Chips nötig.'; return false; }
  const question = pickQuestion(s, pool);
  if (!question) { s.note = 'Kein Fragenpaket geladen.'; return false; } // erst ziehen, dann Zustand ändern
  s.question = question;
  s.round += 1;
  const { sb, bb } = blindsForRound(s.round);
  s.blindSB = sb; s.blindBB = bb; s.minRaise = bb;
  s.chipsAtRoundStart = Object.fromEntries(s.players.map(p => [p.id, p.chips]));
  s.hint1Revealed = s.hint2Revealed = s.answerRevealed = s.estimatesRevealed = false;
  s.winners = []; s.sidePots = []; s.lastAction = null; s.note = null; s.gameWinnerId = null;
  s.pot = 0; s.currentBet = 0;
  for (const p of s.players) {
    p.betRound = 0; p.betStreet = 0; p.acted = false; p.estimate = undefined; p.diff = undefined;
    p.isDealer = p.isSB = p.isBB = false;
    p.status = isInGame(p) ? 'active' : p.status === 'out' ? 'out' : 'waiting';
    if (p.chips <= 0) p.status = 'out';
  }
  const a = assignDealer(s.players, s.dealerIndex);
  s.dealerIndex = a.dealer;
  s.players[a.dealer].isDealer = true; s.players[a.sb].isSB = true; s.players[a.bb].isBB = true;
  s.phase = 'estimating';
  return true;
}

export function allEstimatesIn(s: GameState): boolean {
  const inRound = s.players.filter(p => p.status === 'active');
  return inRound.length > 0 && inRound.every(p => p.estimate !== undefined);
}

/** Schätzphase beenden: Ohne Schätzung ist man raus. Dann Blinds posten, Setzrunde 1. */
export function finishEstimating(s: GameState): void {
  for (const p of s.players) if (p.status === 'active' && p.estimate === undefined) p.status = 'folded';
  const remaining = s.players.filter(p => p.status === 'active');
  if (remaining.length < 2) {
    s.phase = 'roundEnd'; s.note = remaining.length === 1 ? `${remaining[0].name} war der Einzige mit Schätzung – Runde vorbei.` : 'Niemand hat geschätzt – Runde vorbei.';
    s.winners = [];
    return;
  }
  // SB/BB, die nicht geschätzt haben, sind raus – Positionen rücken auf die nächsten Aktiven nach
  const nextActiveFrom = (from: number) => {
    const n = s.players.length;
    for (let i = 0; i < n; i++) { const idx = (from + i) % n; if (s.players[idx].status === 'active') return idx; }
    return -1;
  };
  let sbIdx = s.players.findIndex(p => p.isSB);
  if (sbIdx < 0 || s.players[sbIdx].status !== 'active') {
    s.players.forEach(p => (p.isSB = false));
    sbIdx = nextActiveFrom(Math.max(0, sbIdx));
    if (sbIdx >= 0) s.players[sbIdx].isSB = true;
  }
  let bbIdx = s.players.findIndex(p => p.isBB);
  if (bbIdx < 0 || s.players[bbIdx].status !== 'active' || bbIdx === sbIdx) {
    s.players.forEach(p => (p.isBB = false));
    bbIdx = nextActiveFrom(sbIdx + 1);
    if (bbIdx >= 0) s.players[bbIdx].isBB = true;
  }
  const sbP = s.players[sbIdx];
  const bbP = s.players[bbIdx];
  const post = (p: Player, blind: number) => {
    const pay = Math.min(p.chips, blind);
    p.chips -= pay; p.betRound += pay; p.betStreet += pay;
    if (p.chips === 0) p.status = 'allin';
  };
  post(sbP, s.blindSB); post(bbP, s.blindBB);
  s.currentBet = Math.max(...s.players.map(p => p.betStreet));
  s.minRaise = s.blindBB;
  s.lastAction = { playerId: bbP.id, action: 'blinds', amount: s.blindBB };
  syncPot(s);
  s.players.forEach(p => (p.acted = false));
  s.activeIndex = firstToAct(s.players, s.dealerIndex, indexOfFlag(s, 'isSB'), indexOfFlag(s, 'isBB'), true);
  s.phase = 'betting1';
}

function indexOfFlag(s: GameState, f: 'isSB' | 'isBB') { return s.players.findIndex(p => p[f]); }

function resetStreet(s: GameState, phase: GameState['phase']) {
  s.players.forEach(p => { p.betStreet = 0; p.acted = p.status === 'allin'; });
  s.currentBet = 0; s.minRaise = s.blindBB;
  s.activeIndex = firstToAct(s.players, s.dealerIndex, indexOfFlag(s, 'isSB'), indexOfFlag(s, 'isBB'), false);
  s.phase = phase;
}

export function revealHint1(s: GameState) { if (s.phase !== 'hint1') return; s.hint1Revealed = true; resetStreet(s, 'betting2'); }
export function revealHint2(s: GameState) { if (s.phase !== 'hint2') return; s.hint2Revealed = true; resetStreet(s, 'betting3'); }
export function revealAnswer(s: GameState) {
  if (s.phase !== 'reveal' || !s.question) return;
  s.answerRevealed = true;
  for (const p of s.players) if (p.estimate !== undefined) p.diff = Math.abs(p.estimate - s.question.answer);
  // Keine Setzrunde 4 mehr: Nach der Lösung steht das Ergebnis fest -> direkt Showdown
  startShowdown(s);
}

function streetComplete(s: GameState): boolean {
  const actors = s.players.filter(p => p.status === 'active');
  if (!actors.length) return true;
  return actors.every(p => p.acted && p.betStreet >= s.currentBet);
}

function nextToAct(s: GameState): number {
  const n = s.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (s.activeIndex + i) % n;
    const p = s.players[idx];
    if (p.status === 'active' && (!p.acted || p.betStreet < s.currentBet)) return idx;
  }
  return -1;
}

function awardToLast(s: GameState) {
  const last = s.players.find(p => stillInRound(p));
  if (!last) return;
  syncPot(s);
  if (s.pot > 0) { last.chips += s.pot; s.winners = [{ playerId: last.id, amount: s.pot }]; }
  s.pot = 0;
  finishRoundCommon(s);
  s.note = `${last.name} gewinnt die Runde (alle anderen gefaltet).`;
}

function finishRoundCommon(s: GameState) {
  for (const p of s.players) {
    if (p.chips <= 0) p.status = 'out';
  }
  const alive = s.players.filter(isInGame);
  if (alive.length === 1) s.gameWinnerId = alive[0].id;
  else if (alive.length === 0) s.gameWinnerId = null;
}

function advanceAfterStreet(s: GameState) {
  switch (s.phase) {
    case 'betting1': s.phase = 'hint1'; s.activeIndex = -1; break;
    case 'betting2': s.phase = 'hint2'; s.activeIndex = -1; break;
    case 'betting3': s.phase = 'reveal'; s.activeIndex = -1; break;
    case 'betting4': startShowdown(s); break;
  }
}

/** Niemand kann mehr setzen (alle noch im Spiel sind All-in) – Runde muss automatisch durchlaufen. */
export function noOneCanAct(s: GameState): boolean {
  const alive = s.players.filter(stillInRound);
  return alive.length >= 2 && !alive.some(p => p.status === 'active');
}

/**
 * Einen automatischen Schritt im All-in-Runout ausführen:
 * Setzrunde -> Hinweis aufdecken -> nächste Setzrunde -> … -> Lösung -> Showdown.
 * Gibt true zurück, wenn ein Schritt ausgeführt wurde.
 */
export function autoProgressStep(s: GameState): boolean {
  if (!noOneCanAct(s)) return false;
  if (s.phase === 'betting1' || s.phase === 'betting2' || s.phase === 'betting3' || s.phase === 'betting4') {
    advanceAfterStreet(s); return true;
  }
  if (s.phase === 'hint1') { revealHint1(s); return true; }
  if (s.phase === 'hint2') { revealHint2(s); return true; }
  if (s.phase === 'reveal') { revealAnswer(s); return true; }
  return false;
}

function startShowdown(s: GameState) {
  if (!s.question) return;
  s.estimatesRevealed = true;
  const { payouts, pots } = distributeShowdown(s.players, s.question.answer);
  s.sidePots = pots; s.winners = payouts;
  for (const w of payouts) {
    const p = s.players.find(x => x.id === w.playerId);
    if (p) p.chips += w.amount;
  }
  s.pot = 0; s.currentBet = 0; s.activeIndex = -1;
  s.phase = 'showdown';
  finishRoundCommon(s);
}

/** Aktion ausführen. amount = bei raise die Zielsumme dieser Setzrunde (Gesamt). */
export function applyAction(s: GameState, playerId: string, action: ActionType, amount = 0): { ok: boolean; error?: string } {
  const idx = s.players.findIndex(p => p.id === playerId);
  if (idx < 0 || idx !== s.activeIndex) return { ok: false, error: 'Nicht am Zug.' };
  const p = s.players[idx];
  if (p.status !== 'active') return { ok: false, error: 'Spieler ist nicht aktiv.' };
  const toCall = s.currentBet - p.betStreet;
  s.note = null; // alte Fehler-Hinweise verschwinden bei der nächsten gültigen Aktion
  let paid = 0;
  const pay = (n: number) => { paid = Math.min(Math.max(0, n), p.chips); p.chips -= paid; p.betStreet += paid; p.betRound += paid; };
  if (action === 'fold') {
    p.status = 'folded';
  } else if (action === 'check') {
    if (toCall > 0) return { ok: false, error: 'Check nicht möglich – Einsatz offen.' };
  } else if (action === 'call') {
    pay(toCall);
  } else if (action === 'raise') {
    const target = Math.round(amount);
    if (target < s.currentBet + s.minRaise) return { ok: false, error: `Mindesterhöhung auf ${s.currentBet + s.minRaise}.` };
    if (p.betStreet + p.chips < target) return { ok: false, error: 'Nicht genug Chips für diese Erhöhung.' };
    const inc = target - s.currentBet;
    const prevMin = s.minRaise;
    pay(target - p.betStreet);
    if (p.betStreet > s.currentBet) {
      s.currentBet = p.betStreet;
      if (inc >= prevMin) s.minRaise = inc;
      for (const o of s.players) if (o.id !== p.id && o.status === 'active') o.acted = false;
    }
  } else if (action === 'allin') {
    const before = s.currentBet;
    pay(p.chips);
    if (p.betStreet > before) {
      const inc = p.betStreet - before;
      s.currentBet = p.betStreet;
      if (inc >= s.minRaise) s.minRaise = inc;
      for (const o of s.players) if (o.id !== p.id && o.status === 'active') o.acted = false;
    }
  }
  if (p.chips === 0 && p.status === 'active') p.status = 'allin';
  p.acted = true;
  s.lastAction = { playerId, action, amount: paid };
  syncPot(s);
  const remaining = s.players.filter(stillInRound);
  if (remaining.length <= 1) { awardToLast(s); s.phase = 'roundEnd'; return { ok: true }; }
  if (streetComplete(s)) { advanceAfterStreet(s); return { ok: true }; }
  s.activeIndex = nextToAct(s);
  if (s.activeIndex < 0) advanceAfterStreet(s);
  return { ok: true };
}

/**
 * Spieler mitten im Spiel entfernen (Host-Kick).
 * Der Spieler wird als 'out' markiert (Objekt bleibt bis Rundenende für die
 * Pot-/Side-Pot-Berechnung im Spiel, kann aber nichts mehr gewinnen und wird
 * nicht mehr gerendert). War er am Zug, wird er wie ein Fold behandelt
 * (Zug weiterrücken, Straße/Runde ggf. beenden). Bleibt nur noch ein Spieler
 * im Spiel, gewinnt er den Pot. In der Schätzphase gilt: Wenn alle übrigen
 * geschätzt haben, wird die Schätzphase beendet.
 */
export function removePlayer(s: GameState, playerId: string): boolean {
  const idx = s.players.findIndex(p => p.id === playerId);
  if (idx < 0) return false;
  const inBetting = (ph: Phase) => ph.startsWith('betting');
  const p = s.players[idx];
  if (inBetting(s.phase) && s.activeIndex === idx && p.status === 'active') {
    applyAction(s, playerId, 'fold');
  }
  p.status = 'out';
  p.estimate = undefined;
  p.diff = undefined;
  if (inBetting(s.phase)) {
    const remaining = s.players.filter(stillInRound);
    if (remaining.length <= 1) { awardToLast(s); s.phase = 'roundEnd'; }
  } else if (s.phase === 'estimating' && allEstimatesIn(s)) {
    finishEstimating(s);
  }
  return true;
}

export function autoAction(s: GameState): boolean {
  const p = s.players[s.activeIndex];
  if (!p || p.status !== 'active') return false;
  const toCall = s.currentBet - p.betStreet;
  const r = applyAction(s, p.id, toCall > 0 ? 'fold' : 'check', 0);
  return r.ok;
}

export function submitEstimate(s: GameState, playerId: string, value: number): boolean {
  if (s.phase !== 'estimating') return false;
  const p = s.players.find(x => x.id === playerId);
  if (!p || p.status !== 'active' || !Number.isFinite(value)) return false; // Korrektur solange Phase läuft erlaubt
  p.estimate = value;
  s.lastAction = { playerId, action: 'estimate', amount: 0 };
  return true;
}

/** Runde abbrechen: Einsätze zurückerstatten, zurück in die Lobby. */
export function abortRound(s: GameState) {
  for (const p of s.players) { p.chips += p.betRound; p.betRound = 0; p.betStreet = 0; if (p.status !== 'out') p.status = 'waiting'; }
  s.pot = 0; s.currentBet = 0; s.question = null; s.winners = []; s.sidePots = []; s.phase = 'lobby'; s.activeIndex = -1; s.note = 'Runde abgebrochen.';
}

/** Darf diese Person JETZT eine Schätzung abgeben? (aktiver Spieler in der Schätzphase, noch keine abgegeben) */
export function canUserEstimate(s: GameState, playerId: string, role: 'player' | 'spectator'): boolean {
  if (role === 'spectator' || s.phase !== 'estimating') return false;
  const p = s.players.find(x => x.id === playerId);
  return !!p && p.status === 'active' && p.estimate === undefined;
}

/** Sanitize: Geheimnisse nie vorzeitig an andere Geräte senden. */
export function sanitizeFor(s: GameState, viewerId: string, role: 'player' | 'spectator'): GameState {
  const c = structuredClone(s) as GameState;
  const viewerIsModerator = viewerId === s.hostId && s.hostMode === 'moderate' && role === 'player';
  const revealAllEstimates = viewerIsModerator || s.estimatesRevealed || s.phase === 'showdown' || s.phase === 'roundEnd' || s.phase === 'gameOver';
  for (const p of c.players) {
    const own = p.id === viewerId;
    if (!revealAllEstimates && !own) p.estimate = undefined;
    if (!s.answerRevealed) p.diff = undefined;
    if (!revealAllEstimates && !own) p.diff = undefined; // beim Showdown sind alle Δ sichtbar (Scoreboard), in betting4 nur eigene
  }
  if (c.question) {
    if (!s.hint1Revealed && !viewerIsModerator) c.question.hint1 = '';
    if (!s.hint2Revealed && !viewerIsModerator) c.question.hint2 = '';
    if (!s.answerRevealed && !viewerIsModerator) (c.question as Question).answer = undefined as unknown as number;
  }
  return c;
}

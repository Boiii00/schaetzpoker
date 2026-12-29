import type { Player, SidePot, WinRecord } from '../types';

/** Blinds: Runden 1–5: 10/20. Ab Runde 6 jede Runde verdoppeln: 20/40, 40/80, ... */
export function blindsForRound(round: number): { sb: number; bb: number } {
  if (round <= 5) return { sb: 10, bb: 20 };
  const f = 2 ** (round - 5);
  return { sb: 10 * f, bb: 20 * f };
}

export const isInGame = (p: Player) => p.chips > 0 && p.status !== 'out';
export const stillInRound = (p: Player) => p.status === 'active' || p.status === 'allin';

/** Nächster Index (zyklisch) ab `from` (exkl.), der noch Chips hat. from=-1 => erster. */
export function nextWithChips(players: Player[], from: number): number {
  const n = players.length;
  for (let i = 1; i <= n; i++) {
    const idx = ((from + i) % n + n) % n;
    if (isInGame(players[idx])) return idx;
  }
  return -1;
}

/** Dealer/SB/BB für eine Runde bestimmen. Heads-up: Dealer = SB. */
export function assignDealer(players: Player[], prevDealerIndex: number): { dealer: number; sb: number; bb: number } {
  const dealer = prevDealerIndex < 0 ? nextWithChips(players, -1) : nextWithChips(players, prevDealerIndex);
  const active = players.filter(isInGame);
  if (active.length === 2) {
    const other = nextWithChips(players, dealer);
    return { dealer, sb: dealer, bb: other };
  }
  const sb = nextWithChips(players, dealer);
  const bb = nextWithChips(players, sb);
  return { dealer, sb, bb };
}

/** Erster Spieler einer Setzrunde. Preflop: UTG (HU: Dealer/SB). Nachher: erster Aktiver ab SB. */
export function firstToAct(players: Player[], dealer: number, sb: number, bb: number, preflop: boolean): number {
  const n = players.length;
  const headsUp = sb === dealer; // assignDealer setzt SB=Dealer nur im Heads-up
  let start: number;
  if (preflop) start = headsUp ? dealer : (bb + 1) % n;
  else start = headsUp ? bb : sb; // Heads-up nach dem Flop: BB (Nicht-Dealer) beginnt
  for (let i = 0; i < n; i++) {
    const idx = (start + i) % n;
    if (players[idx].status === 'active') return idx;
  }
  return -1;
}

/**
 * Side Pots aus den Einsätzen dieser Runde (betRound).
 * Gefaltete Beiträge fließen in die Pots, Gefaltete können aber nichts gewinnen.
 */
export function computeSidePots(players: Player[]): SidePot[] {
  const contribs = players.filter(p => p.betRound > 0);
  if (!contribs.length) return [];
  const levels = [...new Set(contribs.map(p => p.betRound))].sort((a, b) => a - b);
  const pots: SidePot[] = [];
  let prev = 0;
  for (const level of levels) {
    const diff = level - prev;
    if (diff > 0) {
      const inSlice = contribs.filter(p => p.betRound >= level);
      pots.push({
        amount: diff * inSlice.length,
        eligible: inSlice.filter(p => stillInRound(p)).map(p => p.id),
        winners: [],
        contributors: inSlice.map(p => p.id),
      });
    }
    prev = level;
  }
  return pots.filter(p => p.amount > 0);
}

/**
 * Showdown-Verteilung: pro (Side-)Pot gewinnt die kleinste Differenz
 * |Schätzung − Lösung| unter den Berechtigten. Gleichstand teilt (Rest an Sitzreihenfolge).
 * Spieler ohne Schätzung sind schon gefaltet und nie berechtigt.
 */
export function distributeShowdown(players: Player[], answer: number): { payouts: WinRecord[]; pots: SidePot[] } {
  const pots = computeSidePots(players);
  const byId = new Map(players.map(p => [p.id, p]));
  const agg = new Map<string, number>();
  for (const pot of pots) {
    const eligible = pot.eligible
      .map(id => byId.get(id)!)
      .filter(p => p && p.estimate !== undefined);
    const pool = eligible.length ? eligible : pot.eligible.map(id => byId.get(id)!).filter(Boolean);
    if (!pool.length) {
      // Niemand mehr berechtigt (alle in diesem Schnitt gefaltet): Einsatzanteil zurückerstatten statt Chips verschwinden zu lassen
      const per = pot.contributors.length ? pot.amount / pot.contributors.length : 0;
      for (const id of pot.contributors) agg.set(id, (agg.get(id) ?? 0) + per);
      continue;
    }
    const best = Math.min(...pool.map(p => Math.abs((p.estimate ?? answer) - answer)));
    const winners = pool.filter(p => Math.abs((p.estimate ?? answer) - answer) === best)
      .sort((a, b) => a.seat - b.seat);
    const share = Math.floor(pot.amount / winners.length);
    let rem = pot.amount % winners.length;
    pot.winners = winners.map(w => w.id);
    for (const w of winners) {
      const amt = share + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
      agg.set(w.id, (agg.get(w.id) ?? 0) + amt);
    }
  }
  return { payouts: [...agg.entries()].map(([playerId, amount]) => ({ playerId, amount })).filter(x => x.amount > 0), pots };
}

export const fmt = (n: number) => Math.round(n).toLocaleString('de-DE');

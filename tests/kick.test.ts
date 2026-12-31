import { describe, it, expect } from 'vitest';
import { createGame, makePlayer, applyAction, removePlayer } from '../src/core/game';
import { computeSidePots } from '../src/core/poker';
import type { GameState } from '../src/types';

function setupBetting(): GameState {
  const s = createGame('host', 'play');
  const a = makePlayer('host', 'Host', '🦊', 0);
  const b = makePlayer('b', 'Berti', '🐼', 1);
  const c = makePlayer('c', 'Clara', '🐸', 2);
  s.players = [a, b, c];
  s.players.forEach((p, i) => (p.seat = i));
  for (const p of s.players) { p.chips = 9000; p.status = 'active'; }
  a.betRound = 100; b.betRound = 100; c.betRound = 50;
  a.betStreet = 100; b.betStreet = 100; c.betStreet = 50;
  a.acted = true; b.acted = true; c.acted = false;
  s.phase = 'betting2'; s.currentBet = 100; s.minRaise = 20; s.pot = 250;
  s.dealerIndex = 0; s.activeIndex = 2;
  return s;
}

describe('Host-Kick (removePlayer)', () => {
  it('Aktiven Spieler kicken: Zug läuft weiter, Straße endet danach normal', () => {
    const s = setupBetting();
    expect(removePlayer(s, 'c')).toBe(true);
    const c = s.players.find(p => p.id === 'c')!;
    expect(c.status).toBe('out');
    // c war am Zug und hatte noch nicht gehandelt -> a/b sind fertig mit der Straße
    expect(s.phase).toBe('hint2');
    expect(s.activeIndex).toBe(-1);
  });

  it('Nicht-aktiven Spieler kicken: Einsatz bleibt im Pot', () => {
    const s = setupBetting();
    expect(removePlayer(s, 'b')).toBe(true);
    expect(s.players.find(p => p.id === 'b')!.status).toBe('out');
    expect(s.phase).toBe('betting2'); // c ist noch am Zug
    expect(s.activeIndex).toBe(2);
    // Clara callt die offenen 50 -> Pot muss Bertis 100 weiter enthalten
    const r = applyAction(s, 'c', 'call');
    expect(r.ok).toBe(true);
    expect(s.pot).toBe(300);
    expect(s.phase).toBe('hint2');
  });

  it('Kick lässt nur einen Spieler übrig: Runde endet, Pot geht an den Letzten', () => {
    const s = setupBetting();
    s.players = s.players.slice(0, 2);
    s.players.forEach((p, i) => (p.seat = i));
    s.activeIndex = 0;
    const hostChipsBefore = s.players[0].chips;
    expect(removePlayer(s, 'b')).toBe(true);
    expect(s.phase).toBe('roundEnd');
    expect(s.players[0].chips).toBe(hostChipsBefore + 200); // 100 (Host) + 100 (Berti)
    expect(s.winners).toEqual([{ playerId: 'host', amount: 200 }]);
  });

  it('Kick in der Schätzphase: Wenn alle übrigen geschätzt haben, geht es weiter', () => {
    const s = setupBetting();
    s.phase = 'estimating';
    s.players[0].estimate = 10;
    s.players[1].estimate = 20;
    // c hat noch nichts geschätzt
    expect(removePlayer(s, 'c')).toBe(true);
    expect(s.players.find(p => p.id === 'c')!.status).toBe('out');
    expect(s.phase).not.toBe('estimating');
  });

  it('All-in-Spieler kicken: Beitrag bleibt im Pot, kann aber nichts gewinnen', () => {
    const s = setupBetting();
    const b = s.players[1];
    b.status = 'allin'; b.betRound = 1000; b.betStreet = 100;
    expect(removePlayer(s, 'b')).toBe(true);
    expect(b.status).toBe('out');
    const pots = computeSidePots(s.players);
    expect(pots.reduce((sum, p) => sum + p.amount, 0)).toBe(100 + 1000 + 50);
    expect(pots.every(p => !p.eligible.includes('b'))).toBe(true);
  });

  it('Unbekannte ID: false, Zustand unverändert', () => {
    const s = setupBetting();
    expect(removePlayer(s, 'gibt-es-nicht')).toBe(false);
    expect(s.players).toHaveLength(3);
    expect(s.phase).toBe('betting2');
  });
});

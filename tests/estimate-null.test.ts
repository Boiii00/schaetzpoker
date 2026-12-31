import { describe, it, expect } from 'vitest';
import { createGame, makePlayer, canUserEstimate, allEstimatesIn, submitEstimate } from '../src/core/game';
import type { GameState, Player } from '../src/types';

/**
 * Regression: PeerJS-Binarypack verwandelt `undefined` in `null`.
 * Ein Remote-Spieler, der noch nichts geschätzt hat, kam mit estimate=null
 * an – die Eingabe wurde nie angezeigt ("Deine Schätzung: 0").
 * Alle "nicht geschätzt"-Checks müssen null und undefined gleich behandeln.
 */
function setup(): GameState {
  const s = createGame('host', 'play');
  const a = makePlayer('host', 'Host', '🦊', 0);
  const b = makePlayer('b', 'Berti', '🐼', 1);
  s.players = [a, b];
  s.players.forEach((p, i) => (p.seat = i));
  a.status = 'active'; b.status = 'active';
  s.phase = 'estimating';
  return s;
}
const asNull = (p: Player) => { (p as unknown as Record<string, unknown>).estimate = null; };

describe('Schätzung null (Remote-Empfang)', () => {
  it('canUserEstimate ist true, wenn estimate null ist (noch nicht geschätzt)', () => {
    const s = setup();
    asNull(s.players[1]);
    expect(canUserEstimate(s, 'b', 'player')).toBe(true);
  });

  it('allEstimatesIn ist false, solange eine Schätzung null ist', () => {
    const s = setup();
    s.players[0].estimate = 42;
    asNull(s.players[1]);
    expect(allEstimatesIn(s)).toBe(false);
    s.players[1].estimate = 7;
    expect(allEstimatesIn(s)).toBe(true);
  });

  it('submitEstimate akzeptiert die Eingabe nach null weiterhin', () => {
    const s = setup();
    asNull(s.players[1]);
    expect(submitEstimate(s, 'b', 123)).toBe(true);
    expect(s.players[1].estimate).toBe(123);
  });
});

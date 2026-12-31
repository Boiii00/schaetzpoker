import { describe, it, expect } from 'vitest';
import { createGame, makePlayer } from '../src/core/game';
import { computeDrinkAssignments, drinkRulesSummary } from '../src/core/drinking';
import type { DrinkMode, GameState } from '../src/types';

function setup(mode: DrinkMode): GameState {
  const s = createGame('a', 'play', mode);
  const a = makePlayer('a', 'Anna', '🦊', 0);
  const b = makePlayer('b', 'Berti', '🐼', 1);
  const c = makePlayer('c', 'Clara', '🐸', 2);
  const d = makePlayer('d', 'David', '🦉', 3);
  s.players = [a, b, c, d];
  s.players.forEach((p, i) => (p.seat = i));
  s.phase = 'roundEnd';
  // a gewinnt (kleinste Differenz), b daneben, c faltet nach Schätzung, d schätzt nie
  a.status = 'active'; a.estimate = 90; a.diff = 10; a.chips = 10400;
  b.status = 'active'; b.estimate = 150; b.diff = 50; b.chips = 9000;
  c.status = 'folded'; c.estimate = 80; c.diff = 20; c.chips = 9800;
  d.status = 'folded'; d.estimate = undefined; d.chips = 10000;
  s.winners = [{ playerId: 'a', amount: 400 }];
  s.chipsAtRoundStart = { a: 10000, b: 10000, c: 10000, d: 10000 };
  return s;
}
const find = (list: ReturnType<typeof computeDrinkAssignments>, id: string, kind: string) =>
  list.find(x => x.playerId === id && x.kind === kind);

describe('Trinkspiel-Zuordnung', () => {
  it('Aus: keine Zuordnungen', () => {
    expect(computeDrinkAssignments(setup('off'))).toEqual([]);
  });

  it('Leicht: Gewinner verteilt 2, weiteste Schätzung 2, gefoldet 1, keine Schätzung 2', () => {
    const list = computeDrinkAssignments(setup('easy'));
    expect(find(list, 'a', 'distribute')?.amount).toBe(2);
    expect(find(list, 'b', 'drink')?.amount).toBe(2);
    expect(find(list, 'b', 'drink')?.reason).toContain('Weiteste');
    expect(find(list, 'c', 'drink')?.amount).toBe(1);
    expect(find(list, 'd', 'drink')?.amount).toBe(2);
    expect(find(list, 'd', 'drink')?.reason).toContain('Keine Schätzung');
  });

  it('Mittel: Gleichstand bei weitester Schätzung – alle trinken', () => {
    const s = setup('medium');
    s.players[2].diff = 50; // Clara gleich weit daneben wie Berti
    const list = computeDrinkAssignments(s);
    expect(find(list, 'b', 'drink')?.amount).toBe(3);
    expect(find(list, 'c', 'drink')?.amount).toBe(5); // 3 (weiteste) + 2 (gefaltet), summiert
    expect(find(list, 'a', 'distribute')?.amount).toBe(3);
    expect(find(list, 'd', 'drink')?.amount).toBe(3);
  });

  it('Schwer: größter Chip-Verlust kommt obendrauf, Gründe werden verbunden', () => {
    const s = setup('hard');
    // Berti: -1000 Chips (9000), Clara: -200 (9800) -> Berti größter Verlust
    const list = computeDrinkAssignments(s);
    const bEntry = find(list, 'b', 'drink')!;
    expect(bEntry.amount).toBe(7); // 5 weiteste Schätzung + 2 Chip-Verlust
    expect(bEntry.reason).toContain('Weiteste Schätzung');
    expect(bEntry.reason).toContain('Chip-Verlust');
    expect(find(list, 'c', 'drink')?.amount).toBe(3); // gefoldet schwer
    expect(find(list, 'd', 'drink')?.amount).toBe(4); // keine Schätzung schwer
    expect(find(list, 'a', 'distribute')?.amount).toBe(5);
  });

  it('Regelübersicht ist modusabhängig', () => {
    expect(drinkRulesSummary('off')).toContain('aus');
    expect(drinkRulesSummary('easy')).toContain('Leicht');
    expect(drinkRulesSummary('hard')).toContain('Schwer');
    expect(drinkRulesSummary('hard')).toContain('Chip-Verlust');
    expect(drinkRulesSummary('easy')).not.toContain('Chip-Verlust');
  });
});

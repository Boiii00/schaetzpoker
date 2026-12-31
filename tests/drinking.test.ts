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

  it('Leicht: NUR der Gewinner verteilt (2), sonst trinkt niemand automatisch', () => {
    const list = computeDrinkAssignments(setup('easy'));
    expect(list).toHaveLength(1);
    expect(find(list, 'a', 'distribute')?.amount).toBe(2);
    expect(find(list, 'b', 'drink')).toBeUndefined();
    expect(find(list, 'c', 'drink')).toBeUndefined();
    expect(find(list, 'd', 'drink')).toBeUndefined();
  });

  it('Mittel: nur EIN Weitest-Trinker (Gleichstand -> Sitzreihenfolge), gefoldet/nicht geschätzt gedeckelt', () => {
    const s = setup('medium');
    s.players[2].diff = 50; // Clara gleich weit daneben wie Berti
    const list = computeDrinkAssignments(s);
    expect(find(list, 'a', 'distribute')?.amount).toBe(2);
    // Berti (Sitz 1) vor Clara (Sitz 2) beim Gleichstand: nur Berti trinkt für „weiteste“
    expect(find(list, 'b', 'drink')?.amount).toBe(1);
    expect(find(list, 'b', 'drink')?.reason).toContain('Weiteste');
    // Clara bekommt nur den Gefoldet-Schluck (1), nicht die Weitest-Strafe dazu
    expect(find(list, 'c', 'drink')?.amount).toBe(1);
    expect(find(list, 'c', 'drink')?.reason).toContain('Gefoldet');
    expect(find(list, 'd', 'drink')?.amount).toBe(2); // nicht geschätzt, mittel
  });

  it('Split-Pot: nur der Top-Gewinner verteilt (höchste Auszahlung, dann kleinste Differenz)', () => {
    const s = setup('medium');
    s.winners = [{ playerId: 'a', amount: 200 }, { playerId: 'b', amount: 500 }];
    const distributors = computeDrinkAssignments(s).filter(x => x.kind === 'distribute');
    expect(distributors).toHaveLength(1);
    expect(distributors[0].playerId).toBe('b'); // höhere Auszahlung schlägt kleinere Differenz von a

    const s2 = setup('medium');
    s2.winners = [{ playerId: 'a', amount: 300 }, { playerId: 'b', amount: 300 }];
    const d2 = computeDrinkAssignments(s2).filter(x => x.kind === 'distribute');
    expect(d2).toHaveLength(1);
    expect(d2[0].playerId).toBe('a'); // gleicher Betrag: kleinere Differenz (10 < 50) verteilt
  });

  it('Deckel: höchstens 2 Gefoldet-Trinker pro Runde', () => {
    const s = setup('medium');
    // Vier Spieler falten nach Schätzung (Sitze 0-3 in dieser Reihenfolge)
    for (const p of s.players) { p.status = 'folded'; p.estimate = 100; p.diff = undefined; }
    s.winners = [];
    const foldedDrinkers = computeDrinkAssignments(s).filter(x => x.reason.includes('Gefoldet'));
    expect(foldedDrinkers.map(x => x.playerId)).toEqual(['a', 'b']);
  });

  it('Schwer: größter Chip-Verlust kommt obendrauf, Gründe werden verbunden', () => {
    const s = setup('hard');
    // Berti: -1000 Chips (9000), Clara: -200 (9800) -> Berti größter Verlust
    const list = computeDrinkAssignments(s);
    const bEntry = find(list, 'b', 'drink')!;
    expect(bEntry.amount).toBe(3); // 2 weiteste Schätzung + 1 Chip-Verlust
    expect(bEntry.reason).toContain('Weiteste Schätzung');
    expect(bEntry.reason).toContain('Chip-Verlust');
    expect(find(list, 'c', 'drink')?.amount).toBe(2); // gefoldet schwer
    expect(find(list, 'd', 'drink')?.amount).toBe(3); // keine Schätzung schwer
    expect(find(list, 'a', 'distribute')?.amount).toBe(3);
  });

  it('Regelübersicht ist modusabhängig und listet nur aktive Regeln', () => {
    expect(drinkRulesSummary('off')).toContain('aus');
    expect(drinkRulesSummary('easy')).toContain('Leicht');
    expect(drinkRulesSummary('easy')).not.toContain('Weiteste');
    expect(drinkRulesSummary('easy')).not.toContain('Gefoldet');
    expect(drinkRulesSummary('hard')).toContain('Schwer');
    expect(drinkRulesSummary('hard')).toContain('Chip-Verlust');
    expect(drinkRulesSummary('easy')).not.toContain('Chip-Verlust');
  });
});

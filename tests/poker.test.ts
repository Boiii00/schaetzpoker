import { describe, it, expect } from 'vitest';
import { computeSidePots, distributeShowdown, blindsForRound, assignDealer, firstToAct } from '../src/core/poker';
import { sanitizeFor, createGame, makePlayer, startRound, submitEstimate, finishEstimating, applyAction, revealHint1, revealHint2, revealAnswer, canUserEstimate, autoProgressStep, noOneCanAct } from '../src/core/game';
import { QUESTIONS } from '../src/core/questions';
import type { Player } from '../src/types';

function mk(id: string, betRound: number, opts: Partial<Player> = {}): Player {
  return { id, name: id, avatar: '🦊', color: 0, chips: 10000, status: 'active', seat: 0, betRound, betStreet: 0, acted: false, isDealer: false, isSB: false, isBB: false, ...opts };
}

describe('Blinds', () => {
  it('Runden 1–5: 10/20', () => {
    for (const r of [1, 2, 3, 4, 5]) expect(blindsForRound(r)).toEqual({ sb: 10, bb: 20 });
  });
  it('ab Runde 6 jede Runde verdoppelt', () => {
    expect(blindsForRound(6)).toEqual({ sb: 20, bb: 40 });
    expect(blindsForRound(7)).toEqual({ sb: 40, bb: 80 });
    expect(blindsForRound(8)).toEqual({ sb: 80, bb: 160 });
    expect(blindsForRound(10)).toEqual({ sb: 320, bb: 640 });
  });
});

describe('Dealer-Rotation', () => {
  it('Heads-up: Dealer ist Small Blind', () => {
    const ps = [mk('a', 0), mk('b', 0)];
    const r = assignDealer(ps, -1);
    expect(r.sb).toBe(r.dealer);
    const r2 = assignDealer(ps, r.dealer);
    expect(r2.dealer).toBe(1 - r.dealer);
    expect(r2.sb).toBe(r2.dealer);
  });
  it('3 Spieler: Dealer -> SB -> BB in Reihe', () => {
    const ps = [mk('a', 0), mk('b', 0), mk('c', 0)];
    const r = assignDealer(ps, -1);
    expect([r.dealer, r.sb, r.bb]).toEqual([0, 1, 2]);
    const r2 = assignDealer(ps, r.dealer);
    expect([r2.dealer, r2.sb, r2.bb]).toEqual([1, 2, 0]);
  });
  it('überspringt Spieler ohne Chips', () => {
    const ps = [mk('a', 0), mk('b', 0, { chips: 0, status: 'out' }), mk('c', 0)];
    const r = assignDealer(ps, -1);
    expect(r.bb).not.toBe(1);
    expect(r.dealer).toBe(0);
  });
});

describe('Side Pots', () => {
  it('All-in-Spieler erzeugt korrekt gestaffelte Pots', () => {
    const ps = [mk('a', 1000), mk('b', 500), mk('c', 2000)];
    const pots = computeSidePots(ps);
    // Schnitte: 500x3=1500 (alle), 500x2=1000 (a,c), 1000x1=1000 (nur c)
    expect(pots).toHaveLength(3);
    expect(pots[0]).toMatchObject({ amount: 1500 });
    expect(pots[0].eligible.sort()).toEqual(['a', 'b', 'c']);
    expect(pots[1]).toMatchObject({ amount: 1000 });
    expect(pots[1].eligible.sort()).toEqual(['a', 'c']);
    expect(pots[2]).toMatchObject({ amount: 1000 });
    expect(pots[2].eligible).toEqual(['c']);
    expect(pots.reduce((s, p) => s + p.amount, 0)).toBe(3500);
  });
  it('Gefaltete zahlen ein, können aber nichts gewinnen', () => {
    const ps = [mk('a', 1000, { status: 'folded' }), mk('b', 1000), mk('c', 1000)];
    const pots = computeSidePots(ps);
    expect(pots).toHaveLength(1);
    expect(pots[0].amount).toBe(3000);
    expect(pots[0].eligible.sort()).toEqual(['b', 'c']);
  });
  it('Schnitt ohne Berechtigte: Einsatz wird zurückerstattet statt zu verschwinden', () => {
    // a setzte 2000 und faltete danach; b und c nur je 1000 All-in
    const ps = [
      mk('a', 2000, { status: 'folded', estimate: 50 }),
      mk('b', 1000, { estimate: 95 }),
      mk('c', 1000, { estimate: 200 }),
    ];
    const { payouts, pots } = distributeShowdown(ps, 95);
    const total = payouts.reduce((s, p) => s + p.amount, 0);
    expect(total).toBe(4000); // kein Chipverlust
    expect(payouts.find(p => p.playerId === 'a')?.amount).toBe(1000); // a bekommt Überhang zurück
    expect(payouts.find(p => p.playerId === 'b')?.amount).toBe(3000); // Hauptpot 3×1000
    expect(pots).toHaveLength(2);
  });
  it('keine Einsätze -> keine Pots', () => {
    expect(computeSidePots([mk('a', 0), mk('b', 0)])).toEqual([]);
  });
});

describe('Showdown-Verteilung', () => {
  it('kleinste Differenz gewinnt', () => {
    const ps = [mk('a', 1000, { estimate: 100 }), mk('b', 1000, { estimate: 130 })];
    const { payouts } = distributeShowdown(ps, 95);
    expect(payouts).toEqual([{ playerId: 'a', amount: 2000 }]);
  });
  it('Gleichstand teilt den Pot', () => {
    const ps = [mk('a', 1000, { estimate: 100 }), mk('b', 1000, { estimate: 90 })];
    const { payouts } = distributeShowdown(ps, 95);
    expect(payouts.map(p => p.amount).sort()).toEqual([1000, 1000]);
  });
  it('Side-Pot-Schnitt geht an besten Berechtigten, nicht an kurzen All-in', () => {
    // a: 1000 drin, Schätzung nah dran; b: nur 500 drin und noch näher; c: 2000, weit weg
    const ps = [
      mk('a', 1000, { estimate: 100 }),
      mk('b', 500, { estimate: 94 }),
      mk('c', 2000, { estimate: 200 }),
    ];
    const { payouts, pots } = distributeShowdown(ps, 95);
    const main = pots[0];
    expect(main.winners).toEqual(['b']); // alle berechtigt, b am nächsten
    expect(main.amount).toBe(1500);
    const side = pots.find(p => p.amount === 1000)!;
    expect(side.winners).toEqual(['a']); // nur a & c berechtigt, a näher
    const total = payouts.reduce((s, p) => s + p.amount, 0);
    expect(total).toBe(3500);
  });
});

describe('Fragenpaket', () => {
  it('enthält mindestens 100 vollständige Fragen ohne doppelte IDs', () => {
    expect(QUESTIONS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(QUESTIONS.map(q => q.id)).size).toBe(QUESTIONS.length);
    for (const q of QUESTIONS) {
      expect(q.question.length).toBeGreaterThan(5);
      expect(q.hint1.length).toBeGreaterThan(3);
      expect(q.hint2.length).toBeGreaterThan(3);
      expect(Number.isFinite(q.answer)).toBe(true);
    }
  });
});

describe('Geheimhaltung (Sanitizing)', () => {
  it('Spieler sehen fremde Schätzungen, Hinweise und Lösung nicht vorzeitig', () => {
    const s = createGame('host', 'play');
    const a = makePlayer('a', 'Anna', '🦊', 0); a.estimate = 42; a.status = 'active';
    const b = makePlayer('b', 'Ben', '🐼', 1); b.estimate = 99; b.status = 'active';
    s.players = [a, b];
    s.question = { id: 'qx', question: 'Wie viele?', hint1: 'H1', hint2: 'H2', answer: 43, category: 'Test' };
    const viewA = sanitizeFor(s, 'a', 'player');
    expect(viewA.players.find(p => p.id === 'a')!.estimate).toBe(42);
    expect(viewA.players.find(p => p.id === 'b')!.estimate).toBeUndefined();
    expect(viewA.question!.hint1).toBe('');
    expect(viewA.question!.hint2).toBe('');
    expect(viewA.question!.answer).toBeUndefined();
  });
  it('Δ-Werte: in betting4 nur eigene sichtbar, beim Showdown alle (Scoreboard)', () => {
    const s = createGame('host', 'play');
    const a = makePlayer('a', 'Anna', '🦊', 0); a.estimate = 18; a.diff = 13;
    const b = makePlayer('b', 'Ben', '🐼', 1); b.estimate = 5; b.diff = 0;
    s.players = [a, b]; s.answerRevealed = true;
    s.question = { id: 'qx', question: 'Wie viele?', hint1: 'H1', hint2: 'H2', answer: 5, category: 'Test' };
    s.phase = 'betting4';
    const during = sanitizeFor(s, 'a', 'player');
    expect(during.players[0].diff).toBe(13);
    expect(during.players[1].diff).toBeUndefined();
    s.phase = 'showdown'; s.estimatesRevealed = true;
    const atShowdown = sanitizeFor(s, 'a', 'player');
    expect(atShowdown.players[1].diff).toBe(0);
    expect(atShowdown.players[1].estimate).toBe(5);
  });
  it('moderierender Host sieht alles, Zuschauer nicht', () => {
    const s = createGame('host', 'moderate');
    const a = makePlayer('a', 'Anna', '🦊', 0); a.estimate = 42;
    s.players = [a];
    s.question = { id: 'qx', question: 'Wie viele?', hint1: 'H1', hint2: 'H2', answer: 43, category: 'Test' };
    const hostView = sanitizeFor(s, 'host', 'player');
    expect(hostView.players[0].estimate).toBe(42);
    expect(hostView.question!.answer).toBe(43);
    const specView = sanitizeFor(s, 'irgendwer', 'spectator');
    expect(specView.players[0].estimate).toBeUndefined();
    expect(specView.question!.answer).toBeUndefined();
  });
});

describe('Schätzfeld-Berechtigung (canUserEstimate)', () => {
  function setup() {
    const s = createGame('host', 'play');
    const a = makePlayer('a', 'Anna', '🦊', 0); a.status = 'active';
    const b = makePlayer('b', 'Ben', '🐼', 1); b.status = 'waiting';
    s.players = [a, b]; s.phase = 'estimating';
    s.question = { id: 'qx', question: 'Wie viele?', hint1: 'H1', hint2: 'H2', answer: 43, category: 'Test' };
    return { s, a, b };
  }
  it('aktiver Spieler ohne Schätzung darf eingeben – auch in der entschärften Sicht vom Handy', () => {
    const { s } = setup();
    expect(canUserEstimate(s, 'a', 'player')).toBe(true);
    const handySicht = sanitizeFor(s, 'a', 'player');
    expect(canUserEstimate(handySicht, 'a', 'player')).toBe(true);
  });
  it('Zuschauer, wartende und moderierende Anzeige dürfen nicht', () => {
    const { s } = setup();
    expect(canUserEstimate(s, 'a', 'spectator')).toBe(false);
    expect(canUserEstimate(s, 'b', 'player')).toBe(false); // wartet (später Beitritt)
    expect(canUserEstimate(s, 'host', 'player')).toBe(false); // kein Spieler-Platz (Moderator/Anzeige)
  });
  it('nach Abgabe und außerhalb der Schätzphase gesperrt', () => {
    const { s, a } = setup();
    a.estimate = 42;
    expect(canUserEstimate(s, 'a', 'player')).toBe(false);
    a.estimate = undefined; s.phase = 'betting1';
    expect(canUserEstimate(s, 'a', 'player')).toBe(false);
  });
  it('versehentliche Schätzung (z. B. 0) lässt sich in der Phase korrigieren', () => {
    const { s } = setup();
    expect(submitEstimate(s, 'a', 0)).toBe(true);
    expect(submitEstimate(s, 'a', 18)).toBe(true);
    expect(s.players[0].estimate).toBe(18);
    s.phase = 'betting1';
    expect(submitEstimate(s, 'a', 99)).toBe(false);
  });
});

describe('All-in-Runout & Raise-Regeln', () => {
  function threePlayerGame() {
    const s = createGame('host', 'play');
    s.players = [makePlayer('a', 'A', '🦊', 0), makePlayer('b', 'B', '🐼', 1), makePlayer('c', 'C', '🐸', 2)];
    startRound(s, QUESTIONS);
    for (const p of s.players) submitEstimate(s, p.id, s.question!.answer);
    finishEstimating(s);
    return s;
  }
  it('Heads-up: nach dem Flop beginnt der Big Blind (Nicht-Dealer)', () => {
    const ps = [mk('a', 0), mk('b', 0)];
    const r = assignDealer(ps, -1);
    expect(firstToAct(ps, r.dealer, r.sb, r.bb, true)).toBe(r.dealer); // preflop: Dealer/SB
    expect(firstToAct(ps, r.dealer, r.sb, r.bb, false)).toBe(r.bb); // postflop: BB
  });
  it('Mini-Raise unter Mindesterhöhung wird abgelehnt, gültige Erhöhung geht', () => {
    const s = threePlayerGame();
    const cur = s.players[s.activeIndex];
    expect(applyAction(s, cur.id, 'raise', s.currentBet + 1).ok).toBe(false);
    expect(applyAction(s, cur.id, 'raise', s.currentBet + s.minRaise).ok).toBe(true);
  });
  it('alle All-in: Runde läuft automatisch bis zum Showdown, Chips bleiben erhalten', () => {
    const s = threePlayerGame();
    let guard = 0;
    while (s.phase === 'betting1' && guard++ < 10) {
      const cur = s.players[s.activeIndex];
      if (!cur) break;
      expect(applyAction(s, cur.id, 'allin', 0).ok).toBe(true);
      if (s.phase !== 'betting1') break;
    }
    expect(s.phase).toBe('hint1');
    expect(noOneCanAct(s)).toBe(true);
    const potBefore = s.players.reduce((sum, p) => sum + p.betRound, 0);
    expect(potBefore).toBe(30000);
    guard = 0;
    while (s.phase !== 'showdown' && guard++ < 15) {
      expect(autoProgressStep(s)).toBe(true);
    }
    expect(s.phase).toBe('showdown');
    expect(s.winners.reduce((sum, w) => sum + w.amount, 0)).toBe(potBefore);
    expect(s.players.reduce((sum, p) => sum + p.chips, 0)).toBe(30000);
    expect(autoProgressStep(s)).toBe(false); // danach kein weiterer Schritt
  });
  it('Chip-Snapshot fürs Scoreboard wird beim Rundenstart gespeichert', () => {
    const s = threePlayerGame();
    expect(s.chipsAtRoundStart).toEqual({ a: 10000, b: 10000, c: 10000 });
  });
  it('autoProgressStep tut nichts, solange noch jemand setzen kann', () => {
    const s = threePlayerGame();
    expect(noOneCanAct(s)).toBe(false);
    expect(autoProgressStep(s)).toBe(false);
  });
});

describe('Kompletter Rundenablauf (Integration)', () => {
  it('Schätzung -> Blinds -> Setzrunde mit Call bis zum Showdown', () => {
    const s = createGame('host', 'play');
    const a = makePlayer('a', 'Anna', '🦊', 0);
    const b = makePlayer('b', 'Ben', '🐼', 1);
    const c = makePlayer('c', 'Clara', '🐸', 2);
    s.players = [a, b, c];
    expect(startRound(s, QUESTIONS)).toBe(true);
    expect(s.phase).toBe('estimating');
    expect(s.question).not.toBeNull();
    expect(a.chips).toBe(10000);
    // alle schätzen
    for (const p of s.players) expect(submitEstimate(s, p.id, (s.question!.answer) + 5)).toBe(true);
    finishEstimating(s);
    expect(s.phase).toBe('betting1');
    expect(s.pot).toBe(30); // Blinds 10/20
    // alle callen/checken bis betting1 durch ist (max. 20 Aktionen)
    let guard = 0;
    while (s.phase === 'betting1' && guard++ < 30) {
      const cur = s.players[s.activeIndex];
      if (!cur) break;
      const toCall = s.currentBet - cur.betStreet;
      const r = applyAction(s, cur.id, toCall > 0 ? 'call' : 'check', 0);
      expect(r.ok).toBe(true);
    }
    expect(s.phase).toBe('hint1');
    revealHint1(s); expect(s.phase).toBe('betting2');
    guard = 0;
    while (s.phase === 'betting2' && guard++ < 30) {
      const cur = s.players[s.activeIndex]; if (!cur) break;
      applyAction(s, cur.id, 'check', 0);
      if (s.phase !== 'betting2') break;
    }
    expect(s.phase).toBe('hint2');
    revealHint2(s); expect(s.phase).toBe('betting3');
    guard = 0;
    while (s.phase === 'betting3' && guard++ < 30) {
      const cur = s.players[s.activeIndex]; if (!cur) break;
      applyAction(s, cur.id, 'check', 0);
      if (s.phase !== 'betting3') break;
    }
    expect(s.phase).toBe('reveal');
    revealAnswer(s); expect(s.phase).toBe('showdown'); // keine Setzrunde 4 / kein Check nach der Lösung
    const total = s.players.reduce((sum, p) => sum + p.chips, 0);
    expect(total).toBe(30000); // Chips bleiben im System
    expect(s.winners.length).toBe(3); // Gleichstand: alle gleich nah dran -> teilen
  });
  it('Einziger Verbleibender gewinnt sofort den Pot', () => {
    const s = createGame('host', 'play');
    s.players = [makePlayer('a', 'A', '🦊', 0), makePlayer('b', 'B', '🐼', 1)];
    startRound(s, QUESTIONS);
    submitEstimate(s, 'a', 10); submitEstimate(s, 'b', 20);
    finishEstimating(s);
    // a foldet (Heads-up: Dealer/SB = a ist zuerst dran, oder wer immer aktiv ist)
    const cur = s.players[s.activeIndex];
    const other = s.players.find(p => p.id !== cur.id)!;
    expect(applyAction(s, cur.id, 'fold', 0).ok).toBe(true);
    expect(s.phase).toBe('roundEnd');
    expect(s.winners).toEqual([{ playerId: other.id, amount: 30 }]);
    expect(other.chips).toBeGreaterThan(10000);
  });
  it('Ohne Schätzung ist man in der Runde raus und zahlt keine Blinds', () => {
    const s = createGame('host', 'play');
    s.players = [makePlayer('a', 'A', '🦊', 0), makePlayer('b', 'B', '🐼', 1), makePlayer('c', 'C', '🐸', 2)];
    startRound(s, QUESTIONS);
    submitEstimate(s, s.players[0].id, 1);
    submitEstimate(s, s.players[1].id, 2);
    // Spieler 2 schätzt nicht
    finishEstimating(s);
    const p2 = s.players[2];
    expect(p2.status).toBe('folded');
    expect(p2.betRound).toBe(0);
  });
});

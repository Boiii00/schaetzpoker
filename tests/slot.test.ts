import { describe, it, expect } from 'vitest';
import { SLOT_STRIP, SLOT_STAKE, evaluate, exactRtp, pickReel } from '../src/core/slot';

describe('Spielautomat – Walzen', () => {
  it('Streifen hat 24 Stopps, 7 und 💎 jeweils nur 1× (selten)', () => {
    expect(SLOT_STRIP).toHaveLength(24);
    expect(SLOT_STRIP.filter(s => s === '7')).toHaveLength(1);
    expect(SLOT_STRIP.filter(s => s === '💎')).toHaveLength(1);
    expect(SLOT_STRIP.filter(s => s === '♠').length).toBeGreaterThan(4);
  });
  it('Zufallswahl liefert immer ein gültiges Symbol', () => {
    for (let i = 0; i < 200; i++) expect(SLOT_STRIP).toContain(pickReel());
  });
});

describe('Spielautomat – Auswertung & realistische Gewinnchance', () => {
  it('7-7-7 ist der Mega-Jackpot, 💎💎💎 zweithöchster Gewinn', () => {
    expect(evaluate(['7', '7', '7']).win).toBe(10000);
    expect(evaluate(['💎', '💎', '💎']).win).toBe(5000);
    expect(evaluate(['♠', '♠', '♠']).win).toBe(600);
    expect(evaluate(['♦', '♦', '♦']).kind).toBe('triple');
  });
  it('Paar Zweier-Sieben zahlt mehr als ein normales Paar (Einsatz zurück)', () => {
    expect(evaluate(['7', '♠', '7'])).toMatchObject({ win: 250, kind: 'pair7' });
    expect(evaluate(['♥', '♥', '♦'])).toMatchObject({ win: 100, kind: 'pair' });
    expect(evaluate(['♠', '♥', '♦'])).toMatchObject({ win: 0, kind: 'lose' });
  });
  it('RTP liegt im realistischen Bereich eines echten Automaten (70–92 %)', () => {
    const rtp = exactRtp();
    expect(rtp).toBeGreaterThan(0.7);
    expect(rtp).toBeLessThan(0.92);
    expect(SLOT_STAKE).toBe(100);
  });
  it('Jackpot ist sehr selten (< 1 von 5.000 Spins)', () => {
    let jackpots = 0;
    for (const a of SLOT_STRIP) for (const b of SLOT_STRIP) for (const c of SLOT_STRIP) {
      if (evaluate([a, b, c]).win >= 5000) jackpots++;
    }
    const combos = SLOT_STRIP.length ** 3;
    expect(jackpots / combos).toBeLessThan(1 / 5000);
  });
});

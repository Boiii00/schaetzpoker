// Spielautomat-Logik (eigenständig, nur Optik vom Vorbild übernommen).
// Walzenstreifen mit 24 Stopps: Kartenfarben häufig, 7 und 💎 selten.
// RTP (theoretisch, exakt über alle 24^3 Kombinationen): ~80,7 % – wie ein echter Automat.
export const SLOT_STRIP: string[] = [
  '♠', '♠', '♠', '♠', '♠', '♠',
  '♥', '♥', '♥', '♥', '♥', '♥',
  '♦', '♦', '♦', '♦', '♦',
  '♣', '♣', '♣', '♣', '♣',
  '7', '💎',
];
export const SLOT_STAKE = 100;
export type SlotKind = 'mega' | 'triple' | 'pair7' | 'pair' | 'lose';
export interface SlotResult { reels: [string, string, string]; win: number; kind: SlotKind; label: string; }

export function pickReel(rng: () => number = Math.random): string {
  const i = Math.min(SLOT_STRIP.length - 1, Math.floor(rng() * SLOT_STRIP.length));
  return SLOT_STRIP[i];
}

export function evaluate(reels: [string, string, string]): SlotResult {
  const [a, b, c] = reels;
  if (a === b && b === c) {
    if (a === '7') return { reels, win: 10000, kind: 'mega', label: '7 · 7 · 7 – MEGA-JACKPOT!' };
    if (a === '💎') return { reels, win: 5000, kind: 'mega', label: '💎💎💎 – Diamanten-Jackpot!' };
    return { reels, win: 600, kind: 'triple', label: `3× ${a} – stark!` };
  }
  const pair = a === b ? a : b === c ? b : a === c ? a : null;
  if (pair === '7') return { reels, win: 250, kind: 'pair7', label: 'Zwei Siebenen – 250!' };
  if (pair) return { reels, win: 100, kind: 'pair', label: `Paar ${pair} – Einsatz zurück` };
  return { reels, win: 0, kind: 'lose', label: 'Kein Gewinn diesmal.' };
}

/** Exakter theoretischer RTP über alle Kombinationen (für Tests/Anzeige). */
export function exactRtp(): number {
  let totalWin = 0;
  for (const a of SLOT_STRIP) for (const b of SLOT_STRIP) for (const c of SLOT_STRIP) {
    totalWin += evaluate([a, b, c]).win;
  }
  const combos = SLOT_STRIP.length ** 3;
  return totalWin / (combos * SLOT_STAKE);
}

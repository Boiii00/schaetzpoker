import type { GameState, DrinkMode } from '../types';

/**
 * Trinkspiel-Regeln (optional, vom Host vor dem Start gewählt).
 * Die Zuordnung "wer trinkt wie viel" wird deterministisch aus dem
 * öffentlichen Spielstand berechnet – alle Clients zeigen dieselben
 * Anweisungen, ohne dass der Host dafür etwas senden muss.
 */
export interface DrinkRules {
  distribute: number; // Schlucke, die der Runden-Gewinner frei verteilen darf
  worstGuess: number; // am weitesten daneben geschätzt
  folded: number;     // gefoldet (hatte geschätzt)
  noEstimate: number; // gar nicht geschätzt
  chipLoss: number;   // größter Chip-Verlust der Runde (nur hard)
}

export const DRINK_RULES: Record<Exclude<DrinkMode, 'off'>, DrinkRules> = {
  easy:   { distribute: 2, worstGuess: 2, folded: 1, noEstimate: 2, chipLoss: 0 },
  medium: { distribute: 3, worstGuess: 3, folded: 2, noEstimate: 3, chipLoss: 0 },
  hard:   { distribute: 5, worstGuess: 5, folded: 3, noEstimate: 4, chipLoss: 2 },
};

export interface DrinkAssignment {
  playerId: string;
  kind: 'drink' | 'distribute';
  amount: number;   // Anzahl Schlucke
  reason: string;
}

export function drinkModeLabel(mode: DrinkMode): string {
  return mode === 'easy' ? 'Leicht' : mode === 'medium' ? 'Mittel' : mode === 'hard' ? 'Schwer' : 'Aus';
}

/** Einzeilige Regelübersicht für die Lobby. */
export function drinkRulesSummary(mode: DrinkMode): string {
  if (mode === 'off') return 'Trinkspiel aus – kein Regelwerk, einfach spielen.';
  const r = DRINK_RULES[mode];
  const parts = [
    `🏆 Gewinner verteilt ${r.distribute} Schlucke`,
    `🎯 Weiteste Schätzung trinkt ${r.worstGuess}`,
    `🙈 Gefoldet ${r.folded}`,
    `⏰ Nicht geschätzt ${r.noEstimate}`,
  ];
  if (r.chipLoss > 0) parts.push(`💸 Größter Chip-Verlust +${r.chipLoss}`);
  return `🍺 ${drinkModeLabel(mode)}: ` + parts.join(' · ') + '.';
}

/**
 * Trink-Anweisungen aus dem Runden-Endstand berechnen.
 * Gleiche Spieler+Art werden zu einer Zeile summiert, Gründe werden verbunden.
 */
export function computeDrinkAssignments(s: GameState): DrinkAssignment[] {
  const mode: DrinkMode = s.drinkMode ?? 'off';
  if (mode === 'off') return [];
  const r = DRINK_RULES[mode];
  const byKey = new Map<string, DrinkAssignment>();
  const add = (playerId: string, kind: DrinkAssignment['kind'], amount: number, reason: string) => {
    if (amount <= 0) return;
    const key = `${playerId}|${kind}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.amount += amount;
      if (!existing.reason.includes(reason)) existing.reason = `${existing.reason} · ${reason}`;
    } else {
      byKey.set(key, { playerId, kind, amount, reason });
    }
  };

  // Gewinner dürfen verteilen
  for (const w of s.winners) add(w.playerId, 'distribute', r.distribute, 'Runden-Gewinner:in verteilt');

  // Am weitesten daneben (alle Gleichstände trinken)
  const withDiff = s.players.filter(p => p.diff !== undefined);
  if (withDiff.length) {
    const max = Math.max(...withDiff.map(p => p.diff!));
    for (const p of withDiff.filter(p => p.diff === max)) add(p.id, 'drink', r.worstGuess, 'Weiteste Schätzung');
  }

  // Gefoldet / nicht geschätzt (Gekickte mit Status 'out' zählen nicht mit)
  for (const p of s.players) {
    if (p.status !== 'folded') continue;
    if (p.estimate === undefined) add(p.id, 'drink', r.noEstimate, 'Keine Schätzung abgegeben');
    else add(p.id, 'drink', r.folded, 'Gefoldet');
  }

  // Schwer: größter Chip-Verlust der Runde (gemessen an chipsAtRoundStart)
  if (r.chipLoss > 0) {
    let worstId: string | null = null;
    let worstLoss = 0;
    for (const p of s.players) {
      const start = s.chipsAtRoundStart[p.id];
      if (start === undefined) continue;
      const loss = start - p.chips;
      if (loss > worstLoss) { worstLoss = loss; worstId = p.id; }
    }
    if (worstId && worstLoss > 0) add(worstId, 'drink', r.chipLoss, 'Größter Chip-Verlust');
  }

  return [...byKey.values()];
}

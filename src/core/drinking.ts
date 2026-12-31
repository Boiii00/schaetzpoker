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

/**
 * Bewusst schlank gehalten, damit das Spiel nicht zu schnell „zu Ende“ ist:
 * Pro Runde darf nur EINER verteilen (der Top-Gewinner), und bei
 * „weiteste Schätzung“ / „gefaltet“ / „nicht geschätzt“ trinken jeweils
 * nur gedeckelte Anzahlen. Leicht: nur der Verteiler (2 Schlucke gesamt).
 */
export const DRINK_RULES: Record<Exclude<DrinkMode, 'off'>, DrinkRules> = {
  easy:   { distribute: 2, worstGuess: 0, folded: 0, noEstimate: 0, chipLoss: 0 },
  medium: { distribute: 2, worstGuess: 1, folded: 1, noEstimate: 2, chipLoss: 0 },
  hard:   { distribute: 3, worstGuess: 2, folded: 2, noEstimate: 3, chipLoss: 1 },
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
  const parts: string[] = [];
  if (r.distribute > 0) parts.push(`🏆 Nur der Gewinner verteilt ${r.distribute} Schlucke`);
  if (r.worstGuess > 0) parts.push(`🎯 Weiteste Schätzung trinkt ${r.worstGuess}`);
  if (r.folded > 0) parts.push(`🙈 Gefoldet ${r.folded}`);
  if (r.noEstimate > 0) parts.push(`⏰ Nicht geschätzt ${r.noEstimate}`);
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

  // Nur EINER darf verteilen: der Top-Gewinner (höchste Auszahlung,
  // bei Gleichstand kleinste Differenz, dann Sitzreihenfolge). Auch bei
  // Split-Pot verteilt also nur eine Person – sonst trinkt man zu viel.
  if (s.winners.length && r.distribute > 0) {
    const byId = new Map(s.players.map(p => [p.id, p]));
    const sorted = [...s.winners].sort((w1, w2) => {
      if (w2.amount !== w1.amount) return w2.amount - w1.amount;
      const d1 = byId.get(w1.playerId)?.diff ?? Infinity;
      const d2 = byId.get(w2.playerId)?.diff ?? Infinity;
      if (d1 !== d2) return d1 - d2;
      return (byId.get(w1.playerId)?.seat ?? 0) - (byId.get(w2.playerId)?.seat ?? 0);
    });
    add(sorted[0].playerId, 'distribute', r.distribute, 'Runden-Gewinner:in verteilt');
  }

  // Am weitesten daneben: nur eine Person (Gleichstand: erste nach Sitzreihenfolge)
  const withDiff = s.players.filter(p => p.diff !== undefined);
  if (withDiff.length && r.worstGuess > 0) {
    const max = Math.max(...withDiff.map(p => p.diff!));
    const worst = withDiff.filter(p => p.diff === max).sort((a, b) => a.seat - b.seat)[0];
    add(worst.id, 'drink', r.worstGuess, 'Weiteste Schätzung');
  }

  // Gefoldet / nicht geschätzt (Gekickte mit Status 'out' zählen nicht mit).
  // Deckel: max. 2 Trinker pro Kategorie pro Runde (nach Sitzreihenfolge),
  // damit nicht bei vielen Spielern die ganze Runde kippt.
  let foldedCount = 0;
  let noEstimateCount = 0;
  for (const p of [...s.players].sort((a, b) => a.seat - b.seat)) {
    if (p.status !== 'folded') continue;
    if (p.estimate === undefined) {
      if (r.noEstimate > 0 && noEstimateCount < 2) { add(p.id, 'drink', r.noEstimate, 'Keine Schätzung abgegeben'); noEstimateCount++; }
    } else if (r.folded > 0 && foldedCount < 2) {
      add(p.id, 'drink', r.folded, 'Gefoldet'); foldedCount++;
    }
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

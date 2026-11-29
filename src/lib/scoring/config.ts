/**
 * Opportunity scoring configuration. Defaults mirror the provisional model in
 * the project brief and are overridden by system_settings key 'scoring'.
 * Budgets are integer cents and are RECOMMENDATIONS ONLY.
 */
export interface ScoringConfig {
  weights: { severity: number; territory: number; confidence: number; market: number; timing: number };
  classification: { prepare: number; standard: number; highPriority: number };
  budgetCents: { monitor: number; prepare: number; standard: number; high_priority: number };
  snowTiersIn: { min: number; points: number }[]; // fraction of severity weight
  iceTiersIn: { min: number; points: number }[];
  minEvidence: { snowIn: number; iceIn: number };
  /** Weather ceiling: high priority requires at least one of these, whatever the total score. */
  highPriorityMin: { snowIn: number; iceIn: number };
  phaseWindowsHours: { preStormMin: number; preStormMax: number; postStormMaxDays: number };
  freshnessMinutes: number;
  minOverlapRatio: number;
}

export const DEFAULT_SCORING: ScoringConfig = {
  weights: { severity: 30, territory: 25, confidence: 20, market: 15, timing: 10 },
  classification: { prepare: 45, standard: 60, highPriority: 80 },
  budgetCents: { monitor: 0, prepare: 0, standard: 30_000, high_priority: 50_000 },
  snowTiersIn: [
    { min: 12, points: 1.0 },
    { min: 8, points: 0.87 },
    { min: 6, points: 0.67 },
    { min: 4, points: 0.5 },
    { min: 2, points: 0.25 },
    { min: 0.1, points: 0.1 },
  ],
  iceTiersIn: [
    { min: 0.5, points: 1.0 },
    { min: 0.25, points: 0.8 },
    { min: 0.1, points: 0.5 },
    { min: 0.01, points: 0.2 },
  ],
  minEvidence: { snowIn: 4, iceIn: 0.1 },
  highPriorityMin: { snowIn: 8, iceIn: 0.25 },
  phaseWindowsHours: { preStormMin: 24, preStormMax: 72, postStormMaxDays: 5 },
  freshnessMinutes: 120,
  minOverlapRatio: 0.15,
};

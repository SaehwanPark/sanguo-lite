import type { AdvisorStyle } from "./model.js";

export interface AdvisorProfile {
  readonly economy: number;
  readonly reserves: number;
  readonly training: number;
  readonly personnel: number;
  readonly diplomacy: number;
  readonly marchChance: number;
}

export const advisorProfiles: Readonly<Record<AdvisorStyle, AdvisorProfile>> = {
  offensive: { economy: 0.95, reserves: 1.20, training: 1.02, personnel: 0.97, diplomacy: 0.92, marchChance: 0.52 },
  domestic: { economy: 1.20, reserves: 0.93, training: 0.95, personnel: 1.03, diplomacy: 1.04, marchChance: 0.61 },
  defensive: { economy: 1.00, reserves: 1.06, training: 1.20, personnel: 0.95, diplomacy: 1.05, marchChance: 0.64 },
  diplomatic: { economy: 1.03, reserves: 0.96, training: 0.95, personnel: 1.20, diplomacy: 1.20, marchChance: 0.57 },
  balanced: { economy: 1.00, reserves: 1.00, training: 1.00, personnel: 1.00, diplomacy: 1.00, marchChance: 0.56 },
};

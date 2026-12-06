export const INFILTRATION_CONFIG = {
  target: {
    maximumCityMorale: 40,
    minimumCityMorale: 2,
    maximumGeneralLoyalty: 55,
  },
  attempt: {
    goldCost: 200,
    durationMonths: 3,
    cooldownMonths: 6,
    baseSuccessChance: 25,
    minimumSuccessChance: 15,
    maximumSuccessChance: 65,
    moraleSuccessDivisor: 4,
    loyaltySuccessDivisor: 5,
    intellectBaseline: 70,
    intellectSuccessDivisor: 5,
    maximumIntellectBonus: 12,
    baseExposureChance: 8,
    rulerIntellectExposureDivisor: 5,
    maximumExposureChance: 25,
    exposedReputationCost: 8,
  },
  battle: {
    defenderMoralePenalty: 12,
  },
} as const;

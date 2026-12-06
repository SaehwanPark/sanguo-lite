export const SUPPORT_CONTRACT_CONFIG = {
  maxGold: 3_000,
  maxFood: 30_000,
  foodDebtValueDivisor: 10,
  debtLimit: 8_000,
  expiresAfterMonths: 3,
  rejectionCooldownMonths: 3,
  fulfilmentCooldownMonths: 1,
  neutralMaximumBorderDistance: 1,
  rejectionReputationCost: {
    neutral: 1,
    allied: 2,
    smallRequestBonus: 1,
    smallRequestReserveRatio: 0.1,
  },
  brokenPromiseReputationCost: 2,
} as const;

export function supportValue(gold: number, food: number): number {
  return gold + Math.ceil(food / SUPPORT_CONTRACT_CONFIG.foodDebtValueDivisor);
}
